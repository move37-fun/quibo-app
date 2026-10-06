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
  id:
    | "no_van"
    | "stays_away"
    | "never_allowable"
    | "food"
    | "ordinary_clothing"
    | "personal"
    | "place_unknown"
    | "cash_withdrawal";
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

function excludedGroupIdForCard(
  card: ExpenseCard,
): ExcludedReviewGroup["id"] | null {
  if (card.noVanAnswer) return "no_van";
  if (card.stayAwayExcluded) return "stays_away";
  const origin = card.aiExclusionOrigin;
  if (!origin) return null;
  switch (origin.kind) {
    case "personal":
      if (origin.personalReason === "food_shopping") return "food";
      if (origin.personalReason === "ordinary_clothing")
        return "ordinary_clothing";
      return "personal";
    case "never_allowable":
    case "place_unknown":
    case "cash_withdrawal":
      return origin.kind;
    default:
      return null;
  }
}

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

/** AI-left-out merchants follow the reference's reason groups, not tax categories. */
export function excludedReviewGroups(
  form: ExpenseForm,
): readonly ExcludedReviewGroup[] {
  const groups: readonly Omit<ExcludedReviewGroup, "cards">[] = [
    {
      id: "no_van",
      title: "Vehicle payments",
      description:
        "You said you do not use a van for work. These payments are not counted, but you can correct a merchant's category.",
    },
    {
      id: "stays_away",
      title: "Travel and food payments",
      description:
        "You said you do not stay away for work. These payments are not counted, but you can correct a merchant's category.",
    },
    {
      id: "never_allowable",
      title: "Never allowable",
      description:
        "We left these out because the payment mentions a fine, a tax payment or money you drew out, none of which can go on a tax return.",
    },
    {
      id: "food",
      title: "Food and shopping",
      description:
        "Food and supermarket shopping is usually personal spending. Check individual payments if you had a qualifying meal while working away.",
    },
    {
      id: "ordinary_clothing",
      title: "Clothing that is not workwear",
      description:
        "Ordinary clothes and trainers do not count, even when worn only on site. Safety boots, hard hats, gloves, hi-vis and overalls can count wherever you bought them.",
    },
    {
      id: "personal",
      title: "Other personal spending",
      description:
        "These looked personal, so they are not included in your work costs.",
    },
    {
      id: "place_unknown",
      title: "Could not place",
      description:
        "We could not tell what these payments were for from the statement alone.",
    },
    {
      id: "cash_withdrawal",
      title: "Cash withdrawals",
      description:
        "Taking out cash is not an expense by itself. Only the work purchases made with it can count.",
    },
  ];
  return groups
    .map((group) => ({
      ...group,
      cards: form.cards.filter(
        (card) => excludedGroupIdForCard(card) === group.id,
      ),
    }))
    .filter((group) => group.cards.length > 0);
}
