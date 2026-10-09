/**
 * Text a RETURNING subbie the link back into the journey they already started.
 *
 * Stage 2 ("one lead per email"): when someone reaches the capture step under an
 * email address we already hold, the answer is not a second lead row and a second
 * set of credentials, it is a message pointing them back at the lead, the token and
 * the documents they already have. This module is the send half of that; Task 5's
 * `/api/leads` branch is its caller.
 *
 * THREE PROPERTIES THIS FILE EXISTS TO GET RIGHT.
 *
 * 1. NO ENUMERATION. This path is reachable by anyone who can POST a guessed email
 *    address, so the result must not vary with what we hold. In particular the
 *    throttle branch returns exactly what a fresh send returns, for the reason
 *    POST /api/upload/sign-in-link spells out at its own throttle: a response that
 *    differs tells an attacker the address is on file. `sent` exists for the
 *    caller's own logging and metrics, NOT for the HTTP body.
 *
 * 2. NOTHING HERE IS LOGGABLE. The upload token is a credential (it authorises
 *    uploading this subbie's UTR, NI number and identity documents) and so is the
 *    estimate link (it opens a page stating what they earn) — see
 *    `CreateLinkResult.token` and lib/estimate/link.ts. The mobile is PII. A log
 *    line carrying any of them is a way in rather than a record of one, so the
 *    failure paths below log a lead id and a fixed string and nothing else.
 *
 * 3. SMS, NOT WHATSAPP, AND THAT IS A PRODUCT DECISION. A returning subbie has not
 *    messaged us, so Meta's 24-hour free-form window is closed and a WhatsApp send
 *    would need an approved template `contentSid` — and a rejected template
 *    submission burns that template name for 30 days. The send is kept behind the
 *    single `deliver` call below so an approved template can be swapped in later
 *    without touching this module's caller.
 */

import "server-only";
import { UPLOAD_TOKEN_TTL_HOURS } from "@/config/uploads";
import { logAdminAction } from "@/lib/admin/audit";
import { normalizeE164 } from "@/lib/admin/phone";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { readEnv } from "@/lib/env";
import { estimateLinkFor } from "@/lib/estimate/link";
import { getLeadStore } from "@/lib/leads/store";
import { sendSmsMessage } from "@/lib/whatsapp/send";

/**
 * How long one lead must wait between return-link sends.
 *
 * Deliberately a SEPARATE constant from `SIGN_IN_LINK_THROTTLE_MS`, not an import
 * of it, matching the separate column behind it: the two windows are independent
 * facts about two different messages, and sharing either would let one message type
 * silently suppress the other. Ten minutes mirrors the sign-in link's window
 * because it answers the same question — long enough that a re-clicked ad or a
 * reloaded page does not re-text anyone, short enough that a subbie who genuinely
 * lost the message is not stranded.
 */
const RETURN_LINK_THROTTLE_MS = 10 * 60 * 1000;

export interface SendReturnLinkInput {
  leadId: string;
  /**
   * The mobile on the existing lead, FREE TEXT AS STORED ("07…", "+44 7…", spaced).
   * Null for a lead captured without one. Normalised to E.164 inside `sendReturnLink`
   * before it reaches Twilio; callers pass the stored value unchanged.
   */
  mobile: string | null;
  /** Monthly pay from the capture submission, or null when it was never asked. */
  declaredMonthlyPay: number | null;
}

export interface SendReturnLinkResult {
  /**
   * Whether a message was sent OR is already in the subbie's hand (the throttle
   * branch). For the caller's own use only: see property 1 in the file header, the
   * HTTP response must not vary on it.
   */
  sent: boolean;
  /** `•••123`, or null when there is no mobile safe to echo back. */
  maskedMobile: string | null;
}

/**
 * `•••123` — three bullets and the last three digits of the number.
 *
 * Shown back to whoever just typed the email address, so it has to be enough for
 * the right person to recognise their own phone and useless to anyone else. Unlike
 * `maskEmail` in the sign-in-link route it does NOT disclose the length: a UK mobile
 * is a fixed length anyway, so a bullet run would leak nothing and add nothing.
 *
 * Null for a missing number or one with fewer than three digits, which the caller
 * renders as "to the mobile we have on file" rather than an empty mask.
 *
 * Exported only so its own tests can reach it; its single production caller is
 * `sendReturnLink` below.
 */
export function maskMobile(mobile: string | null): string | null {
  if (!mobile) return null;
  // Digits only, so separators and a leading `+` cannot be mistaken for content.
  const digits = mobile.replace(/\D/g, "");
  if (digits.length < 3) return null;
  return `•••${digits.slice(-3)}`;
}

/**
 * The message itself. One body for both destinations: the subbie is being told to
 * carry on where they left off, which is true whether the link opens their estimate
 * or their upload page, and a second wording would be a second thing to keep in step
 * with the product.
 *
 * No em dash — this is user-facing copy under lib/, which `check:no-em-dash` gates.
 */
function returnLinkBody(link: string): string {
  return `Quibo here. It looks like you've already started a claim with us, so here's your link to pick up where you left off: ${link}`;
}

/**
 * The single send point. Today an SMS; the seam exists so an approved WhatsApp
 * template can replace it without the caller learning about channels.
 *
 * `mobile` MUST already be E.164: `sendSmsMessage` posts it to Twilio verbatim, and
 * Twilio rejects anything else (error 21211). `sendReturnLink` is the one caller and
 * normalises before calling.
 */
async function deliver(
  leadId: string,
  mobile: string,
  link: string,
): Promise<boolean> {
  const result = await sendSmsMessage(mobile, returnLinkBody(link));
  if (!result.ok) {
    // LEAD ID ONLY. Twilio's own `error` string routinely quotes the `To` number,
    // and that number is PII, so it is dropped here rather than forwarded; the
    // Twilio console holds the per-message detail for anyone debugging a failure.
    console.error("[leads] return link send failed", { lead: leadId });
    return false;
  }
  return true;
}

/**
 * Send a returning subbie their way back in.
 *
 * ORDER IS LOAD-BEARING: throttle, then token, then mint, then link, then send,
 * then stamp. Reading the throttle first means a repeat visit costs one cheap read
 * and no credential work at all; stamping last means a failed send never consumes
 * the window, which is what keeps the throttle branch's success-shaped response
 * honest (see the migration 20260915120000_leads_return_link_throttle.sql).
 */
export async function sendReturnLink({
  leadId,
  mobile,
  declaredMonthlyPay,
}: SendReturnLinkInput): Promise<SendReturnLinkResult> {
  // NORMALISED AT THE POINT OF USE, because `leads.mobile` is free text BY DESIGN
  // (lib/admin/phone.ts's header: "07…", "+44 7…", with spaces) and `/api/leads`
  // stores `body.mobile.trim()` raw. Twilio needs E.164 and rejects anything else
  // with error 21211, so passing the stored value straight through failed for every
  // web-captured lead while the response still said the link had gone.
  //
  // FIXED HERE RATHER THAN AT THE WRITE deliberately: storage stays free text, which
  // is the documented design, and normalising at the send also repairs every lead
  // already in the database, which a write-time fix could not.
  const dialable = normalizeE164(mobile);

  // Nothing we can text. Covers a lead with no mobile AND one whose stored number
  // cannot be parsed, which are the same fact from this module's point of view.
  // Returns before touching the token store so neither causes a credential to be
  // minted for a message that cannot go, and returns a NULL mask: naming digits from
  // a number we could not dial would be a claim we cannot stand behind, so the caller
  // falls back to "to the mobile we have on file".
  if (!dialable) return { sent: false, maskedMobile: null };

  // Masked from the NORMALISED number, so the three digits shown are the three
  // digits we dialled.
  const maskedMobile = maskMobile(dialable);

  // 1. THROTTLE. `sent: true` here is not a white lie: this branch is only
  // reachable when a link genuinely went out inside the window, and the upload
  // token lives for days, so the message in the subbie's phone still works.
  const lastSentAt = await getLeadStore().lastReturnLinkSentAt(leadId);
  if (
    lastSentAt &&
    Date.now() - Date.parse(lastSentAt) < RETURN_LINK_THROTTLE_MS
  ) {
    return { sent: true, maskedMobile };
  }

  // Both links are built from ONE base, so they fail together. A null from
  // `estimateLinkFor` means BASE_URL is unset, and the honest response to that is
  // to send nothing: a base-less or relative URL delivered to a real phone is worse
  // than no message at all (lib/estimate/link.ts states the same rule).
  const base = readEnv("BASE_URL")?.replace(/\/+$/, "");
  if (!base) {
    console.error("[leads] return link not sent: BASE_URL unset", {
      lead: leadId,
    });
    return { sent: false, maskedMobile };
  }

  // 2. REUSE THE LIVE TOKEN. `findActiveTokenForLead` ignores `identity_claimed` on
  // purpose, so a subbie who already submitted their CIS details — precisely the
  // person trying to get back in — still resolves. 3. Mint only when there is none,
  // and mint it on THIS lead: a fresh token on a fresh lead is the duplication this
  // whole stage exists to stop.
  const store = getCisDocumentStore();
  const existing = await store.findActiveTokenForLead(leadId);
  // `minted` is kept, rather than collapsed into `token`, because the audit row
  // below turns on whether this call GENERATED a credential or merely reused one.
  const minted = existing ? null : await store.createUploadLink(leadId);
  const token = existing ?? minted?.token;
  if (!token) {
    console.error("[leads] return link not sent: no usable token", {
      lead: leadId,
    });
    return { sent: false, maskedMobile };
  }

  // 4. WHERE THE LINK LANDS THEM: the estimate when we have a figure to show, the
  // upload page when we do not. Money before documents — the same rule
  // lib/lead-form/intake.ts applies at capture, reused rather than reinvented so
  // the two surfaces cannot disagree about where a subbie belongs.
  const link =
    typeof declaredMonthlyPay === "number"
      ? estimateLinkFor(token)
      : `${base}/upload/${token}`;
  // A TYPE GUARD, NOT A LIVE PATH: `estimateLinkFor` returns `string | null` and
  // its only null cause is an unset BASE_URL, which `base` above has already proven
  // set from the same variable. It narrows the type and it is the right refusal if
  // that ever stops being true, but nothing reaches it today — do not write a test
  // chasing it.
  if (!link) return { sent: false, maskedMobile };

  // 5. SEND — to the E.164 form, never the free-text one Twilio would reject — then
  // 6. AUDIT AND STAMP, and only on success.
  if (!(await deliver(leadId, dialable, link)))
    return { sent: false, maskedMobile };

  // ONLY WHEN THIS CALL MINTED ONE. Reusing a live token generates nothing, and
  // recording `upload_link_generated` for it would misdescribe the event in the
  // trail. The mint IS auditable here even though `createUploadLink` itself writes
  // no row: that omission is justified by the token not leaving the server, and on
  // this path it does leave, by SMS. Precedent is lib/lead-form/intake.ts, which
  // mints, texts the lead's own mobile, and audits with a null actor and a `via`.
  //
  // ⚠️ DELIBERATELY NOT FAIL-CLOSED, unlike intake.ts, and that difference is not an
  // oversight. That path can withhold the link and answer "refused" honestly. This
  // one cannot: its response is success-shaped BY DESIGN, for non-enumeration, so
  // refusing on a failed audit write would tell a returning subbie their link is on
  // its way when nothing went out — the exact failure the throttle migration's
  // header warns against. So the failure is logged and the flow continues.
  //
  // AFTER THE SEND, for the same reason the throttle stamp is: the trail must never
  // claim a disclosure that did not happen.
  //
  // metadata carries the lifetime and the origin and NOTHING else — never the
  // token, never either link, never the mobile, or the trail becomes a way in
  // rather than a record of one.
  if (minted) {
    const recorded = await logAdminAction({
      action: "upload_link_generated",
      // No human actor: this is the automation. `via` names it so the trail never
      // implies a member of staff minted the link.
      //
      // `systemActor: true`, NOT a bare null. A bare null means "identity couldn't
      // be resolved", and the flag is the only thing that tells that apart from a
      // deliberate automatic run on /admin/audit (see AuditActor in
      // lib/admin/audit.ts). This is an automatic run, so the truthful row says so.
      // ⚠️ DELIBERATELY DIVERGES from lib/lead-form/intake.ts, which passes a bare
      // null for its own automation — that is a pre-existing inaccuracy in its
      // trail, logged as a follow-up, not a pattern to copy here.
      actor: null,
      systemActor: true,
      subjectType: "lead",
      subjectId: leadId,
      leadId,
      metadata: {
        ttlHours: UPLOAD_TOKEN_TTL_HOURS,
        via: "return_link_automation",
      },
    });
    if (!recorded) {
      console.error("[leads] return link minted but not audited", {
        lead: leadId,
      });
    }
  }

  await getLeadStore().recordReturnLinkSent(leadId);
  return { sent: true, maskedMobile };
}
