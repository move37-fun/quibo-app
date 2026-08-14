/**
 * The customer flow stays on the size and button scales.
 *
 * Before PR 1 every customer-facing control was patched with `className="h-11"` and
 * every primary action with a copy-pasted `rounded-full … font-bold` string. Both grew
 * the box while padding, font size and icon size stayed at their dense `base-nova`
 * defaults — the stretched look this project set out to fix — and both were invisible
 * to every other check, because a className is just a string. Nothing in typecheck,
 * lint or build has an opinion about it.
 *
 * NOT repo-wide, and the exclusions are the point:
 *
 *  - `components/ui/` is where the `lg` size is DEFINED (`input.tsx`, `select.tsx`,
 *    `date-picker.tsx` all contain `h-11`). Banning the string there would ban the fix.
 *  - `components/pseo/CalculatorPlaceholder.tsx`, `app/page.tsx` (marketing) and
 *    `components/billing/CardMandateForm.tsx` still carry the old CTA string. Marketing
 *    and pSEO are explicitly out of scope in the design spec §2; billing is built but
 *    unmounted and was never in the in-scope list. A repo-wide assertion would have
 *    failed on day one, and widening it silently would mean restyling surfaces the
 *    design deliberately excluded.
 *
 * So this guards the surfaces the project actually covers. If one of those excluded
 * areas is brought onto the scale later, add it to SCOPE — do not relax the rules.
 *
 * One known blind spot, stated rather than implied: this reads `className="…"` string
 * literals only. `MoneyField`'s deliberate `h-12 text-lg` hero override goes through
 * `cn()` and is invisible here, which is correct — it is a commented, single-call-site
 * exception — but a patch written the same way would also slip past.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** The customer flow, per the design spec's in-scope list. */
const SCOPE = [
  "components/Calculator.tsx",
  "components/calculator",
  "components/file-help",
  "components/forms",
  "components/contact",
  "components/cis-documents",
  "components/bank-statements",
  "components/declaration",
  "app/contact",
  "app/upload",
  "app/connect",
];

function walk(path: string): string[] {
  if (statSync(path).isFile()) {
    return path.endsWith(".tsx") && !path.endsWith(".test.tsx") ? [path] : [];
  }
  return readdirSync(path).flatMap((entry) => walk(join(path, entry)));
}

const ROOT = process.cwd();
const FILES = SCOPE.flatMap((p) => walk(join(ROOT, p)));

/** Every `className="…"` literal in a file, with its 1-indexed line number. */
function classNames(source: string): { line: number; value: string }[] {
  return source.split("\n").flatMap((text, i) => {
    const match = text.match(/className="([^"]*)"/);
    return match ? [{ line: i + 1, value: match[1] }] : [];
  });
}

function scan(predicate: (classes: string[]) => string | null): string[] {
  const offenders: string[] = [];
  for (const file of FILES) {
    for (const { line, value } of classNames(readFileSync(file, "utf8"))) {
      const hit = predicate(value.split(/\s+/).filter(Boolean));
      if (hit) {
        offenders.push(`${file.slice(ROOT.length + 1)}:${line} → ${hit}`);
      }
    }
  }
  return offenders;
}

describe("the customer flow stays on the size scale", () => {
  it("scans a meaningful set of files", () => {
    // Without this the assertions below pass vacuously if SCOPE stops resolving —
    // a walk over nothing satisfies every "no offenders" check.
    expect(FILES.length).toBeGreaterThan(15);
  });

  it("patches no control height by hand", () => {
    const offenders = scan((classes) => {
      // `h-11 w-11` / `h-14 w-14` are the decorative tb-mark brand chips — fixed-size
      // circles, not controls. Only an UNPAIRED height is a patched control.
      const height = classes.find((c) => /^h-(9|10|11|12|14)$/.test(c));
      if (!height) return null;
      return classes.includes(height.replace(/^h-/, "w-")) ? null : height;
    });
    expect(offenders).toEqual([]);
  });

  it("hand-rolls no CTA pill", () => {
    const offenders = scan((classes) =>
      classes.includes("rounded-full") &&
      classes.some((c) => /^py-\d/.test(c)) &&
      classes.includes("font-bold")
        ? "rounded-full + py-* + font-bold"
        : null,
    );
    expect(offenders).toEqual([]);
  });
});
