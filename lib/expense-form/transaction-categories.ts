/** Active categories available for customer transaction corrections. */
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type ExpenseCategoryId,
} from "@/config/expense-categories";

/** "Not for the business." Deliberately not an `ExpenseCategoryId`. */
export const NOT_BUSINESS = "not_business" as const;

/** A category control's value: one of the nine, or the not-business sentinel. */
export type CategoryChoice = ExpenseCategoryId | typeof NOT_BUSINESS;

/** Exclude retired categories and any non-transaction allowance metadata. */
export function transactionCategoriesFrom(
  categories: readonly ExpenseCategory[],
): readonly ExpenseCategory[] {
  return categories.filter((c) => c.id !== "use_of_home");
}

export const TRANSACTION_CATEGORIES: readonly ExpenseCategory[] =
  transactionCategoriesFrom(EXPENSE_CATEGORIES);
