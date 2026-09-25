import { expect, test } from "@playwright/test";

for (const viewport of [
  { name: "mobile", width: 390, height: 844 },
  { name: "desktop", width: 1440, height: 900 },
]) {
  test(`${viewport.name} visitor sees the estimate and joins without receiving a token`, async ({
    page,
  }) => {
    const legacyCaptureRequests: string[] = [];
    page.on("request", (request) => {
      if (/\/api\/(leads|facebook\/lead-form|twilio)\b/.test(request.url()))
        legacyCaptureRequests.push(request.url());
    });
    await page.setViewportSize(viewport);
    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: /your refund, worked out/i }),
    ).toBeVisible();
    await expect(
      page.getByText(/50% off the launch price once pricing is announced/i),
    ).toBeVisible();
    await page.getByLabel(/what's your average monthly pay/i).fill("3000");
    await page.getByRole("button", { name: /see my estimate/i }).click();
    await expect(
      page.getByText("Estimate: confirm before you file."),
    ).toBeVisible();
    await page.getByRole("button", { name: /^join the waitlist$/i }).click();
    await page.getByLabel("Full name").fill("Taylor Builder");
    await page.getByLabel("Phone number").fill("07712345678");
    await page
      .getByLabel("Email address")
      .fill(`taylor-${viewport.name}@example.com`);
    await page.getByRole("checkbox").check();
    const responsePromise = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/waitlist") &&
        response.request().method() === "POST",
    );
    await page.getByRole("button", { name: /save my place/i }).click();
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ ok: true });
    await expect(
      page.getByRole("heading", { name: /you're on the waitlist/i }),
    ).toBeVisible();
    await expect(
      page.getByText(/send your private link by WhatsApp when Quibo is ready/i),
    ).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/");
    expect(legacyCaptureRequests).toEqual([]);
    await expect(
      page.locator('a[href*="/estimate/"], a[href*="/upload/"]'),
    ).toHaveCount(0);
    const browserStorage = await page.evaluate(() =>
      JSON.stringify({
        local: { ...localStorage },
        session: { ...sessionStorage },
      }),
    );
    expect(browserStorage).not.toMatch(/\/(estimate|upload)\//);
    expect(
      await page
        .locator("body")
        .evaluate((node) => node.scrollWidth <= window.innerWidth),
    ).toBe(true);
  });
}
