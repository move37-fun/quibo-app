import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "../config/expense-categories";

/**
 * Repo-hygiene guard binding the categorize library's WIRING to the taxonomy's
 * sign-off — not domain logic, which is why it lives in test/ alongside
 * subprocessors-gate.test.ts rather than in lib/expense-categorize/.
 *
 * The library IS wired now (the transport, the admin categorise route and both
 * customer dashboard pages import it), and this gate is satisfied by that being
 * ALLOWED: a signed-off taxonomy may be wired. What it still forbids — and that is
 * the whole point, since sign-off can be withdrawn as well as given — is the
 * library reaching the app while `EXPENSE_TAXONOMY_SIGNED_OFF` is false.
 *
 * WHY THIS EXISTS: `EXPENSE_TAXONOMY_SIGNED_OFF` is the gate that says no figure
 * derived from the taxonomy may reach a customer surface or a return — but
 * unlike `RATES_SIGNED_OFF`, which `avgExpensePctFor` enforces inside the
 * accessor itself (config/trade-rates.ts), NOTHING IN THE LIBRARY READS THIS
 * FLAG. It cannot: `categorizeGroups` and `expenseCategoryById` are exercised by
 * the library's own tests pre-sign-off, so a runtime throw would break the very
 * tests that validate the thing. The flag's protection therefore has to be
 * mechanical from the OUTSIDE, and this file is that mechanism.
 *
 * The failure it prevents is silent and green, which is what makes it a
 * mechanism rather than a rule. A future PR wires a transport and a UI to
 * `categorizeGroups`; the subprocessors tripwire next door fires only on the
 * Anthropic-naming aspect, so the author flips that entry to `active` and the
 * whole suite passes — with the taxonomy UNSIGNED and `NEVER_ALLOWABLE` EMPTY.
 * At that point an AI-proposed category with no never-allowable backstop is
 * feeding a real UK tax return, and no test, no type, and nothing on screen
 * looks wrong. The diff that causes it reads as ordinary feature work.
 *
 * The fix when this fails is NOT to delete the assertion or add an exemption:
 * fill `NEVER_ALLOWABLE` and flip `EXPENSE_TAXONOMY_SIGNED_OFF` (in that order —
 * config/expense-categories.test.ts refuses the reverse), which makes this gate
 * stand down on its own. A signed-off taxonomy is allowed to be wired.
 *
 * `npm test` runs in ci.yml, in deploy.yml's verify job, and in /pre-pr — so
 * asserting here catches it at the earliest cheap point.
 */
const repoRoot = fileURLToPath(new URL("../", import.meta.url));

/**
 * The library's own directory. Files inside it import each other freely — the
 * gate is about the library escaping into the app, not about its internals.
 */
const libraryDir = `${join(repoRoot, "lib", "expense-categorize")}${sep}`;

/**
 * Every real source root, i.e. everywhere a wiring could plausibly be written.
 *
 * Deliberately WIDER than subprocessors-gate.test.ts's `["app", "lib"]`, whose
 * documented blind spot is exactly this list's tail: a categorise call could
 * just as easily land in a client component (`components/`), a config accessor
 * (`config/`), a hook, an email template, or an ops script. Root-level `.ts`
 * files (middleware.ts, the *.config.ts family) are swept too.
 *
 * `.claude/worktrees/` cannot poison this: the roots are named explicitly and
 * the repo-root read is NON-recursive, so a sibling checkout of this repo is
 * never descended into (and neither is node_modules). `e2e/` is out for the same
 * reason `*.test.ts` is — a Playwright spec is a test, not a wiring.
 */
const SCAN_ROOTS = [
  "app",
  "components",
  "config",
  "emails",
  "hooks",
  "lib",
  "scripts",
];

function sourceFiles(): string[] {
  const nested = SCAN_ROOTS.flatMap((root) => {
    const dir = join(repoRoot, root);
    return readdirSync(dir, { recursive: true, encoding: "utf8" }).map((name) =>
      join(dir, name),
    );
  });
  const topLevel = readdirSync(repoRoot, { encoding: "utf8" }).map((name) =>
    join(repoRoot, name),
  );

  return [...nested, ...topLevel].filter(
    (path) =>
      // The extension test also drops the directory entries readdirSync's
      // recursive mode returns alongside files.
      /\.tsx?$/.test(path) &&
      !path.includes(".test.") &&
      !path.startsWith(libraryDir),
  );
}

/**
 * Does this source text import the categorize library?
 *
 * Matches the module specifier of a static import, an `export … from`, a dynamic
 * `import(…)`, or a `require(…)` whose path names the library's directory.
 *
 * Keyed on the DIRECTORY NAME rather than a `@/`-prefixed literal on purpose.
 * The repo convention is `@/` across directories, but the single most likely
 * shape of a first accidental wiring is a relative import from a neighbour
 * inside `lib/` (`./expense-categorize/categorize`), which a `@/`-only pattern
 * would sail straight past. Requiring the import keyword and the quotes keeps a
 * passing mention in a doc comment from tripping it.
 *
 * Note the near-miss this must NOT match: `@/config/expense-categories` (the
 * taxonomy) is a different word from `expense-categorize` (the library), and
 * every file in the library imports the former.
 */
const IMPORTS_LIBRARY =
  /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["'][^"']*expense-categorize(?:\/[^"']*)?["']/;

/** Repo-relative paths of non-test files outside the library that import it. */
function importersOutsideTheLibrary(): string[] {
  return sourceFiles()
    .filter((file) => IMPORTS_LIBRARY.test(readFileSync(file, "utf8")))
    .map((file) => file.slice(repoRoot.length));
}

describe("the expense-categorize wiring gate", () => {
  it("scans a non-trivial number of source files", () => {
    // Meta-guard, same discipline as the non-empty checks in
    // subprocessors-gate.test.ts and CATEGORIZE_LEAK_MARKERS. If a root is
    // renamed, or the /\.tsx?$/ filter over-matches, sourceFiles() could
    // silently go empty — then .filter() below returns [] no matter what is in
    // the tree, and the tripwire passes vacuously forever while protecting
    // nothing. An incorrect glob is exactly the failure that would never be
    // noticed, because its symptom is a green test.
    expect(sourceFiles().length).toBeGreaterThan(100);
  });

  it("recognises an import of the library when it sees one", () => {
    // Second meta-guard, and the more important of the two: a non-zero file
    // count proves the scan reads files, not that the pattern can match. A typo
    // in IMPORTS_LIBRARY would leave a tripwire that never fires — again with a
    // green test as its only symptom.
    for (const wiring of [
      'import { categorizeGroups } from "@/lib/expense-categorize/categorize";',
      'import type { Proposal } from "../../lib/expense-categorize/types";',
      'export { groupCandidates } from "./expense-categorize/merchant";',
      'const mod = await import("@/lib/expense-categorize/categorize");',
      'const mod = require("@/lib/expense-categorize");',
    ]) {
      expect(IMPORTS_LIBRARY.test(wiring)).toBe(true);
    }

    // And must not fire on the taxonomy config, which the library itself and any
    // future UI legitimately import — a different word from the library's name.
    expect(
      IMPORTS_LIBRARY.test(
        'import { EXPENSE_CATEGORIES } from "@/config/expense-categories";',
      ),
    ).toBe(false);
    // Nor on prose that merely names the directory.
    expect(
      IMPORTS_LIBRARY.test(" * See lib/expense-categorize/categorize.ts."),
    ).toBe(false);
  });

  it("allows the library to be wired ONLY while the taxonomy is signed off", () => {
    // ONE UNCONDITIONAL assertion, not `if (!SIGNED_OFF) { expect(...) }` — the
    // same reasoning config/expense-categories.test.ts spells out for its own
    // gate: a conditional body asserts nothing on the branch it is not taking,
    // so the guard would have to start working correctly on the very commit that
    // first needs it. Computing the offender list to `[]` when the flag is true
    // keeps the assertion live in both directions while letting a signed-off
    // taxonomy be wired, and failure names the offending files.
    const offenders = EXPENSE_TAXONOMY_SIGNED_OFF
      ? []
      : importersOutsideTheLibrary();

    expect(offenders).toEqual([]);
  });
});
