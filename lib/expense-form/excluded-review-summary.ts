import type { Proposal } from "@/lib/expense-categorize/types";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import { isCashWithdrawal } from "@/lib/live-questions/cash";
import type { ConfirmedClaim } from "@/lib/live-questions/types";
import type { ReviewCostGroupId } from "./manual-costs";
import { reviewGroupForCategory } from "./review-groups";
import { dispositionKeys } from "./scope";

// Exclusion reasons are evidence, independent of the visible cost categories.
export type ExcludedReasonId =
  | "food"
  | "ordinary_clothing"
  | "personal"
  | "never_allowable"
  | "cash_withdrawal"
  | "place_unknown";

export interface ExcludedMerchantSummary {
  merchantKey: string;
  reasonId: ExcludedReasonId;
  leftOutPence: number;
  rescuedFoundPence: number;
  rescuedCountedPence: number;
  rescuedPaymentCount: number;
  destinationGroupIds: readonly ReviewCostGroupId[];
}

export interface ExcludedReviewSummary {
  leftOutPence: number;
  rescuedFoundPence: number;
  rescuedPaymentCount: number;
  rows: readonly ExcludedMerchantSummary[];
  destinations: readonly {
    groupId: ReviewCostGroupId;
    foundPence: number;
    countedPence: number;
  }[];
}

function reasonId(proposal: Proposal): ExcludedReasonId | null {
  switch (proposal.outcome.kind) {
    case "personal":
      if (proposal.outcome.personalReason === "food_shopping") return "food";
      if (proposal.outcome.personalReason === "ordinary_clothing")
        return "ordinary_clothing";
      return "personal";
    case "never_allowable":
      return "never_allowable";
    case "unplaceable":
      return isCashWithdrawal(proposal.group)
        ? "cash_withdrawal"
        : "place_unknown";
    default:
      return null;
  }
}

/** Reconcile original AI exclusions against confirmed, payment-scoped claims. */
export function excludedReviewSummary(
  proposals: readonly Proposal[],
  applied: AppliedAnswers,
): ExcludedReviewSummary {
  const rows: ExcludedMerchantSummary[] = [];
  const destinations = new Map<
    ReviewCostGroupId,
    { foundPence: number; countedPence: number }
  >();
  let leftOutPence = 0;
  let rescuedFoundPence = 0;
  let rescuedPaymentCount = 0;

  for (const proposal of proposals) {
    const reason = reasonId(proposal);
    if (!reason) continue;
    const { group } = proposal;
    const categoryQuestionPending = applied.outstanding.some(
      (question) =>
        "group" in question && question.group.merchantKey === group.merchantKey,
    );
    const keys = dispositionKeys(group.lines);
    const payments = group.lines.map((line, index) => ({
      key: keys[index],
      amount: line.moneyOutPence,
    }));
    const available = new Map(
      payments.map((payment) => [payment.key, payment.amount]),
    );
    const rescued = new Set<string>();
    const merchantDestinations = new Set<ReviewCostGroupId>();
    let merchantRescuedPence = 0;
    let merchantCountedPence = 0;

    const claims = applied.confirmed.filter(
      (claim): claim is ConfirmedClaim =>
        !categoryQuestionPending &&
        claim.proposal.group.merchantKey === group.merchantKey &&
        claim.claimablePence > 0,
    );
    for (const claim of claims) {
      const selectedKeys =
        claim.sourceLineKeys ?? payments.map((payment) => payment.key);
      const newlyRescued = selectedKeys.filter(
        (key) => available.has(key) && !rescued.has(key),
      );
      if (newlyRescued.length === 0) continue;
      const foundPence = newlyRescued.reduce(
        (sum, key) => sum + (available.get(key) ?? 0),
        0,
      );
      const claimGrossPence = selectedKeys.reduce(
        (sum, key) => sum + (available.get(key) ?? 0),
        0,
      );
      const countedPence =
        claimGrossPence > 0
          ? Math.round((claim.claimablePence * foundPence) / claimGrossPence)
          : 0;
      const groupId = reviewGroupForCategory(
        claim.category,
        reason === "food" && claim.category === "travel_and_subsistence",
      );
      const previous = destinations.get(groupId) ?? {
        foundPence: 0,
        countedPence: 0,
      };
      destinations.set(groupId, {
        foundPence: previous.foundPence + foundPence,
        countedPence: previous.countedPence + countedPence,
      });
      merchantDestinations.add(groupId);
      for (const key of newlyRescued) rescued.add(key);
      merchantRescuedPence += foundPence;
      merchantCountedPence += countedPence;
    }
    const originalPence =
      payments.length > 0
        ? payments.reduce((sum, payment) => sum + payment.amount, 0)
        : group.totalPence;
    const merchantLeftOutPence = Math.max(
      0,
      originalPence - merchantRescuedPence,
    );
    leftOutPence += merchantLeftOutPence;
    rescuedFoundPence += merchantRescuedPence;
    rescuedPaymentCount += rescued.size;
    rows.push({
      merchantKey: group.merchantKey,
      reasonId: reason,
      leftOutPence: merchantLeftOutPence,
      rescuedFoundPence: merchantRescuedPence,
      rescuedCountedPence: merchantCountedPence,
      rescuedPaymentCount: rescued.size,
      destinationGroupIds: [...merchantDestinations],
    });
  }

  return {
    leftOutPence,
    rescuedFoundPence,
    rescuedPaymentCount,
    rows,
    destinations: [...destinations].map(([groupId, amounts]) => ({
      groupId,
      ...amounts,
    })),
  };
}
