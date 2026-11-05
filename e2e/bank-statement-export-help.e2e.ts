import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 320, height: 720 } });

test("bank statement help stays inside its section on a narrow phone", async ({
  page,
}) => {
  await page.goto("/dev/documents-preview");
  const help = page.getByRole("button", {
    name: "How do I download my bank statements?",
  });
  await expect(help).toBeVisible();
  const family = page.locator(
    '[data-slot="collapsible-section"][data-document-family="bank"]',
  );
  const helpBox = await help.boundingBox();
  const familyBox = await family.boundingBox();
  if (!helpBox || !familyBox) throw new Error("Missing bank help layout");
  expect(helpBox.x + helpBox.width).toBeLessThanOrEqual(
    familyBox.x + familyBox.width,
  );
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});
