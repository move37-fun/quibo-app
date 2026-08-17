/**
 * Guards a Turbopack/SWC JSX-whitespace fault that silently welds two words together
 * in customer-facing copy.
 *
 * When a JSX text node contains an HTML entity (`&rsquo;`, `&apos;`, …) AND spans more
 * than one source line, SWC drops that node's LEADING whitespace. So this
 *
 *     {trade.name} expense profile. Here&rsquo;s roughly how it works out.
 *
 * shipped to production as "a typical plumberexpense profile", and the VAT gate read
 * "At £90,000or more you're into VAT-registration territory". Ten nodes were affected.
 *
 * Three things make it worth a source scan rather than a rendering test:
 *   - It is a COMPILE-stage fault. Vitest transforms with esbuild, which keeps the
 *     space, so the bug is invisible to any test that renders the component — it only
 *     appears once Turbopack (dev, build) compiles the file.
 *   - Only the leading space is lost, and only with both an entity and a newline in the
 *     same node. Any one of the three conditions absent and the copy is fine, which is
 *     why the identical line two paragraphs down in the same file rendered correctly.
 *   - The fix is to write the character literally (’ or ') in the affected node, and the
 *     whole repo otherwise uses entities — so the natural "tidy-up" is to escape it
 *     again and re-break the copy. That is what this test is here to stop.
 *
 * Fixing it with an explicit {" "} does NOT hold: Biome collapses jsx whitespace back to
 * a plain space whenever the line fits, so the formatter silently reverts the fix.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOTS = ["components", "app"];
const ENTITY = /&(?:[a-zA-Z]+|#\d+);/;

function tsxFiles(dir: string): string[] {
  let found: string[] = [];
  for (const entry of readdirSync(dir)) {
    // Skip dot-directories: .claude/worktrees holds throwaway checkouts of this whole
    // tree, and walking them would scan every file twice (see vitest.config.ts).
    if (entry.startsWith(".") || entry === "node_modules") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      found = found.concat(tsxFiles(path));
    } else if (entry.endsWith(".tsx")) {
      found.push(path);
    }
  }
  return found;
}

/**
 * Text runs that follow a `}` and would lose their leading space when compiled.
 *
 * Approximate on purpose: it treats every `}` as a possible end-of-expression and reads
 * forward to the next `{` or `<`. Requiring an HTML entity in the run keeps that
 * approximation honest — entities effectively only occur in JSX text, so a `}` closing
 * an object literal or a block never matches.
 */
function weldedTextNodes(file: string): string[] {
  const source = readFileSync(file, "utf8");
  const offenders: string[] = [];
  let at = source.indexOf("}");
  while (at !== -1) {
    const from = at + 1;
    const ends = ["{", "<"]
      .map((ch) => source.indexOf(ch, from))
      .filter((found) => found !== -1);
    const run = source.slice(from, ends.length ? Math.min(...ends) : undefined);
    at = source.indexOf("}", from);
    // A space starts the node (so there IS a space to lose), it spans lines, and it
    // carries an entity — all three are needed to trigger the fault.
    if (run.startsWith(" ") && run.includes("\n") && ENTITY.test(run)) {
      offenders.push(
        `${file}: '${run.trim().replace(/\s+/g, " ").slice(0, 60)}'`,
      );
    }
  }
  return offenders;
}

describe("JSX entity whitespace", () => {
  it("has no multi-line text node whose leading space SWC would eat", () => {
    const offenders = ROOTS.flatMap(tsxFiles).flatMap(weldedTextNodes);
    expect(offenders).toEqual([]);
  });

  // Without this, emptying ROOTS would make the assertion above pass vacuously.
  it("actually scans a non-trivial number of files", () => {
    expect(ROOTS.flatMap(tsxFiles).length).toBeGreaterThan(100);
  });

  // Proves the scan still detects the shape it was written for — the fault is invisible
  // to a rendering test, so a silently-broken detector would be indistinguishable from
  // clean copy.
  it("detects the shape it guards against", () => {
    const offenders = weldedTextNodes(
      "test/fixtures/jsx-entity-whitespace-offender.tsx",
    );
    expect(offenders).toHaveLength(1);
    expect(offenders[0]).toContain("expense profile");
  });
});
