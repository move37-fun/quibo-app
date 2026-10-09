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

export interface ExcludedReviewGroup {
  id: ReviewCostGroupId;
  title: string;
  description: string;
  cards: readonly ExpenseCard[];
}

export const TRAVEL_FOOD_LABEL = "Travel, accommodation & food";

/** Merchant category choices mirror the visible Questions cards. */
export const REVIEW_CATEGORY_OPTIONS = REVIEW_COST_GROUPS.filter(
  (group) => group.id !== "food",
).map((group) =>
  group.id === "travel_and_accommodation"
    ? { ...group, label: TRAVEL_FOOD_LABEL }
    : group,
);

/** An AI-origin exclusion is distinct from a customer's own zero-work answer. */
export function isAiExcludedCard(card: ExpenseCard): boolean {
  return card.aiExclusionOrigin != null;
}

export function reviewGroupForCard(card: ExpenseCard): ReviewCostGroupId {
  return reviewGroupForCategory(
    card.claimCategory,
    card.presentationCategory === "subsistence",
  );
}

export function reviewGroupForCategory(
  category: ExpenseCategoryId,
  food = false,
): ReviewCostGroupId {
  if (category === "travel_and_subsistence")
    return food ? "food" : "travel_and_accommodation";
  return REVIEW_GROUP_FOR_CATEGORY[category];
}

export function reviewGroups(form: ExpenseForm): readonly ReviewGroup[] {
  return REVIEW_COST_GROUPS.map((group) => ({
    id: group.id,
    title: group.label,
    cards: form.cards.filter(
      (card) =>
        card.id !== ALWAYS_OPEN_CARD_ID &&
        reviewGroupForCard(card) === group.id &&
        !card.noVanAnswer &&
        !card.stayAwayExcluded &&
        (!isAiExcludedCard(card) || card.status === "ready_for_draft"),
    ),
    manualCosts: form.manualCosts.filter((item) => item.group === group.id),
  })).filter((group) => group.cards.length > 0 || group.manualCosts.length > 0);
}

/** One visible card while retaining distinct Food and Travel merchant categories. */
export function mergeTravelFoodGroups(
  groups: readonly ReviewGroup[],
): readonly ReviewGroup[] {
  const travel = groups.find(
    (group) => group.id === "travel_and_accommodation",
  );
  const food = groups.find((group) => group.id === "food");
  if (!travel && !food) return groups;
  const merged: ReviewGroup = {
    id: "travel_and_accommodation",
    title: TRAVEL_FOOD_LABEL,
    cards: [...(travel?.cards ?? []), ...(food?.cards ?? [])],
    manualCosts: [...(travel?.manualCosts ?? []), ...(food?.manualCosts ?? [])],
  };
  return travel
    ? groups
        .filter((group) => group.id !== "food")
        .map((group) =>
          group.id === "travel_and_accommodation" ? merged : group,
        )
    : groups.map((group) => (group.id === "food" ? merged : group));
}

/** Excluded merchants use the same visible cost categories as counted ones. */
export function excludedReviewGroups(
  form: ExpenseForm,
): readonly ExcludedReviewGroup[] {
  const excludedCards = form.cards.filter(
    (card) =>
      card.noVanAnswer || card.stayAwayExcluded || isAiExcludedCard(card),
  );
  return REVIEW_CATEGORY_OPTIONS.map((group) => {
    const cards = excludedCards.filter((card) => {
      // Uncorrected clothing exclusions have no claim category yet, but their
      // known workwear family still decides the visible category.
      const category =
        card.claimCategory === "other" &&
        card.aiExclusionOrigin?.kind === "personal" &&
        card.aiExclusionOrigin.personalReason === "ordinary_clothing"
          ? "protective_clothing"
          : reviewGroupForCard(card);
      return (
        (category === "food" ? "travel_and_accommodation" : category) ===
        group.id
      );
    });
    const description = cards.some((card) => card.noVanAnswer)
      ? "You said you do not use a van for work. These payments are not counted, but you can correct a merchant's category."
      : group.id === "protective_clothing"
        ? "Ordinary clothes and trainers do not count, even when worn only on site. Safety boots, hard hats, gloves, hi-vis and overalls can count wherever you bought them."
        : cards.some((card) => card.exclusionReason === "never_allowable")
          ? "Payments that are fines, tax payments or money you drew out cannot go on a tax return. If we classified a merchant incorrectly, correct its category below."
          : "";
    return { id: group.id, title: group.label, description, cards };
  }).filter((group) => group.cards.length > 0);
}
