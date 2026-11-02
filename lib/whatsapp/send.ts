/**
 * Send WhatsApp through the selected provider; SMS remains on Twilio. Uses fetch (no SDK, so
 * it runs on the Cloudflare Workers runtime — same reasoning as the Stripe
 * client). Basic auth with the account SID + auth token; the `From` is
 * TWILIO_WHATSAPP_FROM for WhatsApp and TWILIO_SMS_FROM for SMS. Never logs the
 * token.
 */

import "server-only";
import { readEnv } from "@/lib/env";
import { twilioWebhookUrl } from "@/lib/whatsapp/webhook-url";
import { sendMetaMessage } from "./meta";
import { whatsappProvider } from "./provider";
import { fetchTwilioTemplateBody } from "./templates";
import {
  hasFixedQuiboLink,
  prepareTrackedWhatsAppPayload,
} from "./tracked-links";

export interface SendResult {
  ok: boolean;
  /** Only set when the provider definitely received NO message submission. */
  submission?: "not_submitted";
  sid?: string;
  status?: string;
  error?: string;
  /**
   * The message body as sent. Meta templates are rendered from their fetched,
   * approved body; Twilio returns its rendered text. For free-form this is what we
   * passed in; for a TEMPLATE send it is the body Twilio RENDERED from the
   * template plus its variables. That is why the template path needs no second
   * copy of the wording and no new column — the caller stores this in
   * whatsapp_messages.body exactly as it stores free-form text.
   */
  body?: string;
  /** Preassigned message UUID for a send whose Quibo links were tracked. */
  trackingMessageId?: string;
  trackingIds?: string[];
}

/**
 * What to send: either free-form text, or an approved template referenced by its
 * Content SID with values for its placeholders.
 *
 * A discriminated union rather than an optional `body`, so a caller cannot
 * accidentally send both (Twilio ignores `Body` when `ContentSid` is present, which
 * would silently send something other than what the call appears to say).
 */
export type SendPayload =
  | { kind: "text"; body: string }
  | { kind: "template"; contentSid: string; variables: Record<string, string> };

/**
 * POST one message to Twilio's Messages API. Shared by the WhatsApp and SMS
 * senders — they differ only in the `From`/`To` addressing (WhatsApp uses a
 * `whatsapp:` prefix; SMS uses a bare +E164). Uses fetch (no SDK) for Workers.
 *
 * NB a template send needs NO Messaging Service: proven 2026-08-21 by three
 * delivered sends that each returned messaging_service_sid=null against a bare
 * `From`. Twilio's docs table listing "Messaging Service: Required" for Content
 * Templates describes the Console flow, not this API call.
 */
async function postTwilioMessage(
  from: string,
  to: string,
  payload: SendPayload,
): Promise<SendResult> {
  const accountSid = readEnv("TWILIO_ACCOUNT_SID");
  const authToken = readEnv("TWILIO_AUTH_TOKEN");
  if (!accountSid || !authToken) {
    return {
      ok: false,
      submission: "not_submitted",
      error: "Twilio is not configured.",
    };
  }

  const form = new URLSearchParams({ From: from, To: to });
  if (payload.kind === "template") {
    form.set("ContentSid", payload.contentSid);
    // Twilio expects a JSON string, not repeated params. Always sent, even when the
    // template declares no variables, so the shape of the call never varies.
    form.set("ContentVariables", JSON.stringify(payload.variables));
  } else {
    form.set("Body", payload.body);
  }

  // Ask Twilio to report this message's delivery progress back to
  // app/api/twilio/status, so the stored row moves past the "queued" this call
  // returns. Set per-message rather than in the Twilio console, so it needs no
  // manual configuration and only covers messages this app sent. The route
  // rebuilds the same URL from BASE_URL to verify the signature, so both sides
  // must come from twilioWebhookUrl. Absent BASE_URL ⇒ omit it (sending still
  // works; the status just stays as-is).
  const statusCallback = twilioWebhookUrl(
    readEnv("BASE_URL"),
    "/api/twilio/status",
  );
  if (statusCallback) form.set("StatusCallback", statusCallback);
  let res: Response;
  try {
    res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${btoa(`${accountSid}:${authToken}`)}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form,
      },
    );
  } catch {
    // DNS failure, timeout or any other Worker-runtime fetch rejection. This
    // function's contract is "returns SendResult, never throws" — the same
    // non-2xx branch below already turns a Twilio-side failure into
    // `{ ok: false }`, so a network-side failure must too. Never put the `To`
    // number or any response detail in the message: Twilio's own error text
    // quotes the destination number (see lib/leads/return-link.ts).
    return { ok: false, error: "Twilio request failed." };
  }

  const json = (await res.json().catch(() => null)) as {
    sid?: string;
    status?: string;
    message?: string;
    body?: string;
  } | null;
  if (!res.ok) {
    return { ok: false, error: json?.message ?? `Twilio error ${res.status}` };
  }
  return {
    ok: true,
    sid: json?.sid,
    status: json?.status,
    body: json?.body,
  };
}

/** Send `body` to `toE164` (a bare +E164 or a `whatsapp:` address) over WhatsApp. */
export async function sendWhatsAppMessage(
  toE164: string,
  body: string,
): Promise<SendResult> {
  const provider = whatsappProvider();
  if (provider === "disabled")
    return {
      ok: false,
      submission: "not_submitted",
      error: "WhatsApp provider is unavailable.",
    };
  const from = provider === "twilio" ? readEnv("TWILIO_WHATSAPP_FROM") : null;
  if (provider === "twilio" && !from) {
    return {
      ok: false,
      submission: "not_submitted",
      error: "WhatsApp sending is not configured.",
    };
  }
  let prepared: Awaited<ReturnType<typeof prepareTrackedWhatsAppPayload>>;
  try {
    prepared = await prepareTrackedWhatsAppPayload(
      { kind: "text", body },
      readEnv("BASE_URL") ?? "",
    );
  } catch {
    return {
      ok: false,
      submission: "not_submitted",
      error: "Could not prepare tracked WhatsApp link.",
    };
  }
  const sentBody = (prepared.payload as { kind: "text"; body: string }).body;
  const result =
    provider === "meta"
      ? await sendMetaMessage(toE164, prepared.payload)
      : await postTwilioMessage(
          from as string,
          toE164.startsWith("whatsapp:") ? toE164 : `whatsapp:${toE164}`,
          prepared.payload,
        );
  return {
    ...result,
    ...(result.ok ? { body: result.body ?? sentBody } : {}),
    ...(prepared.messageId
      ? {
          trackingMessageId: prepared.messageId,
          trackingIds: prepared.trackingIds,
        }
      : {}),
  };
}

/**
 * Send an APPROVED TEMPLATE to `toE164` over WhatsApp.
 *
 * Unlike sendWhatsAppMessage this is deliverable OUTSIDE the 24-hour customer-service
 * window — that is the whole point of it. The window still governs free-form text, so
 * the caller must not treat these two as interchangeable.
 *
 * `variables` maps placeholder name to value ({"1": "Dave"}), matching the template's
 * declared variables. Twilio renders the body and returns it, so the caller gets the
 * final text back in SendResult.body without holding a copy of the template wording.
 */
export async function sendWhatsAppTemplate(
  toE164: string,
  contentSid: string,
  variables: Record<string, string>,
): Promise<SendResult> {
  const provider = whatsappProvider();
  if (provider === "disabled")
    return {
      ok: false,
      submission: "not_submitted",
      error: "WhatsApp provider is unavailable.",
    };
  const from = provider === "twilio" ? readEnv("TWILIO_WHATSAPP_FROM") : null;
  if (provider === "twilio" && !from) {
    return {
      ok: false,
      submission: "not_submitted",
      error: "WhatsApp sending is not configured.",
    };
  }
  if (provider === "twilio") {
    // Twilio renders fixed template wording remotely; inspect the approved body
    // before sending so automation cannot bypass the staff-composer guard.
    const approvedBody = await fetchTwilioTemplateBody(contentSid);
    if (!approvedBody)
      return {
        ok: false,
        submission: "not_submitted",
        error: "WhatsApp template could not be verified.",
      };
    if (hasFixedQuiboLink(approvedBody))
      return {
        ok: false,
        submission: "not_submitted",
        error: "WhatsApp template has an untrackable fixed Quibo link.",
      };
  }
  let prepared: Awaited<ReturnType<typeof prepareTrackedWhatsAppPayload>>;
  try {
    prepared = await prepareTrackedWhatsAppPayload(
      { kind: "template", contentSid, variables },
      readEnv("BASE_URL") ?? "",
    );
  } catch {
    return {
      ok: false,
      submission: "not_submitted",
      error: "Could not prepare tracked WhatsApp link.",
    };
  }
  const result =
    provider === "meta"
      ? await sendMetaMessage(toE164, prepared.payload)
      : await postTwilioMessage(
          from as string,
          toE164.startsWith("whatsapp:") ? toE164 : `whatsapp:${toE164}`,
          prepared.payload,
        );
  return {
    ...result,
    ...(prepared.messageId
      ? {
          trackingMessageId: prepared.messageId,
          trackingIds: prepared.trackingIds,
        }
      : {}),
  };
}

/** Send `body` to `toE164` over SMS (plain +E164, no `whatsapp:` prefix). */
export async function sendSmsMessage(
  toE164: string,
  body: string,
): Promise<SendResult> {
  const from = readEnv("TWILIO_SMS_FROM");
  if (!from) {
    return {
      ok: false,
      submission: "not_submitted",
      error: "SMS sending is not configured.",
    };
  }
  // Strip any WhatsApp prefix so both ends are bare +E164 for SMS.
  const to = toE164.replace(/^whatsapp:/i, "");
  return postTwilioMessage(from.replace(/^whatsapp:/i, ""), to, {
    kind: "text",
    body,
  });
}

/** The active WhatsApp sender as bare +E164 for storing on the outbound row. */
export function senderE164(): string | null {
  if (whatsappProvider() === "meta")
    return readEnv("META_WHATSAPP_FROM") ?? null;
  if (whatsappProvider() === "disabled") return null;
  const from = readEnv("TWILIO_WHATSAPP_FROM");
  return from ? from.replace(/^whatsapp:/i, "") : null;
}

/** The bare +E164 SMS sender for storing on the outbound row (null if unset). */
export function smsSenderE164(): string | null {
  const from = readEnv("TWILIO_SMS_FROM");
  return from ? from.replace(/^whatsapp:/i, "") : null;
}

/** Whether an SMS sender is configured — drives the composer's SMS toggle. */
export function isSmsConfigured(): boolean {
  return Boolean(readEnv("TWILIO_SMS_FROM"));
}
