import path from "node:path";
import { expect, test } from "@playwright/test";

/** Real authenticated workflow; no API mocks or automatic contact sends. */
test("mixed test PDFs, saved comparison, publication, Leads inclusion and deletion", async ({
  page,
}) => {
  const name = `Browser AI fixture ${Date.now()}`;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/admin/ai-testing");
  await expect(
    page.getByRole("heading", { name: "AI testing", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Internal name").fill(name);
  await page.getByRole("button", { name: "Create case", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Delete test case" }),
  ).toBeVisible();
  const samples = ["BANK", "CARD", "CIS"].map(
    (kind) => process.env[`AI_TEST_E2E_${kind}_PDF`] as string,
  );
  await page.locator('input[type="file"]').setInputFiles(samples);
  for (const [index, type] of ["bank", "credit_card", "cis"].entries())
    await page
      .getByLabel(`Document type for ${path.basename(samples[index])}`)
      .selectOption(type);
  const upload = page.waitForResponse(
    (response) =>
      response.url().endsWith("/documents") &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Upload 3 PDFs", exact: true })
    .click();
  expect((await upload).ok()).toBe(true);
  await expect(
    page.getByRole("button", { name: "Run published prompts" }),
  ).toBeEnabled();

  const baselineResponse = page.waitForResponse(
    (response) =>
      /\/cases\/[^/]+\/runs$/.test(response.url()) &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Run published prompts" }).click();
  const baseline = await (await baselineResponse).json();
  await expect(
    page.getByText("Exact saved requests", { exact: true }),
  ).toBeVisible({ timeout: 600_000 });
  await expect(
    page.getByText("Validated extraction", { exact: true }).first(),
  ).toBeVisible();
  await page
    .getByLabel("Internal run note")
    .fill(
      "Browser fixture reviewed against separately uploaded sample copies.",
    );
  await page.getByRole("button", { name: "Save note", exact: true }).click();
  await expect(page.getByText("Note saved.")).toBeVisible();

  await page.getByRole("tab", { name: "Prompts", exact: true }).click();
  const instructions = page.getByLabel("Instruction text");
  const originalInstructions = await instructions.inputValue();
  await instructions.fill(
    `${originalInstructions}\nRead each field carefully.`,
  );
  await page
    .getByLabel("Change note")
    .fill("Disposable browser comparison fixture");
  const savedDraftResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/prompts") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save new draft version" }).click();
  const savedDraft = await (await savedDraftResponse).json();
  await expect(
    page.getByText("Draft saved. Run it against a selected test case."),
  ).toBeVisible();
  const draftResponse = page.waitForResponse(
    (response) =>
      /\/cases\/[^/]+\/runs$/.test(response.url()) &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Test draft on selected case" })
    .click();
  const draftRun = await (await draftResponse).json();
  await expect(
    page.getByRole("tab", { name: "Cases and runs" }),
  ).toHaveAttribute("aria-selected", "true", { timeout: 600_000 });
  await page.getByRole("tab", { name: "Prompts", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Version", exact: true })
    .selectOption(savedDraft.id);
  await page
    .getByRole("combobox", { name: "Published baseline run", exact: true })
    .selectOption(baseline.id);
  await page
    .getByRole("combobox", { name: "Draft run", exact: true })
    .selectOption(draftRun.id);
  await page.getByRole("button", { name: "Open saved comparison" }).click();
  await expect(
    page.getByRole("button", { name: "Publish draft", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "I reviewed this comparison" })
    .click();
  await page
    .getByRole("button", { name: "Publish draft", exact: true })
    .click();
  const publication = page.waitForResponse((response) =>
    response.url().endsWith("/publish"),
  );
  await page.getByRole("button", { name: "Confirm publication" }).click();
  expect((await publication).ok()).toBe(true);
  await expect(
    page.getByText(
      "Prompt published. New customer batches will use this version.",
    ),
  ).toBeVisible();

  // Restore the original instruction bytes through the publication gate.
  // The just-published draft run is now the active version's saved baseline.
  await page.getByLabel("Instruction text").fill(originalInstructions);
  await page
    .getByLabel("Change note")
    .fill("Restore original instructions after staging verification");
  const restoreVersionResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith("/prompts") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Save new draft version" }).click();
  const restoreVersion = await (await restoreVersionResponse).json();
  await expect(
    page.getByText("Draft saved. Run it against a selected test case."),
  ).toBeVisible();
  const restoreRunResponse = page.waitForResponse(
    (response) =>
      /\/cases\/[^/]+\/runs$/.test(response.url()) &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Test draft on selected case" })
    .click();
  const restoreRun = await (await restoreRunResponse).json();
  await expect(
    page.getByRole("tab", { name: "Cases and runs" }),
  ).toHaveAttribute("aria-selected", "true", { timeout: 600_000 });
  await page.getByRole("tab", { name: "Prompts", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Version", exact: true })
    .selectOption(restoreVersion.id);
  await page
    .getByRole("combobox", { name: "Published baseline run", exact: true })
    .selectOption(draftRun.id);
  await page
    .getByRole("combobox", { name: "Draft run", exact: true })
    .selectOption(restoreRun.id);
  await page.getByRole("button", { name: "Open saved comparison" }).click();
  await page
    .getByRole("button", { name: "I reviewed this comparison" })
    .click();
  await page
    .getByRole("button", { name: "Publish draft", exact: true })
    .click();
  const restorePublication = page.waitForResponse((response) =>
    response.url().endsWith("/publish"),
  );
  await page.getByRole("button", { name: "Confirm publication" }).click();
  expect((await restorePublication).ok()).toBe(true);
  await expect(
    page.getByText(
      "Prompt published. New customer batches will use this version.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Instruction text")).toHaveValue(
    originalInstructions,
  );

  await page.goto(`/admin/leads?q=${encodeURIComponent(name)}`);
  await expect(
    page.getByRole("cell", { name: `${name} Test`, exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  await page
    .getByRole("menuitemcheckbox", { name: "Include test cases" })
    .click();
  await expect(
    page.getByRole("cell", { name: `${name} Test`, exact: true }),
  ).toBeVisible();
  await page.goto("/admin/ai-testing");
  await page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("button", { name: "Delete test case" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const deletion = page.waitForResponse(
    (response) => response.request().method() === "DELETE",
  );
  await page.getByRole("button", { name: "Confirm deletion" }).click();
  expect((await deletion).ok()).toBe(true);
  await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});
