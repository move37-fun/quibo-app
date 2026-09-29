import type { ExpenseCategoryId } from "@/config/expense-categories";
import {
  type ManualCostItem,
  REVIEW_COST_GROUPS,
  type ReviewCostGroupId,
} from "./manual-costs";
import {
  ALWAYS_OPEN_CARD_ID,
  type ExpenseCard,
  type ExpenseForm,
} from "./types";

const REVIEW_GROUP_FOR_CATEGORY: Record<ExpenseCategoryId, ReviewCostGroupId> =
  {
    tools_and_equipment: "tools_and_equipment",
    materials: "materials",
    motor_and_fuel: "van",
    protective_clothing: "protective_clothing",
    phone_and_internet: "phone_and_internet",
    travel_and_subsistence: "travel_and_accommodation",
    professional_fees: "professional_fees",
    use_of_home: "other",
    other: "other",
  };

export interface ReviewGroup {
  id: ReviewCostGroupId;
  title: string;
  cards: readonly ExpenseCard[];
  manualCosts: readonly ManualCostItem[];
}

export function reviewGroupForCard(card: ExpenseCard): ReviewCostGroupId {
  if (card.claimCategory === "travel_and_subsistence") {
    return card.presentationCategory === "subsistence"
      ? "food"
      : "travel_and_accommodation";
  }
  return REVIEW_GROUP_FOR_CATEGORY[card.claimCategory];
}

export function reviewGroups(form: ExpenseForm): readonly ReviewGroup[] {
  return REVIEW_COST_GROUPS.map((group) => ({
    id: group.id,
    title: group.label,
    cards: form.cards.filter(
      (card) =>
        card.id !== ALWAYS_OPEN_CARD_ID &&
        reviewGroupForCard(card) === group.id &&
        (card.status !== "excluded" || group.id === "food"),
    ),
    manualCosts: form.manualCosts.filter((item) => item.group === group.id),
  })).filter((group) => group.cards.length > 0 || group.manualCosts.length > 0);
}

/** Excluded merchants keep the same category order, without counted manual costs. */
export function excludedReviewGroups(
  form: ExpenseForm,
): readonly ReviewGroup[] {
  return REVIEW_COST_GROUPS.map((group) => ({
    id: group.id,
    title: group.label,
    cards: form.cards.filter(
      (card) =>
        card.id !== ALWAYS_OPEN_CARD_ID &&
        card.status === "excluded" &&
        card.presentationCategory !== "subsistence" &&
        reviewGroupForCard(card) === group.id,
    ),
    manualCosts: [],
  })).filter((group) => group.cards.length > 0);
}
