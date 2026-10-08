import { EXPENSE_CATEGORIES } from "@/config/expense-categories";
import type { ExpenseCalculationDetail } from "./form-calculation-explanation";

/** One category view shared by the Form page and the saved PDF working. */
export function expenseCalculationGroups(
  details: readonly ExpenseCalculationDetail[],
) {
  return [
    ...EXPENSE_CATEGORIES.map(({ id, label }) => ({ id, label })),
    { id: "use_of_home", label: "Working from home" },
    { id: "not_claimed", label: "Not claimed" },
  ].flatMap(({ id, label }) => {
    const items = details.filter((detail) => detail.category === id);
    return items.length
      ? [
          {
            id,
            label,
            items,
            subtotal: items.reduce(
              (sum, detail) => sum + detail.claimedPence,
              0,
            ),
          },
        ]
      : [];
  });
}
