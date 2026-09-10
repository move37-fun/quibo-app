/**
 * POST /api/upload/sign-in-link — email a fresh magic link to the holder of an
 * upload token.
 *
 * WHY THIS EXISTS. `/upload/[token]` was a cul-de-sac: its only way onward asked
 * the subbie to type their email into /signup and wait for mail. This removes the
 * typing — the token already identifies the lead, so we send to the address we
 * already hold. See lib/auth/customer-account.ts, which pre-creates the account for
 * exactly this route to use later.
 *
 * BOTH CAPTURE PATHS PRE-CREATE IT (since 7 Sep 2026). It used to be the Facebook
 * lead-form intake alone (lib/lead-form/intake.ts); the calculator's own web capture
 * now provisions the account and the upload token too, after the insert
 * (lib/leads/provision.ts, from app/api/leads). Nothing about this route changes —
 * it is still authenticated by the token and still refuses to create anything — but
 * the population it can send to is now every captured lead, not only Meta's.
 *
 * ON DEMAND, NEVER AT INTAKE OR CAPTURE. Supabase magic links expire in about an
 * hour and subbies reply in days, so a link minted when the Facebook form was
 * submitted — or when the calculator's capture step was — would be dead before it
 * was tapped. Web capture has a second reason not to send: auth email is capped at
 * 30/hour project-wide and shared with staff /login.
 *
 * EMAIL, NOT WHATSAPP — Gabriel's decision, 2026-08-28. A session opens the
 * dashboard (UTR, NI number, date of birth, address, bank details, prepared
 * returns) and CUSTOMER_MFA_ENABLED is off by default, so there is no second
 * factor behind it. The upload token stays the only thing that travels over
 * WhatsApp, and it deliberately exposes almost no PII.
 *
 * THREE PROPERTIES THAT MATTER MORE THAN THE HAPPY PATH:
 *
 *   1. NO ENUMERATION. A bogus, expired, revoked or unknown token gets the SAME
 *      response as a good one — `findLeadForUnexpiredToken` already collapses
 *      unknown/expired/revoked into one `null`, and a lead with no email on file
 *      is folded into that same branch here, so nothing about a specific token's
 *      validity is observable from the response shape or status. (Timing is not
 *      equalised — an unknown token returns before touching Supabase auth at
 *      all — but that is the same trade-off `findLeadForUnexpiredToken` already
 *      accepts for `resolveToken`.)
 *   2. MASKED ADDRESS ONLY. `maskEmail` keeps the domain (so a subbie can spot a
 *      typo'd or stale address) but never returns the local part unredacted.
 *   3. THE RATE LIMIT IS SURFACED HONESTLY. GoTrue caps auth email at a measured
 *      30/hour project-wide (see lib/auth/otp-error.ts) — a batch of leads all
 *      pressing this inside one hour can reach it, and "something went wrong"
 *      would send someone to support for a problem that fixes itself. A 429 gets
 *      its own `rate_limited` error string rather than folding into the generic
 *      failure.
 *
 * `shouldCreateUser: false` — the account was created at capture or intake, by
 * whichever path the lead came in through. If it somehow does not exist, sending
 * nothing is correct: this endpoint is authenticated only by a forwardable upload
 * link, so it must never CREATE an account (unlike /signup, which exists precisely
 * to do that). ⚠️ Web capture makes that "somehow" REAL rather than theoretical:
 * `provisionCapturedLead` is best-effort and never throws, so a GoTrue outage saves
 * the lead, mints the token, and creates no account — this route then answers
 * `ok: true` for mail that never left. The calculator's CTA is gated on the
 * capture's reported `accountReady` for that reason.
 *
 * TWO CLIENTS NOW CALL THIS ON DEMAND, and a change to the request or response
 * contract has to satisfy both: components/upload/NextStepsPanel.tsx (the tokenised
 * upload page) and components/calculator/steps/DoneStep.tsx via
 * components/Calculator.tsx's `sendSignInLink` (the done screen, since 7 Sep 2026).
 * Their send-state machines mirror each other deliberately — see either file.
 *
 * A FOURTH PROPERTY, added when NextStepsPanel started calling this on demand:
 * GATED ON `CUSTOMER_DASHBOARD_ENABLED`.
 * `emailRedirectTo` points at `/auth/callback`, which 404s when
 * `AUTH_SURFACE_ENABLED` is false, and the link ultimately lands on `/dashboard`,
 * which notFound()s on its own flag. With the dashboard dark this route would
 * still send a GENUINE email to a real address pointing at a destination that
 * does not exist — an active, unrecoverable promise, worse than not offering the
 * button at all. Both clients already hide their CTA on the same flag, but that
 * is a courtesy only: this route is reachable by a direct POST regardless of
 * what any client renders, so the actual control has to be here. The refusal is
 * folded into the SAME branch and SAME `not_configured` response as the existing
 * Supabase/BASE_URL config check, fired before the token is resolved to a lead —
 * so it fires uniformly for every request and cannot be told apart from either a
 * real config problem or (since it precedes the store lookup) an unknown token,
 * preserving property 1 above.
 */

import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { readEnv } from "@/lib/env";
import { getLeadStore } from "@/lib/leads/store";
import { getSupabaseAnonConfig } from "@/lib/supabase/auth-server";

// Sends mail — never prerender / cache.
export const dynamic = "force-dynamic";

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

/**
 * "dave.smith@hotmail.co.uk" -> "d••••••••••@hotmail.co.uk". Keeps the first
 * character and the whole domain — which is what lets a subbie spot they gave the
 * wrong address — and replaces the rest of the local part with bullets.
 *
 * The bullet run is `local.length` long, so the mask DOES disclose the local
 * part's length (one bullet per character, plus the surviving initial). That is
 * fine here and deliberate: this string is only ever shown back to the person who
 * just typed the address, on a page reached with their own upload token, and the
 * domain is printed in full beside it anyway.
 */
export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain || !local) return "•••";
  return `${local[0]}${"•".repeat(local.length)}@${domain}`;
}

/**
 * How long one lead must wait between sign-in emails.
 *
 * Exists because this route now accepts a `leadId` as well as a token (finding 14),
 * which widens who can drive it — and GoTrue's auth-email cap is a measured 30/hour
 * PROJECT-WIDE, shared with staff `/login`. Without a per-lead limit, one lead pressed
 * repeatedly could exhaust the budget and lock staff out of the admin dashboard.
 *
 * Ten minutes is chosen against the thing it protects, not picked round: a Supabase
 * magic link lives about an hour, so a subbie throttled here still holds a WORKING
 * link, which is what makes the throttle branch honest rather than a silent refusal.
 */
export const SIGN_IN_LINK_THROTTLE_MS = 10 * 60 * 1000;

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    token?: unknown;
    leadId?: unknown;
  } | null;
  const token = body?.token;
  const claimedLeadId = body?.leadId;
  // TWO CREDENTIALS, ONE ROUTE. `token` is the original: forwardable, arrives in a
  // WhatsApp URL, resolved through findLeadForUnexpiredToken. `leadId` was added for
  // the calculator's done screen, whose token is in-memory only and so is lost on a
  // reload — the button vanished while the progress panel stayed (finding 14).
  //
  // The leadId is NOT the weaker of the two despite looking like it: the token is
  // DESIGNED to travel and be forwarded, while the leadId never leaves sessionStorage.
  // Neither grants read access; both only cause mail to go to the address already on
  // the lead. What the leadId does widen is who can burn the shared auth-email budget,
  // which is what SIGN_IN_LINK_THROTTLE_MS below answers.
  if (!isNonEmptyString(token) && !isNonEmptyString(claimedLeadId)) {
    return NextResponse.json(
      { ok: false, error: "bad_request" },
      { status: 400 },
    );
  }

  // Config needed to build an absolute, emailable redirect URL. Checked BEFORE
  // touching the store, mirroring lib/cis-documents/store.ts's createUploadLink:
  // no silent localhost fallback for anything that reaches a customer's inbox,
  // and this failure is uniform across every request (real token or not), so it
  // cannot itself become an enumeration signal.
  //
  // CUSTOMER_DASHBOARD_ENABLED is folded into this SAME check, not a separate
  // branch — see the file header. With the dashboard dark, the magic link this
  // route sends would point at /auth/callback and /dashboard, both of which
  // 404, so sending it is an active promise to a destination that does not
  // exist. Checking it here, before the token is resolved to a lead, means the
  // refusal is identical for every request (a real token or a bogus one) and
  // indistinguishable from a genuine Supabase/BASE_URL misconfiguration — the
  // no-enumeration property this block already gave the config check extends
  // to this gate for free, rather than needing a second one.
  const anonConfig = getSupabaseAnonConfig();
  const base = readEnv("BASE_URL")?.replace(/\/+$/, "");
  if (!CUSTOMER_DASHBOARD_ENABLED || !anonConfig || !base) {
    console.error("[upload] sign-in link not configured", {
      dashboardEnabled: CUSTOMER_DASHBOARD_ENABLED,
      anonConfigured: Boolean(anonConfig),
      baseUrlConfigured: Boolean(base),
    });
    return NextResponse.json(
      { ok: false, error: "not_configured" },
      { status: 503 },
    );
  }

  // A token is resolved through the store; a leadId is taken at face value and
  // collapses at the `emailFor` check below, which returns null for an unknown id
  // exactly as it does for a known lead with no address. That is deliberate reuse
  // rather than a missing existence check: it means an unknown leadId and an unknown
  // token produce the identical response through the identical branch, so adding the
  // second credential could not introduce an enumeration oracle.
  //
  // Token wins when both are supplied — it is the stronger claim (it proves the
  // holder was given a link) and it is the pre-existing contract.
  const leadId = isNonEmptyString(token)
    ? await getCisDocumentStore().findLeadForUnexpiredToken(token.trim())
    : isNonEmptyString(claimedLeadId)
      ? claimedLeadId.trim()
      : null;
  // A bogus, expired or revoked token gets the SAME response as a good one —
  // findLeadForUnexpiredToken already refuses to say which of the three it was.
  // Anything else here would turn this route into an oracle for probing which
  // upload tokens are still live.
  if (!leadId) {
    return NextResponse.json({ ok: true, maskedEmail: null }, { status: 200 });
  }

  const email = await getLeadStore().emailFor(leadId);
  // Same non-distinguishing response for a resolved lead with no email on file —
  // this must read exactly like an unknown token to anyone holding the token.
  if (!email) {
    return NextResponse.json({ ok: true, maskedEmail: null }, { status: 200 });
  }

  // PER-LEAD THROTTLE — and note it returns the SAME body as a successful send.
  //
  // A distinct "throttled" response would be an enumeration oracle: probing random
  // ids, a throttled one would answer differently from an unknown one, disclosing
  // that the lead exists. Property 1 in the file header is the thing this route is
  // built around, so the throttle branch is shaped exactly like the success branch.
  //
  // It is not a white lie either. This point is only reachable when a link genuinely
  // WAS sent within the window, and a Supabase magic link lives about an hour — so
  // "we've sent a link to d••••@x.com" is true, and the one in the subbie's inbox
  // still works. That equivalence is why the stamp is written AFTER a successful send
  // rather than claimed before one: a failed send must not consume the window, or
  // this branch would start reporting success for mail that never left.
  const lastSentAt = await getLeadStore().lastSignInLinkSentAt(leadId);
  if (
    lastSentAt &&
    Date.now() - Date.parse(lastSentAt) < SIGN_IN_LINK_THROTTLE_MS
  ) {
    return NextResponse.json(
      { ok: true, maskedEmail: maskEmail(email) },
      { status: 200 },
    );
  }

  // A plain, cookie-free anon client: this call only sends mail, it never
  // establishes or reads a session bound to THIS request, so there is nothing
  // for lib/supabase/auth-server.ts's cookie-bound client to do here.
  const supabase = createClient(anonConfig.url, anonConfig.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      // Never creates an account — see the file header. The account already
      // exists (lib/auth/customer-account.ts, called at Facebook lead-form intake
      // AND, since 7 Sep 2026, at web capture); if it somehow doesn't — which
      // best-effort provisioning makes possible — sending nothing is the correct
      // outcome for a route authenticated only by a forwardable link.
      shouldCreateUser: false,
      emailRedirectTo: `${base}/auth/callback`,
    },
  });

  // Any 429 counts as rate limiting, matching lib/auth/otp-error.ts: GoTrue has
  // more than one code for it and may add more, so the status is trusted rather
  // than an allow-list of codes going stale.
  if (error?.status === 429 || error?.code === "over_email_send_rate_limit") {
    return NextResponse.json(
      { ok: false, error: "rate_limited" },
      { status: 429 },
    );
  }
  if (error) {
    console.error("[upload] sign-in link send failed", error.message);
    return NextResponse.json({ ok: false, error: "failed" }, { status: 502 });
  }

  // Stamped only now, on the success path, so the throttle above can only ever
  // withhold a send from someone who already has a live link. Awaited but
  // self-swallowing (see the store): the mail has gone, and a failed stamp must not
  // turn a delivered link into a 502.
  await getLeadStore().recordSignInLinkSent(leadId);

  return NextResponse.json(
    { ok: true, maskedEmail: maskEmail(email) },
    { status: 200 },
  );
}
