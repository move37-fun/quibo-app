import type { ExcludedReviewSummary } from "./excluded-review-summary";
import { REVIEW_COST_GROUPS, type ReviewCostGroupId } from "./manual-costs";
import { reviewGroups } from "./review-groups";
import type { ExpenseForm } from "./types";

export interface ReviewGroupSummary {
  id: ReviewCostGroupId;
  foundPence: number;
  countedPence: number;
  waitingPence: number;
  countedPercentLabel: string | null;
}

function countedPercentLabel(
  foundPence: number,
  countedPence: number,
): string | null {
  if (foundPence <= 0 || countedPence > foundPence) return null;
  if (countedPence <= 0) return "0%";
  if (countedPence * 100 < foundPence) return "under 1%";
  const rounded = Math.round((countedPence / foundPence) * 100);
  if (rounded === 100 && countedPence < foundPence) return "99%";
  return `${rounded}%`;
}

/** One display projection for the group heading and sidebar; tax arithmetic stays in the form. */
export function reviewGroupSummaries(
  form: ExpenseForm,
  vanPurchasePence: number,
  excludedSummary?: ExcludedReviewSummary,
): readonly ReviewGroupSummary[] {
  const groups = reviewGroups(form);
  const excludedRows = new Map(
    excludedSummary?.rows.map((row) => [row.merchantKey, row]) ?? [],
  );
  return REVIEW_COST_GROUPS.flatMap(({ id }): ReviewGroupSummary[] => {
    const group = groups.find((entry) => entry.id === id);
    const cards = group?.cards ?? [];
    const manualCosts = group?.manualCosts ?? [];
    const vanPurchase = id === "van" ? Math.max(0, vanPurchasePence) : 0;
    const destination = excludedSummary?.destinations.find(
      (item) => item.groupId === id,
    );
    if (
      cards.length === 0 &&
      manualCosts.length === 0 &&
      vanPurchase === 0 &&
      !destination
    )
      return [];

    const manualTotal = manualCosts.reduce(
      (sum, item) => sum + item.workPence,
      0,
    );
    const foundPence =
      cards.reduce(
        (sum, card) =>
          sum +
          card.statementTotalPence -
          (card.groups ?? []).reduce(
            (excluded, group) =>
              excluded +
              (excludedRows.has(group.merchantKey) ? group.totalPence : 0),
            0,
          ),
        0,
      ) +
      manualTotal +
      vanPurchase +
      (destination?.foundPence ?? 0);
    const countedPence =
      cards.reduce(
        (sum, card) =>
          sum +
          (card.claimablePence ?? 0) -
          (card.groups ?? []).reduce(
            (excluded, group) =>
              excluded +
              (excludedRows.get(group.merchantKey)?.rescuedCountedPence ?? 0),
            0,
          ),
        0,
      ) +
      manualTotal +
      vanPurchase +
      (destination?.countedPence ?? 0);
    const waitingPence = cards.reduce(
      (sum, card) =>
        sum +
        (card.status === "needs_answer" || card.status === "needs_review"
          ? (card.possiblePence ?? card.statementTotalPence)
          : 0),
      0,
    );
    return [
      {
        id,
        foundPence,
        countedPence,
        waitingPence,
        countedPercentLabel: countedPercentLabel(foundPence, countedPence),
      },
    ];
  });
}

/** Combine the two travel tax subgroups into one Questions card and sidebar row. */
export function mergeTravelFoodSummaries(
  summaries: readonly ReviewGroupSummary[],
): readonly ReviewGroupSummary[] {
  const travel = summaries.find(
    (item) => item.id === "travel_and_accommodation",
  );
  const food = summaries.find((item) => item.id === "food");
  if (!food) return summaries;
  const foundPence = (travel?.foundPence ?? 0) + food.foundPence;
  const countedPence = (travel?.countedPence ?? 0) + food.countedPence;
  const merged: ReviewGroupSummary = {
    id: "travel_and_accommodation",
    foundPence,
    countedPence,
    waitingPence: (travel?.waitingPence ?? 0) + food.waitingPence,
    countedPercentLabel: countedPercentLabel(foundPence, countedPence),
  };
  return travel
    ? summaries
        .filter((item) => item.id !== "food")
        .map((item) => (item.id === "travel_and_accommodation" ? merged : item))
    : summaries.map((item) => (item.id === "food" ? merged : item));
}
