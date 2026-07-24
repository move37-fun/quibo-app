import { expect, test } from "@playwright/test";

// Smoke test (a): the home page renders and lists the trade calculators.
// Trade cards come straight from config/trades.ts (app/page.tsx), so this needs
// no Supabase — it holds even with the in-memory/config fallback.
test("home page renders and lists trade calculators", async ({ page }) => {
  await page.goto("/");

  // Hero headline is present.
  await expect(
    page.getByRole("heading", { name: /how much CIS tax are you owed back/i }),
  ).toBeVisible();

  // The trade picker section.
  await expect(
    page.getByRole("heading", { name: /start with your trade/i }),
  ).toBeVisible();

  // Each trade is a card linking to its `<trade>-tax-calculator` slug. Scope to the
  // trade-picker section (id="trades") — the footer also links trades page-wide.
  const trades = page.locator("#trades");
  expect(
    await trades.locator('a[href$="-tax-calculator"]').count(),
  ).toBeGreaterThan(0);
  await expect(
    trades.locator('a[href="/electrician-tax-calculator"]'),
  ).toBeVisible();
});
