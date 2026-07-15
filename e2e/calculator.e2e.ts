import { test, expect } from "@playwright/test";

// Smoke test (b): the calculator flow. Enter a total, get a low/central/high
// refund range with the "Estimate — confirm before you file." disclaimer.
// The engine is pure (config/tax-rates.ts) so this needs no Supabase.
test("calculator returns a refund range with the estimate disclaimer", async ({
  page,
}) => {
  await page.goto("/electrician-tax-calculator");

  // Scope to the interactive calculator widget (section id="calculator"). The page
  // also renders a static WorkedExample that repeats the disclaimer and a £ figure,
  // so page-wide selectors would be ambiguous — assert only inside the widget.
  const calc = page.locator("#calculator");

  // The only required field — total paid before deductions (placeholder "e.g. 42,000").
  // £42,000 stays under the £90k VAT gate and yields a positive refund on defaults.
  const total = calc.getByPlaceholder("e.g. 42,000");
  await expect(total).toBeVisible();
  await total.fill("42000");

  await calc.getByRole("button", { name: /see my estimate/i }).click();

  // The result screen leads with the disclaimer and a "You could be owed around" range.
  await expect(
    calc.getByText("Estimate — confirm before you file."),
  ).toBeVisible();
  await expect(calc.getByText(/you could be owed around/i)).toBeVisible();

  // The range renders as two GBP figures separated by an en dash; assert a £ figure shows.
  await expect(calc.getByText(/£[\d,]+/).first()).toBeVisible();
});
