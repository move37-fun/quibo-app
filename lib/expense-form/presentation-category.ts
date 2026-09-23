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
      // Accommodation is checked BEFORE suppression: a hotel is a trigger for
      // the overnight-trip question, and suppressing it would lose the only
      // route by which travel meals can legitimately be claimed.
      if (looksLikeAccommodation(group.exampleDescription)) {
        return "accommodation";
      }
      return matchSubsistenceSuppression(group.exampleDescription) !== null
        ? "subsistence"
        : "other";
    // `use_of_home` has no merchant group of its own — a bank line for an energy
    // bill is not a use-of-home claim, and the flat rate comes from declared
    // hours. It is reached through "Anything else?" instead. See the spec's §10.
    case "use_of_home":
    case "other":
      return "other";
  }
}

/**
 * Whether this presentation category produces NO card.
 *
 * A suppressed group is still preserved in the review record as *not included* —
 * never as "legally disallowed", which is Rich's explicit wording. Removing a
 * question from the screen must never auto-approve or auto-reject the cost.
 */
export function isSuppressed(presentation: PresentationCategory): boolean {
  return presentation === "subsistence";
}
