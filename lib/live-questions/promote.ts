/**
 * Promote a case's lead-scoped artefacts onto the profile that has just proved
 * it owns the case.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------------
 * `/upload/<token>` lets a subbie answer every question — vehicles and motor
 * method included — without signing in. A token proves ownership of the LEAD,
 * never the identity of the PERSON, so those answers write `vehicles` and
 * `expense_method_locks` rows owned by the lead (see ./owner.ts and the
 * migration 20260911090000_lead_scoped_answer_artefacts.sql).
 *
 * But a method lock exists to hold a vehicle's method steady ACROSS TAX YEARS,
 * and a new tax year means a new `leads` row. Left lead-scoped for ever, the
 * lock would be keyed to something that does not survive the thing it is meant
 * to outlast. This function is what restores the per-person key, and it runs at
 * the only moment we are entitled to say who the person is: when a
 * magic-link-verified session matches the lead.
 *
 * ---------------------------------------------------------------------------
 * ⛔ THE CONTRACT EVERY CALLER MUST HONOUR
 * ---------------------------------------------------------------------------
 * `leadId` MUST be a lead the caller re-derived from `findAdoptableCases` on
 * the session's OWN verified email — never one read from a request body, a
 * query string or a route param. This function performs no verification of its
 * own; it trusts its caller completely, exactly as `findAdoptableCases` does
 * (see that module's doc, which calls the same discipline out as the only thing
 * standing between it and case enumeration).
 *
 * A caller that passes an attacker-chosen lead id hands that attacker's vehicle
 * roster and method locks to their own profile — the mirror image of the
 * contamination this whole design exists to prevent. There is no branded type
 * enforcing it, so review every new call site for this deliberately.
 *
 * ---------------------------------------------------------------------------
 * WHAT IT DOES NOT DO
 * ---------------------------------------------------------------------------
 * ⛔ It does NOT touch `live_question_answers`. Those rows are already
 * lead-scoped (`lead_id` has always been NOT NULL) and their `profile_id` is
 * the ATTRIBUTION — "who asserted this". A token-given answer was asserted
 * before any identity was proved, and the table is append-only, so stamping a
 * profile on it afterwards would be manufacturing attribution after the fact.
 * It stays NULL for ever, and that is the honest record.
 */

import "server-only";
import { getLiveQuestionStore } from "./store";

/**
 * Move this lead's vehicles onto `profileId` and copy its method locks there.
 *
 * Idempotent and cheap to repeat — call it on every load of an adopted case
 * rather than trying to remember whether it has run. There is no "adopted"
 * flag anywhere in this codebase (`findAdoptableCases` re-derives the match on
 * every request), so "has this been promoted?" has no cheaper answer than
 * doing it.
 *
 * ⚠️ CALL IT BEFORE READING THE ROSTER, not after. The vehicles it moves are
 * exactly the ones the caller is about to list, so promoting afterwards shows
 * the subbie an empty roster on the visit where they sign in — and the vehicle
 * question would be asked a second time, creating a DUPLICATE vehicle that the
 * next promotion has no way to merge.
 *
 * Returns false on a write failure. Callers may carry on — the artefacts stay
 * lead-scoped and the next visit retries — but must not report the promotion
 * as done.
 */
export async function promoteLeadArtefacts(
  leadId: string,
  profileId: string,
): Promise<boolean> {
  return getLiveQuestionStore().promoteLeadArtefacts(leadId, profileId);
}
