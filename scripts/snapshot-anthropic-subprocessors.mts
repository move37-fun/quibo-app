/**
 * ============================================================================
 *  ANTHROPIC SUB-PROCESSOR WATCH — the impure half (browser + filesystem)
 * ============================================================================
 *
 *  Renders Anthropic's published sub-processor list and either WRITES the committed
 *  baseline (`--write`) or DIFFS the live list against it (default). The comparison
 *  logic itself is pure and unit-tested in lib/trust-center/subprocessor-snapshot.ts;
 *  everything here is the part that touches the outside world.
 *
 *    npm run check:subprocessors            # diff against the baseline
 *    npm run check:subprocessors -- --write # (re)capture the baseline
 *
 *  Exit codes are meaningful, because the scheduled workflow branches on them:
 *    0  no change
 *    1  the list changed — a 15-day objection window (DPA §C.1/§C.3) may have opened
 *    2  the check could not be completed, so NOTHING is known about the list
 *
 *  ⚠️ WHY A REAL BROWSER, AND WHY THE OLD "DO IT BY HAND" INSTRUCTION IS WRONG.
 *  The list moved to Anthropic's Vanta-hosted Trust Center, which is JavaScript
 *  rendered — `curl` returns a ~6KB empty shell, which is what led the earlier note
 *  to conclude a snapshot could only be taken by hand. Raw HTTP genuinely cannot do
 *  it: the underlying GraphQL endpoint sits behind Cloudflare bot protection (error
 *  1010) and requires a signed request. A real browser is a different thing from a
 *  scripted fetch, and Playwright is already a devDependency here for the E2E smoke
 *  tests, so this needs no new dependency.
 *
 *  ⚠️ THE LIST IS PAGINATED — TEN PER PAGE — AND THIS IS THE TRAP THAT MATTERS.
 *  On 26 Aug 2026 Anthropic published TWENTY sub-processors across two pages. A
 *  scraper that reads the rendered table once captures ten of them and looks
 *  entirely successful. Committed as a baseline, that silently misses half the
 *  list, and every entry on page two would later surface as a spurious "ADDED".
 *  So the traversal below clicks through to the end and REFUSES rather than
 *  returning a short list: if pagination stops advancing, or a page repeats rows
 *  it has already seen, that is a failure (exit 2), never a result.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import {
  diffSnapshots,
  formatDiff,
  hasChanges,
  MIN_PLAUSIBLE_ENTRIES,
  normalizeEntries,
  objectionDeadline,
  SUBPROCESSOR_LIST_URL,
  type SubprocessorEntry,
  type SubprocessorSnapshot,
} from "@/lib/trust-center/subprocessor-snapshot";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const BASELINE_PATH = path.join(
  REPO_ROOT,
  "docs/evidence/anthropic-subprocessors.json",
);

/** Hard stop on the pagination loop, so a control that never disables cannot spin forever. */
const MAX_PAGES = 25;

/**
 * Rows the Trust Center renders that are not sub-processors: the tooltip and link
 * furniture Vanta puts inside each cell. Filtered by exact text, so a genuine
 * sub-processor whose name merely contains one of these words is unaffected.
 */
const NON_ENTRY_LINES = new Set([
  "•",
  "More Information",
  "Opens in new tab",
  "Read more",
]);

/** Pull the visible rows off whichever page is currently rendered. */
async function readVisibleRows(page: import("@playwright/test").Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("tr")]
      .map((row) => (row as HTMLElement).innerText ?? "")
      .filter((text) => text.trim().length > 0),
  );
}

/**
 * Turn one row's rendered text into an entry.
 *
 * Deliberately parses TEXT rather than CSS selectors: Vanta's markup is
 * styled-components, so every class is a build-specific hash (`sc-gJCZQp kSUhLO`)
 * that changes on their deploys and would break this silently. The visible shape of
 * a row is far more stable than the class that draws it.
 */
function parseRow(text: string): SubprocessorEntry | null {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !NON_ENTRY_LINES.has(line));

  if (lines.length === 0) return null;

  const [name, ...rest] = lines;
  const productsLine = rest.find((line) => line.startsWith("Products:"));
  const details = rest.filter((line) => !line.startsWith("Products:"));

  return {
    name,
    purpose: details[0] ?? "",
    location: details[1] ?? "",
    products: productsLine ? productsLine.replace(/^Products:\s*/, "") : "",
  };
}

/** Render the list, clicking through every page, and return a normalised snapshot. */
async function capture(): Promise<SubprocessorSnapshot> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(SUBPROCESSOR_LIST_URL, {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    // The table hydrates after `networkidle`; without this the first page reads empty.
    await page.waitForSelector("tr", { timeout: 30_000 });

    const pageVersion = await page.evaluate(() =>
      document.documentElement.getAttribute("data-version"),
    );

    const collected: SubprocessorEntry[] = [];
    const seen = new Set<string>();

    for (let pageNumber = 1; pageNumber <= MAX_PAGES; pageNumber++) {
      const rows = await readVisibleRows(page);
      const entries = rows
        .map(parseRow)
        .filter((entry): entry is SubprocessorEntry => entry !== null);

      for (const entry of entries) {
        const key = entry.name.toLowerCase();
        // A repeat means the "Next" click did not actually advance the table. Silently
        // accepting it would under-collect the tail of the list, which is the one
        // failure this whole traversal exists to prevent.
        if (seen.has(key)) {
          throw new Error(
            `Pagination did not advance: "${entry.name}" appeared twice (page ${pageNumber}). ` +
              "Refusing to write a possibly partial list.",
          );
        }
        seen.add(key);
        collected.push(entry);
      }

      const next = page.locator("button:has-text('Next')").first();
      const exhausted = await next.isDisabled().catch(() => true);
      if (exhausted) {
        return {
          source: SUBPROCESSOR_LIST_URL,
          capturedAt: new Date().toISOString(),
          pageVersion,
          entries: normalizeEntries(collected),
        };
      }

      await next.click();
      // Vanta re-renders the table in place, so there is no navigation to await.
      await page.waitForTimeout(2_000);
    }

    throw new Error(
      `Pagination never reached the end after ${MAX_PAGES} pages — refusing to write a partial list.`,
    );
  } finally {
    await browser.close();
  }
}

async function readBaseline(): Promise<SubprocessorSnapshot> {
  const raw = await readFile(BASELINE_PATH, "utf8");
  return JSON.parse(raw) as SubprocessorSnapshot;
}

async function writeBaseline(snapshot: SubprocessorSnapshot): Promise<void> {
  await mkdir(path.dirname(BASELINE_PATH), { recursive: true });
  await writeFile(
    BASELINE_PATH,
    `${JSON.stringify(snapshot, null, 2)}\n`,
    "utf8",
  );
}

async function main(): Promise<number> {
  const write = process.argv.includes("--write");

  // Always say which URL was actually read. The sibling probe script prints its host
  // for the same reason: a compliance check whose output does not name what it looked
  // at can be reported as evidence for a page nobody verified.
  console.log(`Reading ${SUBPROCESSOR_LIST_URL}`);

  const snapshot = await capture();
  console.log(
    `Captured ${snapshot.entries.length} sub-processors at ${snapshot.capturedAt}`,
  );

  if (snapshot.entries.length < MIN_PLAUSIBLE_ENTRIES) {
    console.error(
      `REFUSED: only ${snapshot.entries.length} entries (floor is ${MIN_PLAUSIBLE_ENTRIES}). ` +
        "Treating this as a failed render rather than as a list that shrank.",
    );
    return 2;
  }

  if (write) {
    await writeBaseline(snapshot);
    console.log(
      `Baseline written to ${path.relative(REPO_ROOT, BASELINE_PATH)}`,
    );
    for (const entry of snapshot.entries) {
      console.log(`  ${entry.name} — ${entry.purpose} — ${entry.location}`);
    }
    return 0;
  }

  let baseline: SubprocessorSnapshot;
  try {
    baseline = await readBaseline();
  } catch (error) {
    console.error(
      `REFUSED: no readable baseline at ${path.relative(REPO_ROOT, BASELINE_PATH)} ` +
        `(${error instanceof Error ? error.message : String(error)}). ` +
        "Capture one with --write before this check means anything.",
    );
    return 2;
  }

  const diff = diffSnapshots(baseline, snapshot);
  console.log(`Baseline captured ${baseline.capturedAt}`);
  console.log(formatDiff(diff));

  if (!hasChanges(diff)) return 0;

  // The DPA counts the window from PUBLICATION, which may predate our noticing. Today's
  // date can therefore only ever overstate how long is left — say so rather than print a
  // deadline that reads as authoritative.
  const deadline = objectionDeadline(new Date());
  console.error(
    `\nThe published list has changed. A 15-day written objection window (DPA §C.1/§C.3) ` +
      `may already be running.\nCounted from today that expires ${deadline.toISOString().slice(0, 10)} ` +
      `— but the clock starts when Anthropic PUBLISHED the change, so check the dated entries at ` +
      `https://trust.anthropic.com/updates and count from there.\n` +
      `If the change is accepted, re-run with --write and commit the new baseline.`,
  );
  return 1;
}

main()
  .then((code) => {
    process.exit(code);
  })
  .catch((error: unknown) => {
    console.error(
      `REFUSED: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(2);
  });
