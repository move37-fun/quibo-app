/**
 * The categories a customer may route a TRANSACTION into, and the sentinel for
 * "not for the business at all".
 *
 * ⚠️ ONE DEFINITION, SHARED BY THE RUNNER AND THE CARDS. Both surfaces let a
 * customer name a category (`place_unknown`/`cash_withdrawal` in
 * components/dashboard/QuestionRunner.tsx, and the excluded-card pickers in
 * components/dashboard/ExpenseCardView.tsx). A second copy would drift, and the
 * drift that matters is `use_of_home` reappearing in one of them.
 *
 * `use_of_home` is excluded and must stay excluded. Its claim is HMRC's
 * hours-banded flat rate applied to the hours the customer declares
 * (`use_of_home_hours`), never a share of a transaction's value: picking it here
 * claimed a household bill in full, bypassing the bands entirely and stacking on
 * top of the flat-rate claim. Apportioning household bills is the one thing
 * Aaron explicitly refused to have us do — "We don't want to get involved in
 * calculating this" — so it is not merely a wrong figure but a method he
 * declined. Driven off `needsCustomerHours` rather than a hardcoded id so a
 * tenth hours-based category inherits this by construction.
 */
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type ExpenseCategoryId,
} from "@/config/expense-categories";

/** "Not for the business." Deliberately not an `ExpenseCategoryId`. */
export const NOT_BUSINESS = "not_business" as const;

/** A category control's value: one of the nine, or the not-business sentinel. */
export type CategoryChoice = ExpenseCategoryId | typeof NOT_BUSINESS;

export const TRANSACTION_CATEGORIES: readonly ExpenseCategory[] =
  EXPENSE_CATEGORIES.filter((c) => !c.needsCustomerHours);
