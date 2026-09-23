/**
 * POST /api/upload/authorize-code — mint a one-time 6-digit code and text it
 * to the mobile on the lead identified by an upload token.
 *
 * WHY THIS EXISTS. Stage 5a's authorise tap (`/upload/[token]/return`) both
 * commits the tax return AND charges the saved card, with no sign-in anywhere
 * on the token journey. This code is the only thing standing between a
 * forwarded upload link and an unauthorised charge: anyone holding the link
 * can reach the tap, but only the person holding the subbie's own handset can
 * read the text this route sends. A later task builds the route that checks
 * the code the client types back.
 *
 * ⛔ THE TOKEN IS THE ONLY CREDENTIAL. The request body carries `{ token }`
 * and nothing else — no `leadId`, no `mobile`. The lead, and therefore the
 * phone number the code is sent to, comes ONLY from
 * `findLeadForUnexpiredToken`, so there is no field here a caller could set
 * to redirect the text to a different handset (the same shape
 * `lib/leads/return-link.ts` protects for the return link itself).
 *
 * ⛔ THE THROTTLE ANSWERS IDENTICALLY TO A FRESH SEND. A distinguishable
 * "too soon" response would tell anyone holding the link how recently this
 * lead was active, which is exactly the kind of signal an unauthenticated,
 * forwardable token must never leak — the same non-enumerating posture
 * `app/api/upload/sign-in-link/route.ts` takes for its own throttle.
 *
 * ⚠️ THE HASH IS STORED BEFORE THE TEXT GOES OUT, and the throttle stamp is
 * recorded only AFTER Twilio confirms the send. A code that is on file but
 * never arrives merely expires in `AUTHORIZE_CODE_TTL_MS`; a code that
 * arrives but was never saved would strand the customer with a number they
 * cannot get accepted. Stamping the throttle up front would let a failed
 * send still burn the resend window and report success.
 *
 * ⛔ A FAILED SAVE MUST REFUSE BEFORE THE TEXT GOES OUT. `saveAuthorizeCode`
 * reports whether its write actually succeeded, and this route checks it: a
 * database blip that fails the write must not still text a real code, or the
 * customer receives a number that is on file nowhere. Left unchecked, that
 * customer would hit `code_expired` at the authorise tap, be told to request
 * a new one, and repeat the same failure indefinitely — an unbounded loop on
 * the one screen in the product that takes money. Refusing here fails
 * closed: nobody is charged, but nobody is silently stranded either.
 *
 * ⛔ NEVER CONSULTS `whatsapp_opt_in`. This is a transactional security
 * message, not marketing, and the main consent statement already covers
 * "phone, text or email" — refusing to send it because a WhatsApp opt-in
 * answer was `false` would withdraw a consent the subbie never gave up.
 */
import { NextResponse } from "next/server";
import { AUTHORIZE_CODE_THROTTLE_MS } from "@/config/authorize-code";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { normalizeE164 } from "@/lib/admin/phone";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { maskMobile } from "@/lib/leads/return-link";
import { getLeadStore } from "@/lib/leads/store";
import {
  authorizeCodeExpiryFrom,
  generateAuthorizeCode,
  hashAuthorizeCode,
} from "@/lib/upload/authorize-code";
import { sendSmsMessage } from "@/lib/whatsapp/send";

// Sends an SMS — never prerender / cache.
export const dynamic = "force-dynamic";

/** The text a subbie receives. Gated by `npm run check:no-em-dash`. */
function authorizeCodeBody(code: string): string {
  return `${code} is your Quibo code to authorise your tax return. It expires in 10 minutes. If you did not ask for this, do not share it.`;
}

export async function POST(request: Request) {
  if (!EXPENSE_TAXONOMY_SIGNED_OFF || !TOKEN_JOURNEY_STEPPED) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  let body: { token?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!token) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const leadId = await getCisDocumentStore().findLeadForUnexpiredToken(token);
  if (!leadId) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  // ⛔ FROM THE LEAD, NEVER THE BODY. There is no mobile field to read.
  const dialable = normalizeE164(await getLeadStore().mobileFor(leadId));
  if (!dialable) {
    // Stricter than the happy path, which is the right direction: no phone
    // means prove the email instead, never means skip the check.
    return NextResponse.json(
      { ok: true, maskedMobile: null, fallback: "sign_in" },
      { status: 200 },
    );
  }
  const maskedMobile = maskMobile(dialable);

  const lastSentAt = await getLeadStore().lastAuthorizeCodeSentAt(leadId);
  if (
    lastSentAt &&
    Date.now() - Date.parse(lastSentAt) < AUTHORIZE_CODE_THROTTLE_MS
  ) {
    // The SUCCESS shape, deliberately: a distinguishable "too soon" would say
    // how recently this lead was active to anyone holding the link.
    return NextResponse.json({ ok: true, maskedMobile }, { status: 200 });
  }

  const code = generateAuthorizeCode();
  // Stored BEFORE the text goes out: a code that arrives and is not on file
  // strands the customer, while one on file that never arrives merely expires.
  const saved = await getLeadStore().saveAuthorizeCode(
    leadId,
    await hashAuthorizeCode(leadId, code),
    authorizeCodeExpiryFrom(Date.now()),
  );
  if (!saved) {
    // Refuse before texting: sending a code we know is not on file would
    // strand the customer in the "ask for a new code" loop this guards
    // against. Lead id only in the log, matching the send-failure branch
    // below — this route never logs the code or the destination number.
    console.error("[upload] authorise code save failed", { lead: leadId });
    return NextResponse.json(
      { ok: false, error: "save_failed" },
      { status: 500 },
    );
  }

  const sent = await sendSmsMessage(dialable, authorizeCodeBody(code));
  if (!sent.ok) {
    // Lead id only. Twilio's error string quotes the destination number.
    console.error("[upload] authorise code send failed", { lead: leadId });
    return NextResponse.json(
      { ok: false, error: "send_failed" },
      { status: 502 },
    );
  }

  await getLeadStore().recordAuthorizeCodeSent(leadId);
  return NextResponse.json({ ok: true, maskedMobile }, { status: 200 });
}
