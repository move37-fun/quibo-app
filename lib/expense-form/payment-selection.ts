import type { ExpenseCategoryId } from "@/config/expense-categories";

/**
 * The bank payments that require an explicit, individual work-cost decision.
 *
 * ⛔ THIS IS NOT JUST A UI SWITCH. `lib/live-questions/apply.ts`'s
 * `reconcileGroupLines` reads this SAME predicate to decide how a claim for
 * the category is actually computed: for these two, an undecided payment
 * (no per-line disposition) defaults to EXCLUDED unless
 * `isDefaultSelectedPayment` says otherwise, because van/travel/accommodation/
 * food genuinely mix personal and business spend under one merchant. Widening
 * this list to a category that is normally ALL business for a subbie (materials,
 * tools, clothing, professional fees) would silently exclude every existing
 * customer's spend there the moment they have no per-line dispositions yet —
 * which is effectively everyone, since that mechanism is barely used outside
 * van/travel today. Confirmed the hard way: widening this to `"materials"`
 * turned a £10,200 confirmed claim into £0 in `ExpenseCardView.test.tsx`'s own
 * fixture. A per-payment EXCLUDE control for those other categories needs its
 * own UI, built on the group's existing confirm/`group_work_amount` answer as
 * the default (via `lib/dispositions/resolve.ts`'s `reconciledWorkUsePercent`),
 * never by joining this list.
 */
export function requiresPaymentSelection(category: ExpenseCategoryId): boolean {
  return category === "motor_and_fuel" || category === "travel_and_subsistence";
}

/**
 * Categories whose accepted payments start included in the merchant's answer
 * (a builders' merchant, a phone provider, a tool shop, protective clothing,
 * an accountant's fee) — where a per-payment control's job is narrower than
 * `requiresPaymentSelection`'s: not "decide every payment from scratch", but
 * "pull ONE wrong payment back out of an otherwise-accepted merchant group".
 *
 * ⛔ DELIBERATELY SEPARATE FROM `requiresPaymentSelection` AND READ BY NEITHER
 * `PaymentSelection` NOR `apply.ts`. `PaymentInclusion` (the component built
 * for this list) defaults every payment CHECKED, from the row's own current
 * category/share — i.e. whatever the group's confirm/`group_work_amount`
 * answer already claims — so mounting this control can never itself shrink a
 * claim already accepted elsewhere on the page. `motor_and_fuel` and
 * `travel_and_subsistence` are excluded here on purpose: they already have
 * their own, different, default-UNCHECKED control (`PaymentSelection`), and
 * `apply.ts`'s `reconcileGroupLines` branches on `requiresPaymentSelection`
 * alone, so a category can never sit in both lists.
 */
export function excludablePaymentCategory(
  category: ExpenseCategoryId,
): boolean {
  return (
    category === "materials" ||
    category === "tools_and_equipment" ||
    category === "protective_clothing" ||
    category === "phone_and_internet" ||
    category === "professional_fees" ||
    category === "other"
  );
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
