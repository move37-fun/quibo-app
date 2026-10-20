import { expect, test } from "@playwright/test";

// Production components with fabricated case data; the fixture denies all billing.
test("opens both confirmed tables without changing the purchase or charging again", async ({
  page,
}) => {
  const financialRequests: string[] = [];
  page.on("request", (request) => {
    if (
      /\/api\/(billing|dashboard\/authorize)/.test(request.url()) ||
      request.url().includes("format=pdf")
    )
      financialRequests.push(request.url());
  });
  const table = page.getByRole("table", { name: "Figures to enter on HMRC" });
  const expense = table
    .getByRole("row")
    .filter({ hasText: "Total allowable expenses" })
    .locator("td");
  await page.goto("/dev/return-preview?revisionMode=original");
  await expect(table).toHaveCount(0);
  await page.getByRole("radio", { name: "No", exact: true }).check();
  await expect(table).toBeVisible();
  const originalBefore = await expense.textContent();
  await page.goto("/dev/return-preview?revisionMode=draft");
  const confirm = page.getByRole("button", {
    name: "Confirm and open revised filing table",
    exact: true,
  });
  await expect(confirm).toBeDisabled();
  for (const box of await page.getByRole("checkbox").all()) {
    await expect(box).not.toBeChecked();
    await box.check();
  }
  await confirm.dblclick();
  await page.getByRole("radio", { name: "No", exact: true }).check();
  await expect(table).toBeVisible();
  expect(await expense.textContent()).not.toBe(originalBefore);
  await page.reload();
  await page.getByRole("radio", { name: "No", exact: true }).check();
  await expect(table).toBeVisible();
  expect(
    await page.evaluate(() =>
      localStorage.getItem("demo-publication-requests"),
    ),
  ).toBe("1");
  await page.getByRole("link", { name: "Original", exact: true }).click();
  await page.getByRole("radio", { name: "No", exact: true }).check();
  await expect(expense).toHaveText(originalBefore ?? "");
  expect(financialRequests).toHaveLength(0);
});

test("recovers a saved revision after a lost response and shows filed guidance on mobile", async ({
  page,
}) => {
  await page.goto("/dev/return-preview?revisionMode=draft&lostResponse=true");
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page
    .getByRole("button", { name: "Confirm and open revised filing table" })
    .click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "saved answers and original filing table" }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("radio", { name: "No", exact: true }).check();
  await expect(
    page.getByRole("table", { name: "Figures to enter on HMRC" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dev/return-preview?revisionMode=filed");
  await expect(
    page.getByText(
      /Updating answers in Quibo does not amend your return with HMRC/,
    ),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await expect(
    page.getByRole("button", { name: "Confirm and open revised filing table" }),
  ).toBeDisabled();
});
