import type { RecomputeResult } from "@/lib/recompute/types";

/** A computed figure can still omit a known deduction or disposal. */
export function incompleteReturnReason(result: RecomputeResult): string | null {
  const omittedExpense = result.expenses.withheld.find(
    (reason) => reason !== "use_of_home_below_minimum",
  );
  if (omittedExpense) return omittedExpense;
  if ((result.withheldDisposalPence ?? 0) > 0) {
    return result.withheldDisposalReason ?? "disposal_income_unresolved";
  }
  const omittedAllowance = result.capitalAllowances.find(
    (allowance) => allowance.kind === "withheld",
  );
  return omittedAllowance?.kind === "withheld" ? omittedAllowance.reason : null;
}
