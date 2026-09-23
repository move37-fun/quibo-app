import type { ExpenseCategoryId } from "@/config/expense-categories";

/** The bank payments that require an explicit, individual work-cost decision. */
export function requiresPaymentSelection(category: ExpenseCategoryId): boolean {
  return category === "motor_and_fuel" || category === "travel_and_subsistence";
}

/**
 * Whether a van payment reads as finance rather than running costs.
 *
 * Two signals, either sufficient. The wording of the payment itself is the
 * reliable one: a lender's name or the word "finance" identifies the payment
 * without needing anything from the subbie. `financeProvider` is what they
 * typed in `VanSetup`, and it only ever ADDS matches, catching the lender whose
 * bank narrative says neither (a "SANTANDER CONSUMER" line, say).
 *
 * ⚠️ PROVIDER WORDS ARE FILTERED BEFORE THEY ARE MATCHED. "Motor", "Finance"
 * and the like appear in half the lenders' names and in unrelated narratives,
 * so matching on them would tick fuel bought at a garage with "motor" in its
 * name — the exact over-claim this screen exists to stop.
 */
export function isVanFinancePayment(
  description: string,
  financeProvider: string | null = null,
): boolean {
  if (
    /\b(financ(?:e|ing|ial)|hire[ -]?purchase|motor[ -]?fin|vehicle[ -]?lease|van[ -]?lease|close brothers|black horse)\b/i.test(
      description,
    )
  ) {
    return true;
  }
  if (financeProvider === null) return false;
  const descriptionLower = description.toLowerCase();
  return financeProvider
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(
      (word) =>
        word.length >= 5 &&
        !["motor", "finance", "limited", "credit", "lease", "group"].includes(
          word,
        ),
    )
    .some((word) => descriptionLower.includes(word));
}

/**
 * Whether a payment starts ticked.
 *
 * ⛔ FINANCE IS THE ONLY ONE, AND IT DOES NOT WAIT ON A DECLARED PROVIDER.
 * Everything else starts unticked so the subbie selects their own work
 * payments: fuel, accommodation, travel and food all mix private spending
 * under one merchant, which is the over-claim this replaced. Finance is the
 * exception because a van finance instalment is not a mixed-use purchase; the
 * private-use share is applied to it afterwards, not decided per payment.
 *
 * Gating this on `financeProvider !== null` — as it briefly did — meant a
 * subbie who skipped that optional field got NOTHING pre-ticked, silently
 * losing the one exception on the screen where it was promised.
 */
export function isDefaultSelectedPayment(
  category: ExpenseCategoryId,
  description: string,
  financeProvider: string | null = null,
): boolean {
  return (
    category === "motor_and_fuel" &&
    isVanFinancePayment(description, financeProvider)
  );
}
