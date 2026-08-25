/**
 * Whether we may send a WhatsApp message to a given lead — the three-state opt-in rule.
 *
 * Pure and Supabase-free on purpose: the caller resolves the lead, this decides. That
 * keeps the rule assertable without a database, and keeps the one legally interesting
 * line out of a route full of transport concerns.
 *
 * THREE STATES, AND `null` IS WHY THIS IS NOT A BOOLEAN.
 *   null / undefined -> NEVER ASKED. Every lead captured before the opt-in shipped, and
 *     every imported cohort. Those people are messaged today on the basis they arrived
 *     with, and the imported cohort's Meta wording is not even recoverable
 *     (lead_import_batches.consent_statement is NULL, source 'not_captured'), so we can
 *     neither claim nor deny an answer on their behalf. Refusing them would stop the only
 *     live nudge loop to fix a record problem it cannot fix.
 *   true  -> opted in.
 *   false -> DECLINED, and that is the one state we must honour.
 *
 * `undefined` (lead not resolved) allows for a different reason than `null`: we cannot
 * refuse on the strength of a record we failed to find, and refusing would make the admin
 * inbox unusable for any thread whose number matches no lead row.
 *
 * SCOPE. This governs WhatsApp only. The main consent statement already covers "phone,
 * text or email", so a WhatsApp refusal must not block an SMS — that would withdraw a
 * consent the subbie never withdrew. The channel check lives at the call site.
 */

/** What the caller's lookup produced: the column value, or undefined if no lead matched. */
export type WhatsAppOptInState = boolean | null | undefined;

// Discriminated union rather than `{ allowed: boolean; reason?: ... }`: with the flat
// shape `reason` was `string | undefined` even in the `allowed: false` branch, so
// nothing stopped a caller type-checking into a 403 with an empty/undefined reason.
// Narrowing on `allowed` now makes `reason` required wherever it's actually read.
export type OptInDecision =
  | { allowed: true }
  | {
      allowed: false;
      /**
       * Machine-readable refusal reason, used BOTH as the API error code and as the
       * audit metadata `reason`. One string so the trail and the response can never
       * disagree.
       */
      reason: "whatsapp_opt_in_declined";
    };

export function whatsAppSendAllowed(state: WhatsAppOptInState): OptInDecision {
  // Strict `=== false`: null and undefined are both "no answer on record", and a loose
  // falsy check would silently refuse every legacy lead.
  if (state === false) {
    return { allowed: false, reason: "whatsapp_opt_in_declined" };
  }
  return { allowed: true };
}
