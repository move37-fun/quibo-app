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
 *   - `cash_withdrawal` gets one combined category and work-amount control;
 *     `claimed_elsewhere` gets none because another mechanism already claims
 *     it, so a picker would invite claiming it twice.
 * A single flag would make the deny-list card look like the others and invite
 * giving it the same control.
 *
 * ⚠️ NOT A PRESENTATION CATEGORY. `PresentationCategory` drives titling, and
 * four of these keep the merchant's own description as their title, so
 * overloading it would lose that. (The four are the ones `build.ts`'s
 * `excludedCard` builds for the classifier's own reasons: `never_allowable`,
 * `personal`, `place_unknown` and `cash_withdrawal`. ⚠️ CORRECTED: a FIFTH,
 * `claimed_elsewhere`, reaches `excludedCard` too — a non-`proposed` group the
 * customer RESCUED into a category `applyAnswers` then refuses as a double
 * claim takes the rescue branch below, and that branch does not care about the
 * outcome kind. It used to be true that `claimed_elsewhere` required a
 * `proposed` outcome, and the rescued group was told it was still personal
 * spending instead. `declined` genuinely does require one, since only a
 * `proposed` outcome has a `confirm_*` answer to decline with, so it stays on
 * the ordinary card path with its real `CARD_TITLES` title.)
 *
 * Returns null when the group is claimable — an accepted or still-unanswered
 * proposal. Callers decide EXCLUSION from `applyAnswers`' own `excluded` list
 * (the single source of truth); this function only names the reason.
 */
import type { Proposal } from "@/lib/expense-categorize/types";
import { effectiveCategory } from "@/lib/live-questions/effective-category";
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
   *
   * ⚠️ THE WHOLE GROUP, NOT ONE LINE OF IT. Per-line dispositions let one
   * cluster of a group be refused while another survives, and such a group is
   * still claimable — it returns null here and keeps its controls. See
   * `exclusionReasonFor`'s `claimedByApply` parameter for why a partial
   * refusal must not carry this reason.
   */
  | "claimed_elsewhere";

/**
 * The reason a NON-`proposed` outcome carries a correction control for —
 * `never_allowable`, `personal`, `place_unknown` or `cash_withdrawal` — and
 * null for a `proposed` one, which has no classifier call to correct.
 *
 * ⚠️ THIS IS NOT "why the group is excluded", and the difference is the point.
 * It is a fact about the OUTCOME, true whether or not the customer has already
 * answered — which is exactly what a RESCUED card needs. Once a deny-list hit
 * is corrected to a real category the group is claimable, so `exclusionReasonFor`
 * correctly returns null for it, and `build.ts` used to read that as "no fields
 * at all". The card then lost the very control that had just been used, and
 * `buildQuestions` mints no `deny_list_correction` Question for `editableAnswers`
 * to offer instead (spec §4.3, unchanged), so the correction was one-way: a
 * mis-tap put a non-deductible payment on box 20 with no route back from any
 * surface.
 *
 * `exclusionReasonFor` delegates to this for its own outcome-kind branches, so
 * the two can never disagree about which control a reason implies.
 */
export function correctionReasonFor(
  outcome: Proposal["outcome"],
  isCash: boolean,
): ExclusionReason | null {
  if (outcome.kind === "never_allowable") return "never_allowable";
  if (outcome.kind === "personal") return "personal";
  // Which of the two was ASKED is decided by CASH_WITHDRAWAL_MARKERS, so the
  // caller passes the same `isCashWithdrawal` verdict `buildQuestions` used
  // rather than this module re-deriving it a second, driftable way.
  if (outcome.kind === "unplaceable") {
    return isCash ? "cash_withdrawal" : "place_unknown";
  }
  return null;
}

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
  /**
   * Whether `applyAnswers` ALSO produced at least one claim for this group —
   * i.e. the exclusion it recorded covers only PART of it.
   *
   * ⛔ THE DISTINCTION THIS PARAMETER EXISTS FOR: "this whole group is already
   * claimed elsewhere" against "one line of it is". Before per-line
   * dispositions a group had exactly one verdict, so `excludedByApply` alone
   * was the whole story. It is not any more. A group where one cluster is
   * refused (a line re-categorised into motor spend under a mileage lock, say)
   * and another survives lands in BOTH of `applyAnswers`' buckets, and
   * `cardStatusFor` rightly reports it `ready_for_draft` with the surviving
   * figure — while this function, reading `excludedByApply` alone, called it
   * `claimed_elsewhere`, for which `fieldsFor` returns NO fields. The subbie
   * saw a correct figure they could not act on, and it read as a card-layer
   * bug.
   *
   * A partly-refused group is CLAIMABLE, which is exactly what this function's
   * null already means, so the partial case takes the ordinary claimable path
   * and keeps its controls. The refused part is not lost: `applyAnswers` still
   * carries its reason in `excluded`, which is what the authorisation summary
   * and the HMRC-enquiry backup pack render. Saying "already claimed a
   * different way" beside a live figure and a live control would be the
   * untruthful option, not the informative one.
   *
   * Defaults to false so every existing caller and test is unaffected, and
   * because a group with no claim is the shape every pre-dispositions lead has.
   */
  claimedByApply = false,
): ExclusionReason | null {
  // WHOLE-GROUP exclusion. A group that also has a surviving claim is not
  // excluded at all from this function's point of view — see `claimedByApply`.
  const wholeGroupExcluded = excludedByApply && !claimedByApply;
  // ⚠️ CHECKED FIRST, and it can only ever fire for a `proposed` outcome —
  // `decidingAnswer` returns a `confirm_*` row for no other kind — so hoisting
  // it above the outcome-kind branches changes nothing for them. It has to sit
  // above the rescue check below, because a decline stamps a category on the
  // answer for the evidence row (the refusal lives in `accepted: false`), so
  // `effectiveCategory` reads non-null on a decline and would otherwise be
  // mistaken for a rescue.
  if (
    (answer?.kind === "confirm_group" || answer?.kind === "confirm_batch") &&
    !answer.accepted
  ) {
    return "declined";
  }
  // Choosing Some work before ticking a payment creates a deliberately
  // incomplete answer. applyAnswers excludes every line for now, but nothing
  // has been claimed elsewhere; the merchant must retain its choice controls.
  if (
    (answer?.kind === "confirm_group" || answer?.kind === "confirm_batch") &&
    answer.accepted &&
    answer.selectedLineKeys?.length === 0
  ) {
    return null;
  }
  // ⛔ A RESCUE OVERRULES THE CLASSIFIER'S REASON, so the reason must not
  // outlive it. A `personal`/`unplaceable`/`never_allowable` group the customer
  // has put into a REAL category (`effectiveCategory` non-null) is no longer
  // excluded for the reason we gave — that reading has been overruled and, on
  // the rescue path, `applyAnswers` never looks at it again. If `applyAnswers`
  // still excludes the group, the only cause left is one of
  // `claimRescuedGroup`'s two double-claim refusals: the mileage rate already
  // claiming this spend, or the use-of-home flat rate already covering it.
  //
  // Returning the classifier's original reason there is not just wrong copy —
  // `ExclusionReason`'s own doc is explicit that the reason decides which
  // CONTROL the card carries. A group rescued to `motor_and_fuel` on a
  // mileage-locked vehicle was shown the deny-list warning (or "this looked
  // personal") plus a correction control that changes nothing, because the real
  // refusal is downstream of the category they just chose: a loop with no way
  // out. `claimed_elsewhere` carries no control at all, which is the truthful
  // answer — the cost IS claimed, by a different mechanism.
  if (wholeGroupExcluded && effectiveCategory(outcome, answer) !== null) {
    return "claimed_elsewhere";
  }
  const fromOutcome = correctionReasonFor(outcome, isCash);
  if (fromOutcome !== null) return fromOutcome;
  // Reached only for a `proposed` outcome that was not declined — accepted,
  // or not yet answered (the mileage lock can exclude a group before it is
  // ever asked about). Every OTHER way this function can name an exclusion
  // is handled above, so if the caller says `applyAnswers` excluded it
  // anyway, the only remaining cause is a double-claim refusal.
  //
  // ⚠️ NOT dead now that the rescue check above also returns
  // `claimed_elsewhere`: that one needs a non-null effective category, and an
  // UNANSWERED `proposed` group excluded by a mileage drop has one (the
  // categoriser's own) while an unanswered `personal` group does not — so this
  // line is what still catches a `proposed` group whose `effectiveCategory`
  // somehow reads null.
  return wholeGroupExcluded ? "claimed_elsewhere" : null;
}
