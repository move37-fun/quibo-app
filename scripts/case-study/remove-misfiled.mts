/**
 * Remove documents from a token's case through the product's own removal control.
 *
 * Deleting the rows directly is impossible by design: document_parse_attempts is
 * append-only at the database level, so the parse history of a document outlives any
 * attempt to erase it. The supported path is the UI's remove button, which marks the
 * document removed and re-points the proposals that depended on it.
 */
import { chromium } from "@playwright/test";
import { loadEnv } from "./env.mts";
import { dismissCookieBanner } from "./journey.mts";

const env = loadEnv();
const [token, namePrefix] = process.argv.slice(2);
if (!token || !namePrefix) throw new Error("usage: remove-misfiled.mts <token> <name-prefix>");

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1200 } });
const page = await ctx.newPage();
await page.goto(`${env.baseUrl}/upload/${token}/documents`, { waitUntil: "networkidle" });
await dismissCookieBanner(page);

for (let removed = 0; removed < 40; removed++) {
  // Re-query every iteration: each removal re-renders the list, invalidating handles.
  const buttons = page.locator(
    `button[aria-label*="${namePrefix}" i]:not([aria-label*="Check again" i])`,
  );
  const n = await buttons.count();
  if (n === 0) {
    console.log(`no documents left matching "${namePrefix}"`);
    break;
  }
  const label = await buttons.first().getAttribute("aria-label");
  await buttons.first().click();

  // Confirm inside the dialog, not by global role: the page behind it also renders
  // remove controls, and a global match can resolve to one the modal is covering.
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible", timeout: 10_000 });
  await dialog.getByRole("button", { name: /^remove statement$/i }).click();
  await dialog.waitFor({ state: "hidden", timeout: 20_000 }).catch(() => {});

  // Reload rather than trust the in-place re-render. Removal re-points the proposals that
  // referenced the document, so the list that comes back is genuinely different, and a
  // fresh page is cheaper than reasoning about which handles survived.
  await page.reload({ waitUntil: "networkidle" });
  await dismissCookieBanner(page);
  console.log(`removed: ${label}`);
}
await browser.close();
