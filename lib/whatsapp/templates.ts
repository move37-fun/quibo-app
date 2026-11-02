/**
 * The approved WhatsApp templates the admin inbox may send.
 *
 * WHY THIS EXISTS. WhatsApp only permits a free-form reply within 24 hours of the
 * customer's last message. Outside that window the only deliverable message is an
 * approved template, so this is what makes a day-2 or day-3 nudge possible at all.
 *
 * WHY THE LIST IS FETCHED RATHER THAN CONFIGURED. Twilio's Console is the source of
 * truth, so a template added there appears with no code change. The trade-off, taken
 * knowingly: customer-facing wording can then change without a PR reviewing it. Two
 * things blunt that — the picker shows the rendered body before sending and the operator
 * confirms it, and whatsapp_messages.body stores the exact text that went out (the audit
 * row stores only its LENGTH, by design, so that column is the durable record).
 *
 * The filtering is deliberately PURE (`sendableTemplates`) and separated from the fetch,
 * so the rules below are unit-testable against a captured payload with no network — the
 * same split as lib/whatsapp/incoming.ts and status.ts. The shared type and the
 * placeholder substitution live in ./template-render, which is NOT server-only, because
 * the client-side picker needs both.
 */

import "server-only";
import { readEnv } from "@/lib/env";
import type { WhatsAppTemplate } from "@/lib/whatsapp/template-render";
import { fetchMetaTemplates } from "./meta";
import { whatsappProvider } from "./provider";

export { renderTemplateBody } from "@/lib/whatsapp/template-render";
export type { WhatsAppTemplate };

/**
 * Filter a ContentAndApprovals payload down to what this app may send.
 *
 * THREE RULES, each excluding something that really is on the live account (checked
 * 2026-08-21, which returned 13 contents):
 *
 *  1. `status === "approved"` — drops Twilio's three sample templates, which sit at
 *     `unsubmitted` and would fail at send time.
 *  2. `twilio/text` ONLY — the account also holds twilio/quick-reply,
 *     twilio/list-picker and whatsapp/authentication. This send path and the
 *     whatsapp_messages.body column both assume a plain text body; a quick-reply's
 *     buttons would be silently dropped from the stored record, so the customer would
 *     have seen options that no longer appear anywhere in our own history of the thread.
 *  3. `category === "UTILITY"` — drops the two MARKETING `first20_refund_followup`
 *     templates. Deliberate and default-closed: marketing templates carry stricter
 *     opt-in requirements. A utility message about the customer's own in-flight request
 *     is defensible on the main consent (WEB_CONSENT_STATEMENT — "phone, text, WhatsApp
 *     or email" as of the 2026-08-26 version bump); a marketing one is not. Widen this
 *     only alongside its own sign-off.
 *
 *     ⚠️ WEB_CONSENT_STATEMENT now naming WhatsApp does NOT clear that bar on its own —
 *     do not read the version bump as "the consent wording changed, widen away". The
 *     legacy cohort's `whatsapp_opt_in` is `NULL` (never asked, consent predates the
 *     bump), and `whatsAppSendAllowed`'s not-`false` rule treats `NULL` as ALLOW, so
 *     widening this rule today would send MARKETING templates to the ~28 leads who never
 *     agreed to anything we can produce evidence of. Widening still needs (a) its own
 *     sign-off on the marketing wording, AND (b) swapping the gate's `!== false` check
 *     for a strict `=== true` — the not-`false` rule that is correct for a utility
 *     message about the customer's own request is the wrong rule for marketing, and
 *     `=== true` is also the only check that correctly excludes those ~28 `NULL` rows.
 *
 * Anything malformed is skipped rather than thrown on: a single odd content must not
 * empty the whole picker.
 */
export function sendableTemplates(payload: unknown): WhatsAppTemplate[] {
  const contents = (payload as { contents?: unknown })?.contents;
  if (!Array.isArray(contents)) return [];

  const out: WhatsAppTemplate[] = [];
  for (const raw of contents) {
    // A null or non-object entry must be skipped, not dereferenced: the whole point of
    // per-entry tolerance is that one bad content cannot empty the operator's picker.
    if (!raw || typeof raw !== "object") continue;
    const c = raw as {
      sid?: unknown;
      friendly_name?: unknown;
      language?: unknown;
      variables?: unknown;
      types?: Record<string, { body?: unknown } | undefined>;
      approval_requests?: { status?: unknown; category?: unknown };
    };
    const approval = c.approval_requests ?? {};
    if (approval.status !== "approved") continue;
    if (approval.category !== "UTILITY") continue;

    // Reject any content carrying a non-text type alongside (or instead of) the text
    // one, rather than sending a richer template stripped down to its body.
    const typeKeys = Object.keys(c.types ?? {});
    if (typeKeys.length !== 1 || typeKeys[0] !== "twilio/text") continue;

    const body =
      typeof c.types?.["twilio/text"]?.body === "string"
        ? (c.types["twilio/text"]?.body as string)
        : "";
    if (typeof c.sid !== "string" || !c.sid || !body) continue;

    // Twilio's `variables` is a flat map of placeholder → sample value. Coerce values
    // to strings so a numeric sample can still be shown as a placeholder hint.
    const variables: Record<string, string> = {};
    if (c.variables && typeof c.variables === "object") {
      for (const [k, v] of Object.entries(
        c.variables as Record<string, unknown>,
      )) {
        variables[k] = String(v ?? "");
      }
    }

    out.push({
      sid: c.sid,
      name: typeof c.friendly_name === "string" ? c.friendly_name : c.sid,
      language: typeof c.language === "string" ? c.language : "",
      body,
      variables,
    });
  }
  return out;
}

/**
 * Fetch the sendable templates from Twilio's Content API.
 *
 * Uses fetch with basic auth and no SDK, for the Cloudflare Workers runtime — the same
 * reasoning as lib/whatsapp/send.ts and the Stripe client. Returns a failure rather than
 * an empty list when Twilio is unreachable or unconfigured, because "no templates exist"
 * and "we could not ask" must not look identical in the picker.
 */
export async function fetchSendableTemplates(): Promise<
  { ok: true; templates: WhatsAppTemplate[] } | { ok: false; error: string }
> {
  if (whatsappProvider() === "meta") {
    const result = await fetchMetaTemplates();
    // The staff picker previews text only. Media intake is configured automation,
    // matching the existing Twilio media-template exclusion from this picker.
    return result.ok
      ? { ok: true, templates: result.templates.filter((t) => !t.headerImage) }
      : result;
  }
  if (whatsappProvider() === "disabled")
    return { ok: false, error: "WhatsApp provider is unavailable." };
  const accountSid = readEnv("TWILIO_ACCOUNT_SID");
  const authToken = readEnv("TWILIO_AUTH_TOKEN");
  if (!accountSid || !authToken) {
    return { ok: false, error: "Twilio is not configured." };
  }

  let res: Response;
  try {
    res = await fetch(
      "https://content.twilio.com/v2/ContentAndApprovals?PageSize=50",
      {
        headers: {
          Authorization: `Basic ${btoa(`${accountSid}:${authToken}`)}`,
        },
      },
    );
  } catch {
    return { ok: false, error: "Could not reach Twilio." };
  }
  if (!res.ok) return { ok: false, error: `Twilio error ${res.status}` };

  const json = await res.json().catch(() => null);
  return { ok: true, templates: sendableTemplates(json) };
}

/** Inspect the approved wording for any Twilio template, including media intake. */
export async function fetchTwilioTemplateBody(
  contentSid: string,
): Promise<string | null> {
  const accountSid = readEnv("TWILIO_ACCOUNT_SID");
  const authToken = readEnv("TWILIO_AUTH_TOKEN");
  if (!accountSid || !authToken) return null;
  try {
    const response = await fetch(
      "https://content.twilio.com/v2/ContentAndApprovals?PageSize=50",
      {
        redirect: "manual",
        headers: {
          Authorization: `Basic ${btoa(`${accountSid}:${authToken}`)}`,
        },
      },
    );
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      contents?: Array<{
        sid?: string;
        approval_requests?: { status?: string };
        types?: Record<string, { body?: unknown } | undefined>;
      }>;
    };
    const template = payload.contents?.find(
      (item) =>
        item.sid === contentSid &&
        item.approval_requests?.status === "approved",
    );
    const body =
      template?.types?.["twilio/text"]?.body ??
      template?.types?.["twilio/media"]?.body;
    return typeof body === "string" ? body : null;
  } catch {
    return null;
  }
}
