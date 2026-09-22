/**
 * Every checkbox in the product is components/ui/checkbox.tsx, and this keeps it that
 * way.
 *
 * Gabriel asked for the whole app to standardise on the shadcn/ui Checkbox on 22 Sep
 * 2026. Three native inputs were left at that point: the CIS materials confirmation on
 * components/upload/CisTaxReview.tsx, and the "Select all" plus per-row selectors on
 * components/dashboard/TransactionLedger.tsx.
 *
 * WHY A SOURCE SCAN AND NOT A RENDERING TEST. The failure this guards is a NEW surface
 * reaching for `<input type="checkbox">` — three keystrokes, no import, and it renders
 * something that looks broadly right. No rendering test can catch that, because the
 * offending surface is one nobody has written yet. What the user gets instead is a
 * control that ignores the brand tokens entirely: no `--primary` fill, no `--ring`
 * focus indicator (which this repo deliberately darkens to clear WCAG 2.2 SC 1.4.11 —
 * see .claude/rules/design-system.md), and a native tick that does not match the
 * lucide `CheckIcon` every other checkbox in the app draws.
 *
 * ⚠️ THERE IS NO EXEMPT OWNER, unlike test/no-stock-file-input.test.ts. Base UI's
 * Checkbox renders its own hidden input from inside node_modules, so components/ui/
 * checkbox.tsx contains no `type="checkbox"` of its own and the expected count across
 * the whole tree is genuinely zero. That is why the vacuity guard below exercises the
 * matcher against a sample rather than against a file: there is no source file that is
 * supposed to match, so "the pattern found its owner" is not a check available here.
 *
 * ⚠️ A `<label>` WRAPPING the Checkbox is not a substitute for pairing by id. Base UI
 * renders a `<button role="checkbox">`, and a wrapping label forwards no click to a
 * button, so the label text silently stops toggling the control. Use `id` + `htmlFor`,
 * as components/upload/AddMoreStatements.tsx does.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOTS = ["components", "app"];

const NATIVE_CHECKBOX = /type=["']checkbox["']/;

function sourceFiles(dir: string): string[] {
  let found: string[] = [];
  for (const entry of readdirSync(dir)) {
    // Skip dot-directories: .claude/worktrees holds throwaway checkouts of this whole
    // tree, and walking them would scan every file twice (see vitest.config.ts).
    if (entry.startsWith(".") || entry === "node_modules") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      found = found.concat(sourceFiles(path));
      continue;
    }
    // Tests legitimately query for `input[type="checkbox"]` when asserting against
    // markup a third-party component renders; they are not creating a control.
    if (entry.endsWith(".test.tsx") || entry.endsWith(".test.ts")) continue;
    if (entry.endsWith(".tsx")) found.push(path);
  }
  return found;
}

describe("no native checkbox outside the design system", () => {
  it("matches a native checkbox when it sees one, so the scan is not vacuous", () => {
    // Stands in for the file-based owner check the sibling guards use. Without it, a
    // typo in the pattern would make the assertion below pass while proving nothing.
    expect(NATIVE_CHECKBOX.test('<input type="checkbox" checked={x} />')).toBe(
      true,
    );
    expect(NATIVE_CHECKBOX.test("<input type='checkbox' />")).toBe(true);
    expect(NATIVE_CHECKBOX.test("<Checkbox checked={x} />")).toBe(false);
  });

  it("finds the shadcn Checkbox in the tree, so there is something to standardise on", () => {
    // A deleted or renamed components/ui/checkbox.tsx would leave the scan below
    // passing over a codebase with no checkbox component at all.
    expect(
      readFileSync(join("components", "ui", "checkbox.tsx"), "utf8"),
    ).toContain("CheckboxPrimitive.Root");
  });

  it("leaves every component and route free of one", () => {
    const offenders = ROOTS.flatMap(sourceFiles).filter((file) =>
      NATIVE_CHECKBOX.test(readFileSync(file, "utf8")),
    );

    expect(offenders).toEqual([]);
  });
});
