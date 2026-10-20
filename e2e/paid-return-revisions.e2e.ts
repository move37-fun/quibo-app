import { readFile } from "node:fs/promises";
import { type Download, expect, test } from "@playwright/test";

async function downloadBytes(download: Download) {
  const path = await download.path();
  if (!path) throw new Error("Missing browser download");
  return readFile(path);
}

// Production components with fabricated case data; the fixture denies all billing.
test("downloads both confirmed versions without changing the purchase or charging again", async ({
  page,
}) => {
  const paymentRequests: string[] = [];
  page.on("request", (request) => {
    if (/\/api\/(billing|dashboard\/authorize)/.test(request.url()))
      paymentRequests.push(request.url());
  });
  await page.goto("/dev/return-preview?revisionMode=original");
  await expect(
    page.getByRole("button", { name: "Download my PDF", exact: true }),
  ).toBeDisabled();
  await page.getByRole("radio", { name: "No", exact: true }).check();
  const originalDownload = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download my PDF", exact: true })
    .click();
  const originalBefore = await downloadBytes(await originalDownload);
  await page.goto("/dev/return-preview?revisionMode=draft");
  const confirm = page.getByRole("button", {
    name: "Confirm and download revised PDF",
    exact: true,
  });
  await expect(confirm).toBeDisabled();
  for (const box of await page.getByRole("checkbox").all()) {
    await expect(box).not.toBeChecked();
    await box.check();
  }
  const revisedDownload = page.waitForEvent("download");
  await confirm.dblclick();
  const revisedPdf = await downloadBytes(await revisedDownload);
  expect(revisedPdf.subarray(0, 5).toString()).toBe("%PDF-");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Download my PDF", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() =>
      localStorage.getItem("demo-publication-requests"),
    ),
  ).toBe("1");
  await page.getByRole("link", { name: "Original", exact: true }).click();
  await page.getByRole("radio", { name: "No", exact: true }).check();
  const afterDownload = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download my PDF", exact: true })
    .click();
  const originalAfter = await downloadBytes(await afterDownload);
  expect(originalAfter.equals(originalBefore)).toBe(true);
  expect(paymentRequests).toHaveLength(0);
});

test("recovers a saved revision after a lost response and shows filed guidance on mobile", async ({
  page,
}) => {
  await page.goto("/dev/return-preview?revisionMode=draft&lostResponse=true");
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page
    .getByRole("button", { name: "Confirm and download revised PDF" })
    .click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "saved answers and original PDF" }),
  ).toContainText("saved answers and original PDF");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Download my PDF", exact: true }),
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
    page.getByRole("button", { name: "Confirm and download revised PDF" }),
  ).toBeDisabled();
});
