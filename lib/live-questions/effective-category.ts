/**
 * THE ONE PLACE that decides which expense category a proposal is treated as.
 *
 * Both `questions.ts` (which questions exist) and `apply.ts` (what is claimed,
 * and what the mileage guard tests) go through here, deliberately. Before this
 * module they disagreed: `apply.ts` guarded on the categoriser's PROPOSED
 * category and then filed the claim under the customer's ANSWERED one, so a
 * confirm answer overriding the category to `motor_and_fuel` sailed past a
 * mileage lock and was confirmed as motor spend — the double-claim the lock
 * exists to prevent, invisible on the page. Two fields deciding one question is
 * how that happened; do not "simplify" this back into two.
 */
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { Proposal } from "@/lib/expense-categorise/types";
import { type Answer, questionId } from "./types";

/**
 * The answer that decides this proposal's category, if the customer has given
 * one. `undefined` means "not asked yet or not answered" — never "declined",
 * which is carried inside the answer itself.
 *
 * The `unplaceable` branch looks under BOTH question ids, cash first. Which of
 * the two was actually ASKED is decided by `CASH_WITHDRAWAL_MARKERS`, and that
 * list can change between the visit that answered and the visit that applies;
 * checking both means such a change cannot orphan an answer already given.
 */
export function decidingAnswer(
  proposal: Proposal,
  byId: ReadonlyMap<string, Answer>,
): Answer | undefined {
  const { group, outcome } = proposal;

  if (outcome.kind === "unplaceable") {
    return (
      byId.get(questionId("cash_withdrawal", group.merchantKey)) ??
      byId.get(questionId("place_unknown", group.merchantKey))
    );
  }

  if (outcome.kind === "personal") {
    return byId.get(questionId("personal_spend", group.merchantKey));
  }

  if (outcome.kind === "proposed") {
    return byId.get(
      questionId(
        outcome.confidence === "high" ? "confirm_batch" : "confirm_group",
        group.merchantKey,
      ),
    );
  }

  if (outcome.kind === "never_allowable") {
    return byId.get(questionId("deny_list_correction", group.merchantKey));
  }

  // Reached only by an outcome kind with no category answer of its own.
  // ⚠️ never_allowable is handled ABOVE and is no longer a dead end: the deny
  // list is regulated content whose RULE the customer does not overrule, but
  // whose MATCH — a substring test against a bank narrative — they can correct.
  // The correction itself is never asked (no `deny_list_correction` member of
  // the `Question` union, and an unanswered deny-list group produces zero
  // questions); it is answerable only from its card. Its FOLLOW-UPS are asked
  // once it is rescued, though — questions.ts does not skip the outcome
  // outright, and this function is how it decides that (spec §4.3).
  return undefined;
}

/**
 * The category this proposal is EFFECTIVELY filed under — the customer's
 * choice where they made one, the categoriser's proposal otherwise, and `null`
 * when there is no claimable category at all.
 *
 * `answer.category === null` means two different things depending on the kind,
 * and collapsing them is a live bug in both directions:
 *  - on `confirm_batch`/`confirm_group` it means "no override" (the decline is
 *    carried by `accepted: false`), so it falls back to the proposed category;
 *  - on `place_unknown`/`cash_withdrawal` it means "not a business cost", and
 *    there is no proposed category behind an `unplaceable` outcome to fall
 *    back to, so it stays null.
 *  - on `personal_spend` it means "not a business cost", like place_unknown —
 *    the whole point of the question is that leaving it out is the default.
 *  - on `deny_list_correction` it means "agreed, leave it out": the customer
 *    read the phrase that matched and did not dispute it.
 */
export function effectiveCategory(
  outcome: Proposal["outcome"],
  answer: Answer | undefined,
): ExpenseCategoryId | null {
  const proposed = outcome.kind === "proposed" ? outcome.category : null;

  if (answer?.kind === "confirm_batch" || answer?.kind === "confirm_group") {
    return answer.category ?? proposed;
  }
  if (answer?.kind === "place_unknown" || answer?.kind === "cash_withdrawal") {
    return answer.category;
  }
  if (answer?.kind === "personal_spend") {
    // Their answer decides outright: null excludes, a category rescues. There is
    // no proposed category behind a `personal` outcome to fall back to, which is
    // also why an UNANSWERED personal proposal returns null below and claims
    // nothing.
    return answer.category;
  }
  if (answer?.kind === "deny_list_correction") {
    // Identical semantics to `personal_spend`: null excludes, a category
    // rescues. There is no proposed category behind a `never_allowable` outcome
    // to fall back to, so an uncorrected group returns null below and claims
    // nothing.
    return answer.category;
  }
  return proposed;
}
