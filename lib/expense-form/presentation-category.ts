/**
 * Which card a proposal becomes, for TITLING AND QUESTION SHAPE ONLY.
 *
 * ⛔ This decides no allowability. The nine `ExpenseCategoryId` values do that,
 * behind `EXPENSE_TAXONOMY_SIGNED_OFF`. Rich wants "Boots & clothing" and
 * "Accountant"; his analyst taxonomy has thirty codes and ours has nine, so this
 * module buys his specificity without reopening a signed allowability gate.
 */
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { MerchantGroup } from "@/lib/expense-categorize/types";
import { matchAccountancy, matchSubsistenceSuppression } from "./matchers";
import type { PresentationCategory } from "./types";

/** Narratives that mark an overnight stay, which is a QUESTION TRIGGER, not proof. */
const ACCOMMODATION: readonly string[] = [
  "premier inn",
  "travelodge",
  "holiday inn",
  "ibis",
  "hotel",
  "b&b",
  "bed and breakfast",
  "airbnb",
  "booking.com",
];

function looksLikeAccommodation(text: string): boolean {
  const lower = text.toLowerCase();
  return ACCOMMODATION.some((n) => lower.includes(n));
}

export function presentationCategoryFor(
  category: ExpenseCategoryId,
  group: MerchantGroup,
  reviewGroup?: "food" | "travel_and_accommodation",
): PresentationCategory {
  switch (category) {
    case "materials":
    case "tools_and_equipment":
      return "tools_materials";
    case "protective_clothing":
      return "clothing";
    case "phone_and_internet":
      return "phone";
    case "motor_and_fuel":
      return "vehicle";
    case "professional_fees":
      // The one narrative split that changes a TAX outcome rather than wording.
      return matchAccountancy(group.exampleDescription) !== null
        ? "accountancy"
        : "other";
    case "travel_and_subsistence":
      if (reviewGroup === "food") return "subsistence";
      // The combined visible category must retain food and hotel guidance.
      // An explicit legacy Food choice still identifies an ambiguous merchant.
      // Accommodation is checked BEFORE suppression: a hotel is a trigger for
      // the overnight-trip question, and suppressing it would lose the only
      // route by which travel meals can legitimately be claimed.
      if (looksLikeAccommodation(group.exampleDescription)) {
        return "accommodation";
      }
      return matchSubsistenceSuppression(group.exampleDescription) !== null
        ? "subsistence"
        : "travel";
    // Historical household proposals remain visible among excluded costs.
    case "use_of_home":
    case "other":
      return "other";
  }
}
