import { expect, test } from "@playwright/test";

// An expired session or a hidden admin gate must fail, rather than screenshot /login.
for (const path of [
  "/admin",
  "/admin/leads",
  "/admin/documents",
  "/admin/ai-testing",
  "/admin/admins",
  "/admin/audit",
  "/admin/profile",
]) {
  test(`authenticated navigation to ${path}`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    expect(new URL(page.url()).pathname).toBe(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // Clicking a sidebar link proves hydration as well as initial server rendering.
    await page
      .getByRole("link", { name: "Leads", exact: true })
      .first()
      .click();
    await expect(page).toHaveURL(/\/admin\/leads$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Leads" }),
    ).toBeVisible();
  });
}
