/**
 * Bind a token-owned case to a verified profile without relabeling old answers.
 * The slim vehicle registry moves to the profile and the lead gains a verified
 * profile association. Question submissions remain immutable: a null profile
 * on a token submission continues to mean the token holder asserted it.
 * This function is only called after a verified-email case ownership check.
 */

import "server-only";
import { getLiveQuestionStore } from "./store";

/**
 * Move this lead's vehicle ownership onto `profileId` and associate the case.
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
