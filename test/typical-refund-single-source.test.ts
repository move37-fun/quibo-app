/**
 * The typical-refund claim has exactly ONE definition in the codebase.
 *
 * It is a published statement about money, made to people deciding whether to
 * trust us with a tax return, and it lived as inline markup in app/page.tsx while
 * the pSEO trade and town pages — the pages the ads actually point at — showed no
 * figure at all. Extracting it into `TypicalRefundPill` fixed that, but the
 * failure mode extraction invites is the obvious one: someone needs the figure on
 * a third surface, copies the markup, and six months later the homepage and the
 * landing pages quote different numbers with nothing failing.
 *
 * A source scan rather than a render test on purpose — the point is that a SECOND
 * COPY cannot exist, which no amount of rendering the first one proves. Same shape
 * as test/no-radix.test.ts and test/jsx-entity-whitespace.test.ts.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { TYPICAL_REFUND_RANGE } from "@/components/site/TypicalRefundPill";

/** The one file allowed to contain it, relative to the repo root. */
const SOURCE_OF_TRUTH = "components/site/TypicalRefundPill.tsx";

/** Where the claim could plausibly be re-introduced. */
const ROOTS = ["app", "components", "config", "lib"];

const SKIP_DIRS = new Set(["node_modules", ".next", ".claude", "dist"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

describe("the typical-refund figure", () => {
  it("appears in exactly one source file", () => {
    const root = process.cwd();
    const offenders = ROOTS.flatMap((dirName) => walk(join(root, dirName)))
      .filter((file) =>
        readFileSync(file, "utf8").includes(TYPICAL_REFUND_RANGE),
      )
      .map((file) => file.slice(root.length + 1))
      // This test file imports the constant rather than spelling it out, so it
      // never matches — but a future edit that inlines it here would, and that
      // would be the guard quietly excusing itself.
      .filter((file) => !file.endsWith("typical-refund-single-source.test.ts"));

    expect(offenders).toEqual([SOURCE_OF_TRUTH]);
  });

  it("is a range, not a single number", () => {
    // The claim is deliberately a band. A single "typical refund" figure reads as
    // a promise of that amount, which is not something the engine — or anyone —
    // can stand behind for an individual subbie.
    expect(TYPICAL_REFUND_RANGE).toMatch(/^£[\d,]+–£[\d,]+$/);
  });
});
