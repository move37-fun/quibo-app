import { expect, test } from "@playwright/test";

// Smoke test (b): the calculator flow. Enter one monthly figure, get a
// low/central/high refund range with the "Estimate — confirm before you file."
// disclaimer. The engine is pure (config/tax-rates.ts) so this needs no Supabase.
test("calculator returns a refund range with the estimate disclaimer", async ({
  page,
}) => {
  await page.goto("/electrician-tax-calculator");

  // Scope to the interactive calculator widget (section id="calculator"). The page
  // also renders a static WorkedExample that repeats the disclaimer and a £ figure,
  // so page-wide selectors would be ambiguous — assert only inside the widget.
  const calc = page.locator("#calculator");

  // The only question: monthly pay, as received after CIS. `annualGrossFromMonthlyNet`
  // grosses it up (× 12 ÷ 0.8, Aaron's 4 Sep 2026 ruling — it was × 1.2 before), so
  // £3,000 a month is £45,000 a year — under the £90k VAT gate, which bites at £6,000
  // a month rather than the £7,500 a bare ÷ 12 would suggest, and yields a positive
  // refund on the trade defaults.
  //
  // Located by LABEL, not placeholder: "e.g. 3,000" is also the placeholder on the
  // optional "assets sold" field, so it is unique on this screen only because that
  // section starts closed. The label is what identifies the field to a subbie.
  const monthlyPay = calc.getByLabel(/what's your average monthly pay/i);
  await expect(monthlyPay).toBeVisible();
  await monthlyPay.fill("3000");

  await calc.getByRole("button", { name: /see my estimate/i }).click();

  // The result screen leads with the disclaimer and a "You could be owed around" range.
  await expect(
    calc.getByText("Estimate — confirm before you file."),
  ).toBeVisible();
  await expect(calc.getByText(/you could be owed around/i)).toBeVisible();

  // The range renders as two GBP figures separated by an en dash; assert a £ figure shows.
  await expect(calc.getByText(/£[\d,]+/).first()).toBeVisible();
});
