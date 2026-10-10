/**
 * Stage 1: drive the hero's tokenised journey through the document stage.
 *
 * Idempotent per section: a section that already holds documents is skipped, so a rerun
 * after a failure does not re-upload and re-parse what is already there (which would cost
 * real Claude spend for no gain).
 */
import { chromium } from "@playwright/test";
import { loadEnv } from "./env.mjs";
import {
  dismissCookieBanner,
  FIXTURES,
  pdfsIn,
  type SectionName,
  uploadSection,
  waitForParsing,
} from "./journey.mjs";

const env = loadEnv();
const token = process.argv[2];
if (!token) throw new Error("usage: seed-journey.mts <token>");

const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 1200 },
});
const page = await ctx.newPage();
const url = `${env.baseUrl}/upload/${token}/documents`;

await page.goto(url, { waitUntil: "networkidle" });
await dismissCookieBanner(page);

const plan: Array<[SectionName, string]> = [
  ["bank", FIXTURES.bank],
  ["cis", FIXTURES.cis],
  ["card", FIXTURES.card],
];

for (const [section, dir] of plan) {
  console.log(`\n== ${section} ==`);
  await waitForParsing(page);
  await page.reload({ waitUntil: "networkidle" });

  // A section that already reports a non-zero count has been done on a previous run.
  const body = await page.locator("body").innerText();
  const label =
    section === "bank"
      ? "Bank statements"
      : section === "cis"
        ? "CIS statements"
        : "Credit card statements";
  const count = body.match(new RegExp(`${label} \\((\\d+)\\)`));
  if (count && Number(count[1]) > 0) {
    console.log(`  already holds ${count[1]} documents, skipping`);
    continue;
  }

  const files = pdfsIn(dir);
  console.log(`  uploading ${files.length} files from ${dir.split("/").pop()}`);
  await uploadSection(page, section, files);
  await page.waitForTimeout(3000);
  await waitForParsing(page);
  console.log(`  ${section} done`);
}

await waitForParsing(page);
await page.reload({ waitUntil: "networkidle" });
console.log("\nfinal state:");
console.log(
  (await page.locator("body").innerText())
    .split("\n")
    .filter((l) => /statements? (read|\()|coverage|Continue/i.test(l))
    .slice(0, 10)
    .join("\n"),
);
await page.screenshot({ path: "/tmp/quibo-journey-docs.png", fullPage: true });
await browser.close();
