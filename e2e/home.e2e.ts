import { expect, test } from "@playwright/test";

// Smoke test (a): the home page renders Rich's 4 Sep 2026 layout — the refund
// figure, then the estimate widget, and no trade picker. Everything asserted here
// is hardcoded copy or comes from config/trades.ts (app/page.tsx), so this needs
// no Supabase and holds with the in-memory/config fallback.
test("home page leads with the refund figure and the estimate widget", async ({
  page,
}) => {
  await page.goto("/");

  // The h1 carries the typical-refund claim. Matched loosely on the words rather
  // than the figure: it is rendered from TYPICAL_REFUND_RANGE, and pinning the
  // number here would mean two places to edit when the claim changes.
  await expect(
    page.getByRole("heading", { level: 1, name: /typical CIS refund/i }),
  ).toBeVisible();

  // The advance-not-a-bill correction moved from the old h1 into the subhead.
  await expect(page.getByText(/an advance towards your tax/i)).toBeVisible();

  // The calculator is mounted on the landing page itself now, not just on the
  // trade pages — this heading is the widget's own first step.
  await expect(
    page.getByRole("heading", { name: /your CIS refund estimate/i }),
  ).toBeVisible();
});

// Smoke test (b): the trade picker is gone from the body but the footer still
// links every trade calculator. "There is no need for trade selection or
// location, that was ai seo or seo, we can have them on other pages" — Rich,
// 4 Sep 2026. Asserted as a PAIR: dropping the picker without keeping the footer
// links would leave the trade pages with no internal link at all.
test("home page has no trade picker, but still links trades from the footer", async ({
  page,
}) => {
  await page.goto("/");

  await expect(page.locator("#trades")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: /start with your trade/i }),
  ).toHaveCount(0);

  const footer = page.locator("footer");
  await expect(
    footer.locator('a[href="/electrician-tax-calculator"]'),
  ).toBeVisible();
  expect(
    await footer.locator('a[href$="-tax-calculator"]').count(),
  ).toBeGreaterThan(0);
});
