/**
 * WHY a merchant group is not being claimed — the fact that decides which
 * control its card carries.
 *
 * ⚠️ FIVE REASONS, NOT ONE "excluded" STATE, because they are not
 * interchangeable. Two are the customer's own decision to reverse; two are a
 * classifier guess they should overrule; one is Aaron's regulated deny list,
 * where only the MATCH is correctable and never the rule. A single flag would
 * make the deny-list card look like the others and invite giving it the same
 * control.
 *
 * ⚠️ NOT A PRESENTATION CATEGORY. `PresentationCategory` drives titling, and
 * three of these keep the merchant's own description as their title, so
 * overloading it would lose that.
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
  | "never_allowable";

export function exclusionReasonFor(
  outcome: Proposal["outcome"],
  answer: Answer | undefined,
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
  // A `proposed` group is excluded only by the customer's own decline. The
  // decline lives in `accepted: false`; `category` is still stamped on a
  // decline (for the evidence half of the append-only row) and must NOT be
  // read as an acceptance.
  if (
    (answer?.kind === "confirm_group" || answer?.kind === "confirm_batch") &&
    !answer.accepted
  ) {
    return "declined";
  }
  return null;
}
