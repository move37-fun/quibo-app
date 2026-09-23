import type { ExpenseCategoryId } from "@/config/expense-categories";

/** The bank payments that require an explicit, individual work-cost decision. */
export function requiresPaymentSelection(category: ExpenseCategoryId): boolean {
  return category === "motor_and_fuel" || category === "travel_and_subsistence";
}

/** Finance is the single van-payment exception shown selected in the prototype. */
export function isVanFinancePayment(description: string): boolean {
  return /\b(financ(?:e|ing|ial)|hire[ -]?purchase|motor[ -]?fin|vehicle[ -]?lease|van[ -]?lease|close brothers|black horse)\b/i.test(
    description,
  );
}

export function isDefaultSelectedPayment(
  category: ExpenseCategoryId,
  description: string,
): boolean {
  return category === "motor_and_fuel" && isVanFinancePayment(description);
}
