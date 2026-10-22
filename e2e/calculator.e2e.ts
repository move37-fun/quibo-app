import { expect, type Page, test } from "@playwright/test";

// Programmatic scrollIntoView can move a page even with overflow hidden. Use a
// wheel action to prove a visitor can reach the footer and return to the navbar.
async function expectPageScrollable(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => ({
        headerTop: document
          .querySelector("main > header")
          ?.getBoundingClientRect().top,
        htmlOverflow: getComputedStyle(document.documentElement).overflowY,
        bodyOverflow: getComputedStyle(document.body).overflowY,
      })),
    )
    .toEqual({
      headerTop: 0,
      htmlOverflow: "visible",
      bodyOverflow: "visible",
    });
  await page.mouse.move(10, 100);
  await page.mouse.wheel(0, 600);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(0);
  await page.evaluate(() => window.scrollTo(0, 0));
}

// Smoke test (b): the calculator flow. Enter one monthly figure, get a
// low/central/high refund range with the "Estimate: confirm before you file."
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
    calc.getByText("Estimate: confirm before you file."),
  ).toBeVisible();
  await expect(calc.getByText(/you could be owed around/i)).toBeVisible();

  // The range renders as two GBP figures separated by an en dash; assert a £ figure shows.
  await expect(calc.getByText(/£[\d,]+/).first()).toBeVisible();
});

// Result and capture keep the page scrollable while showing only the calculator
// and shared site chrome, including after a result reload.
for (const path of ["/", "/electrician-tax-calculator"]) {
  test(`result and capture keep only the header, calculator and footer on ${path}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await page.goto(path);
    const calc = page.locator("#calculator");
    await calc.getByLabel(/what's your average monthly pay/i).fill("2800");
    await calc.getByRole("button", { name: /see my estimate/i }).click();
    for (const reload of [false, true]) {
      if (reload) await page.reload();
      await expect(calc.getByText(/you could be owed around/i)).toBeVisible();
      await expect(
        calc.getByRole("button", { name: /edit my numbers/i }),
      ).toHaveCount(0);
      await expect(
        calc.getByText(/Not right\? Edit your numbers below/),
      ).toHaveCount(0);
      await expect(page.locator("main h1")).toHaveCount(0);
      await expect(page.locator("#how-it-works, #faq")).toHaveCount(0);
      await expect(
        page.locator("main > :is(section, div):not(#calculator)"),
      ).toHaveCount(0);
      await expect(page.locator("main > header")).toBeVisible();
      await expect(page.locator("main > footer")).toBeVisible();
      await expectPageScrollable(page);
    }
    await calc.getByRole("button", { name: /want the exact figure/i }).click();
    await expect(page).toHaveURL(/step=capture/);
    await expect(
      calc.getByRole("heading", { name: "Want your exact figure?" }),
    ).toBeVisible();
    await expect(page.locator("main h1")).toHaveCount(0);
    await expect(page.locator("#how-it-works, #faq")).toHaveCount(0);
    await expect(
      page.locator("main > :is(section, div):not(#calculator)"),
    ).toHaveCount(0);
    await expect(page.locator("main > header")).toBeVisible();
    await expect(page.locator("main > footer")).toBeVisible();
    await expectPageScrollable(page);
    // Back from capture must return to the result, never reopen submitted input.
    await page.goBack({ waitUntil: "networkidle" });
    await expect(calc.getByText(/you could be owed around/i)).toBeVisible();
    await expect(
      calc.getByLabel(/what's your average monthly pay/i),
    ).toHaveCount(0);
  });
}
