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
