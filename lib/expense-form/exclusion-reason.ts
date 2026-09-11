/**
 * WHY a merchant group is not being claimed — the fact that decides which
 * control its card carries.
 *
 * ⚠️ SIX REASONS, NOT ONE "excluded" STATE, because they are not
 * interchangeable — each decides which control the card carries, and the six
 * fall into three groups that `fieldsFor` treats differently:
 *   - `personal` and `place_unknown` are a classifier guess the customer should
 *     be able to overrule, and `never_allowable` is Aaron's regulated deny list
 *     where only the MATCH is correctable and never the rule — all three get
 *     their own category picker;
 *   - `declined` is the customer's own choice, reversed with the very same
 *     all/some/none control they used, so it needs nothing extra;
 *   - `cash_withdrawal` and `claimed_elsewhere` get NO control at all — the
 *     first is answered in the still-mounted question runner, and the second is
 *     already claimed by another mechanism, so a picker would invite claiming it
 *     twice.
 * A single flag would make the deny-list card look like the others and invite
 * giving it the same control.
 *
 * ⚠️ NOT A PRESENTATION CATEGORY. `PresentationCategory` drives titling, and
 * four of these keep the merchant's own description as their title, so
 * overloading it would lose that. (The four are the ones `build.ts`'s
 * `excludedCard` builds — every reason a NON-`proposed` outcome can produce:
 * `never_allowable`, `personal`, `place_unknown` and `cash_withdrawal`.
 * `declined` and `claimed_elsewhere` both require a `proposed` outcome, so they
 * stay on the ordinary card path and keep their real `CARD_TITLES` title.)
 *
 * Returns null when the group is claimable — an accepted or still-unanswered
 * proposal. Callers decide EXCLUSION from `applyAnswers`' own `excluded` list
 * (the single source of truth); this function only names the reason.
 */
import type { Proposal } from "@/lib/expense-categorise/types";
import type { Answer } from "@/lib/live-questions/types";

export type ExclusionReason =
  | "declined"
  | "personal"
  | "place_unknown"
  | "cash_withdrawal"
  | "never_allowable"
  /**
   * An ACCEPTED (or unanswered) `proposed` group that `applyAnswers` still
   * excludes for a reason none of this function's other branches can see: a
   * double-claim refusal (`refusalBeforeAsking`/`refusalAfterAnswering` in
   * apply.ts) — the mileage lock already claiming this spend as part of a
   * flat rate, or the use-of-home flat rate already covering it. Both mean
   * the same thing to the customer ("this is already claimed a different
   * way"), so both resolve to one reason rather than the caller stamping
   * `status: "excluded"` on a card with `exclusionReason: null`, which reads
   * as claimable.
   */
  | "claimed_elsewhere";

export function exclusionReasonFor(
  outcome: Proposal["outcome"],
  answer: Answer | undefined,
  isCash: boolean,
  /**
   * Whether `applyAnswers` ITSELF excluded this group — the caller already
   * computed this exact verdict to decide whether to call this function at
   * all (see build.ts), so it is threaded through here rather than
   * re-derived: this function has no access to `apply.ts`'s disposition
   * logic (vehicle methods, attribution) and must not grow a second copy of
   * it. Defaults to `false` so every other branch's existing behaviour, and
   * every existing call in this file's own test suite, is unaffected.
   */
  excludedByApply = false,
): ExclusionReason | null {
  if (outcome.kind === "never_allowable") return "never_allowable";
  if (outcome.kind === "personal") return "personal";
  // Which of the two was ASKED is decided by CASH_WITHDRAWAL_MARKERS, so the
  // caller passes the same `isCashWithdrawal` verdict `buildQuestions` used
  // rather than this module re-deriving it a second, driftable way.
  if (outcome.kind === "unplaceable") {
    return isCash ? "cash_withdrawal" : "place_unknown";
  }
  // A `proposed` group can be excluded by the customer's own decline. The
  // decline lives in `accepted: false`; `category` is still stamped on a
  // decline (for the evidence half of the append-only row) and must NOT be
  // read as an acceptance.
  if (
    (answer?.kind === "confirm_group" || answer?.kind === "confirm_batch") &&
    !answer.accepted
  ) {
    return "declined";
  }
  // Reached only for a `proposed` outcome that was not declined — accepted,
  // or not yet answered (the mileage lock can exclude a group before it is
  // ever asked about). Every OTHER way this function can name an exclusion
  // is handled above, so if the caller says `applyAnswers` excluded it
  // anyway, the only remaining cause is a double-claim refusal.
  return excludedByApply ? "claimed_elsewhere" : null;
}
