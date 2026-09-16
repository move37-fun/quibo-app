"use client";

/**
 * Category `<option>`s shared by every surface that lets a customer name a
 * category — the runner's `PlaceUnknownQuestion`/`CashWithdrawalQuestion` and
 * the excluded cards' pickers.
 *
 * `notBusinessLabel` is a prop, not a second hardcoded string, precisely so
 * call sites can word it differently ("Not for the business" vs "None of it
 * was for the business") without the option LIST duplicating and drifting.
 */
import {
  NOT_BUSINESS,
  TRANSACTION_CATEGORIES,
} from "@/lib/expense-form/transaction-categories";
import { cn } from "@/lib/utils";

/**
 * The native `<select>` class every surface rendering `CategoryOptions` uses.
 *
 * ⚠️ Native rather than a Base UI Select, for the reason `ExpenseCardView`
 * records at its own copy: Base UI's Select needs a controlled open state this
 * control has no use for. `ExpenseCardView` and `QuestionRunner` each still
 * carry an identical private copy; they should converge on this one, but they
 * are left alone here rather than restyled in a commit about the ledger.
 */
export const CATEGORY_SELECT_CLASS = cn(
  "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm",
);

export function CategoryOptions({
  notBusinessLabel,
}: {
  notBusinessLabel: string;
}) {
  return (
    <>
      <option value="" disabled>
        Choose one
      </option>
      {TRANSACTION_CATEGORIES.map((c) => (
        <option key={c.id} value={c.id}>
          {c.label}
        </option>
      ))}
      <option value={NOT_BUSINESS}>{notBusinessLabel}</option>
    </>
  );
}
