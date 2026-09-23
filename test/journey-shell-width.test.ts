import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { JOURNEY_PAGE_SHELL } from "@/components/journey/shell";

/**
 * Every stepped-journey step must agree on body width. They drifted to three different
 * values (xl, 2xl, 3xl) across separate PRs, which is exactly the failure a
 * source-level check catches and a render test does not: each page looks fine alone.
 *
 * ⚠️ REWRITTEN 22 SEP 2026, WHEN THE SHELL BECAME A SHARED CONSTANT. The old version
 * scanned each page for a `mx-auto … max-w-N` STRING LITERAL. That stops working the
 * moment a page imports `JOURNEY_PAGE_SHELL` instead of spelling the classes out, and
 * it would have failed CLOSED in the worst way: `shells.length > 0` fails on a page
 * that correctly adopted the constant, which reads as drift when it is the opposite.
 *
 * So the check is now in two halves:
 *   1. the shared constant really is max-w-3xl (and really is a body shell), and
 *   2. every step either uses that constant or carries a compliant literal.
 *
 * ⛔ HALF 2 STILL READS THE SOURCE rather than trusting the import. A page that quietly
 * stops importing the constant and hand-writes `max-w-2xl` is precisely the regression
 * this file exists for, and an import-graph check would not see it.
 *
 * Asserts the BODY shell only. Heroes are not covered: they are no longer a different
 * width either (standardisation put both on max-w-3xl), so the filter below tells them
 * apart STRUCTURALLY (`w-full` without `text-center`) rather than by value.
 */

/**
 * ⚠️ `/upload/[token]/bank` IS NOT HERE because it no longer has a body shell, not
 * because width stopped mattering: it is a pure forwarder to the one Documents page.
 *
 * ⚠️ `components/upload/CisStepBody.tsx` IS here, and is the reason this list was
 * wrong. The Documents step's shell lives in that component rather than in either of
 * the two routes that mount it, so it sat outside the old page list entirely, and was
 * on `max-w-xl` (roughly 40% narrower than every other step) until 22 Sep 2026 with
 * nothing to catch it. A list of ROUTES could never have covered it; the list is of
 * FILES THAT OWN A SHELL.
 */
const SHELL_OWNERS = [
  "app/upload/[token]/review/page.tsx",
  "app/upload/[token]/questions/page.tsx",
  "app/upload/[token]/return/page.tsx",
  "components/upload/CisStepBody.tsx",
];

describe("stepped journey body width", () => {
  it("pins the shared constant to max-w-3xl", () => {
    // The floor is set by the questions step's GroupLines five-column payment row.
    // Narrower and that row's description column wraps character by character.
    expect(JOURNEY_PAGE_SHELL).toContain("max-w-3xl");
    // A body shell, not a hero: centred and full width, never `text-center`.
    expect(JOURNEY_PAGE_SHELL).toContain("mx-auto");
    expect(JOURNEY_PAGE_SHELL).toContain("w-full");
    expect(JOURNEY_PAGE_SHELL).not.toContain("text-center");
  });

  it.each(SHELL_OWNERS)("%s agrees on the measure", (file) => {
    const src = readFileSync(join(process.cwd(), file), "utf8");

    // Adopting the shared constant satisfies this outright: half 1 above already
    // pinned its value, so there is nothing left for this file to get wrong.
    if (src.includes("JOURNEY_PAGE_SHELL")) return;

    // Otherwise the file spells its own shell out, and every one it declares must be
    // 3xl. A body shell is an `mx-auto` container that is NOT a hero.
    const shells = [...src.matchAll(/"([^"]*mx-auto[^"]*max-w-(\w+)[^"]*)"/g)]
      .filter((m) => m[1].includes("w-full") && !m[1].includes("text-center"))
      .map((m) => m[2]);

    // Not vacuous: a file in this list that neither imports the constant nor declares
    // a shell has lost its body container, which is itself the thing to know about.
    expect(shells.length).toBeGreaterThan(0);
    for (const width of shells) expect(width).toBe("3xl");
  });

  it("finds at least one owner still spelling its shell out", () => {
    // Guards the early return above from swallowing the whole suite. If every file
    // adopts the constant this becomes a reminder to delete the literal branch rather
    // than a silent pass over four skipped checks.
    const spelledOut = SHELL_OWNERS.filter(
      (file) =>
        !readFileSync(join(process.cwd(), file), "utf8").includes(
          "JOURNEY_PAGE_SHELL",
        ),
    );
    // The questions step is the expected one: its shell is a flex column with
    // different padding, sharing only the measure. See the constant's own comment.
    expect(spelledOut).toEqual(["app/upload/[token]/questions/page.tsx"]);
  });
});
