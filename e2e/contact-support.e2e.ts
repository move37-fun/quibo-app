import { expect, test } from "@playwright/test";

test("footer support opens, preserves the message and submits safe attribution", async ({
  page,
}) => {
  let submitted: Record<string, unknown> | null = null;
  await page.route("**/api/contact", async (route) => {
    submitted = route.request().postDataJSON();
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });
  await page.goto("/about?case=private-case#help");
  const trigger = page
    .locator("footer")
    .getByRole("button", { name: "Contact support", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Contact support" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");
  await dialog.getByLabel("Your name").fill("Dave");
  await dialog
    .getByLabel("Email", { exact: true })
    .fill("dave@example.invalid");
  await dialog
    .getByLabel("Message", { exact: true })
    .fill("Please help with my documents.");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Send message" }).click();
  await expect(dialog.getByText("Thanks. Message received")).toBeVisible();
  expect(submitted).toMatchObject({
    message: "Please help with my documents.",
    sourcePage: "/about",
    entryPoint: "footer",
  });
  expect(JSON.stringify(submitted)).not.toContain("private-case");
});
