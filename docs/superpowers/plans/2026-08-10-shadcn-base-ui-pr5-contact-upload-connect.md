# PR 5 — `/contact`, `/upload/[token]`, `/connect/*`, and the guard test

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps
> use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the customer flow — the three standalone pages outside the calculator —
and add the guard test that stops the size patches and hand-rolled CTA strings coming
back.

**Architecture:** No extraction here; these components are already the right size. It is
the last of the mechanical work (`h-11` → `size="lg"`, four CTA strings → `size="cta"`)
plus the two shared compositions PRs 2–4 established (the horizontal consent row, and
`FieldError` + `Spinner` for error and pending states), and then one new test.

**Tech Stack:** Next.js 16 (App Router, React 19), TypeScript strict, Tailwind v4,
shadcn/ui `base-nova` on Base UI, react-hook-form 7.80 + zod, Vitest, Biome.

---

## Global Constraints

- **Presentational only.** No validation rule, encryption step or API contract changes.
  **The bodies POSTed to `/api/contact` and `/api/cis-documents/submit` must come out of
  this PR byte-identical.**
- **The CIS upload page's single-use token flow is untouched.** `CisUploadForm` submits
  UTR/NI that the route encrypts with `pgp_sym_encrypt` and atomically claims the token;
  nothing here may reorder or re-enter that.
- **Consent stays deliberate** on the CIS form: nothing pre-ticked, submit disabled
  until it is ticked.
- **`DeclarationGate` is mounted inside `CisUploadForm`** (PR 2 already restyled it).
  Do not restyle it again from here.
- **British English** in prose, comments, commit messages and our own identifiers
  (CLAUDE.md #232). External names keep their source spelling.
- Semantic tokens and `cn()`; Base UI polymorphism via `render`, not `asChild`.
- Per-PR verification: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`.
- **A fresh worktree needs `npm ci` before `next build`.** **Do not run `cf-typegen`.**

## What the guard test can and cannot cover

The spec calls this "the repo-wide `h-11` guard test". **It cannot be repo-wide**, and
the reason matters enough to fix the name:

- **`components/ui/` legitimately contains `h-11`.** That is where the `lg` size is
  *defined* — `input.tsx`, `select.tsx`, `date-picker.tsx`. Banning the string there
  would ban the fix.
- **Three files outside this project's scope still carry the old CTA pill string**:
  `components/pseo/CalculatorPlaceholder.tsx`, `app/page.tsx` (both explicitly out of
  scope per spec §2 — marketing and pSEO) and `components/billing/CardMandateForm.tsx`
  (built but never mounted, and not in the spec's in-scope list). A repo-wide assertion
  would fail on day one, and "fix them too" means quietly expanding into surfaces the
  design deliberately excluded.

So the guard is **scoped to the customer flow**, with the exclusions named in the test
file itself rather than left as a silent omission. A reader who greps for
`rounded-full px-6` and finds hits must be able to see immediately why the test is still
green.

## File Structure

| File | Responsibility |
| --- | --- |
| **Modify** `components/contact/ContactForm.tsx` | 4 control patches, 1 CTA, error + pending states. |
| **Modify** `components/cis-documents/CisUploadForm.tsx` | 9 control patches, 2 CTAs, consent row, error + pending states. |
| **Modify** `app/connect/[token]/page.tsx` | 1 CTA string. |
| **Create** `test/customer-flow-size-scale.test.ts` | The guard. |

`app/upload/[token]/page.tsx` and `app/connect/result/page.tsx` carry only the decorative
`tb-mark` chip (`h-11 w-11` — a fixed-size circle, not a control) and need no change.

---

### Task 1: `ContactForm`

**Files:** `components/contact/ContactForm.tsx`

- [ ] **Step 1: The four control patches**

| Line | Today | Becomes |
| --- | --- | --- |
| ~148, ~168, ~193 | `<Input … className="h-11" />` | `size="lg"` |
| ~215 | `<SelectTrigger className="h-11 w-full">` | `size="lg" className="w-full"` |
| ~245 | `<Textarea className="min-h-28" />` | `size="lg" className="min-h-28"` — the `lg` textarea adjusts horizontal padding only (spec §3.2), so the call site keeps owning the height |

- [ ] **Step 2: The CTA, the error and the pending state**

`className="mt-5 h-auto w-full rounded-full px-6 py-3.5 text-base font-bold"` →
`size="cta" className="mt-5"`. Server error → `FieldError`. Submitting label gets a
`Spinner`, matching every other form in the flow.

- [ ] **Step 3: Verify and commit**

```bash
npx vitest run components/contact
npx biome check .
git add -A && git commit -m "feat(contact): put the contact form on the size and button scales"
```

---

### Task 2: `CisUploadForm`

The largest remaining cluster: nine control patches and two CTA strings.

**Files:** `components/cis-documents/CisUploadForm.tsx`

- [ ] **Step 1: The nine control patches**

Eight `<Input … className="h-11" />` → `size="lg"`. The file input at ~451 keeps its own
`cursor-pointer pt-2.5` but takes `size="lg"` for height:

```tsx
              <Input
                type="file"
                multiple
                accept={ACCEPT}
                size="lg"
                className="cursor-pointer pt-2.5"
                onChange={(e) => onFilesChange(e.target.files)}
              />
```

- [ ] **Step 2: The two CTA strings**

- ~255 (`className="mt-5 h-auto rounded-full px-6 py-3 text-base font-bold"`) — this one
  sits on the success panel. Check whether it is alone or in a row before choosing
  between `size="cta" className="mt-5"` and `size="cta" className="mt-5 w-auto"`; the
  `w-full` in `cta` will stretch it if it shares a flex row.
- ~501 → `size="cta" className="mt-5"`.

- [ ] **Step 3: The consent row, the file error and the server error**

Same three swaps as `StatementUploadForm` in PR 4 — `FormItem orientation="horizontal"`
+ `FieldContent` for the checkbox row (drop the `mt-0.5` magic number, which `Field`
supplies), and `FieldError` for both messages. Submit gets a `Spinner`.

- [ ] **Step 4: Verify and commit**

```bash
npx vitest run components/cis-documents
npx biome check .
git add -A && git commit -m "feat(cis-documents): put the upload form on the size and button scales"
```

---

### Task 3: `app/connect/[token]/page.tsx`

**Files:** `app/connect/[token]/page.tsx`

- [ ] **Step 1: One CTA string**

`className="mt-6 h-auto w-full rounded-full px-6 py-3.5 text-base font-bold"` →
`size="cta" className="mt-6"`.

This page is behind `BANK_FEED_ENABLED`, which defaults **false** and stays false until
the provider confirms the data-recipient model in writing — so the change is invisible
in every environment. Restyle it anyway: leaving one screen on the old strings is how
the pattern comes back.

- [ ] **Step 2: Verify and commit**

```bash
npx biome check . && npm run typecheck
git add -A && git commit -m "feat(connect): put the connect CTA on the button size scale"
```

---

### Task 4: The guard test

**Files:** Create `test/customer-flow-size-scale.test.ts`

**Interfaces:** none — a pure filesystem walk, in the style of `test/no-radix.test.ts`.

- [ ] **Step 1: Write it**

```ts
/**
 * The customer flow stays on the size and button scales.
 *
 * Before PR 1 every customer-facing control was patched with `className="h-11"` and
 * every primary action with a copy-pasted `rounded-full … font-bold` string. Both grew
 * the box while padding, font size and icon size stayed at their dense defaults — the
 * stretched look this project set out to fix — and both were invisible to every other
 * check, because a className is just a string.
 *
 * NOT repo-wide, and the exclusions are the point:
 *
 *  - `components/ui/` is where the `lg` size is DEFINED (input, select, date-picker).
 *    Banning `h-11` there would ban the fix.
 *  - `components/pseo/`, `app/page.tsx` (marketing) and `components/billing/` still
 *    carry the old CTA string. Marketing and pSEO are explicitly out of scope in the
 *    design spec §2; billing is built but unmounted and was never in scope. A
 *    repo-wide assertion would have failed on day one, and widening it silently would
 *    mean restyling surfaces the design deliberately excluded.
 *
 * So this guards the surfaces the project actually covers. If one of those excluded
 * areas is brought onto the scale later, add it to SCOPE — do not relax the rules.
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
  if (statSync(path).isFile()) return path.endsWith(".tsx") ? [path] : [];
  return readdirSync(path).flatMap((entry) => walk(join(path, entry)));
}

const FILES = SCOPE.flatMap((p) => walk(join(process.cwd(), p)));

/** Every `className="…"` literal in a file, with its 1-indexed line number. */
function classNames(source: string): { line: number; value: string }[] {
  return source.split("\n").flatMap((text, i) => {
    const match = text.match(/className="([^"]*)"/);
    return match ? [{ line: i + 1, value: match[1] }] : [];
  });
}

describe("the customer flow stays on the size scale", () => {
  it("scans a meaningful set of files", () => {
    // Without this the assertions below pass vacuously if SCOPE ever stops resolving.
    expect(FILES.length).toBeGreaterThan(15);
  });

  it("patches no control height by hand", () => {
    const offenders: string[] = [];
    for (const file of FILES) {
      for (const { line, value } of classNames(readFileSync(file, "utf8"))) {
        const classes = value.split(/\s+/);
        // `h-11 w-11` / `h-14 w-14` are the decorative tb-mark brand chips — fixed-size
        // circles, not controls. Only an unpaired height is a patched control.
        const height = classes.find((c) => /^h-(9|10|11|12|14)$/.test(c));
        if (!height) continue;
        const width = height.replace(/^h-/, "w-");
        if (classes.includes(width)) continue;
        offenders.push(`${file}:${line} → ${height}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("hand-rolls no CTA pill", () => {
    const offenders: string[] = [];
    for (const file of FILES) {
      for (const { line, value } of classNames(readFileSync(file, "utf8"))) {
        const classes = value.split(/\s+/);
        if (
          classes.includes("rounded-full") &&
          classes.some((c) => /^py-\d/.test(c)) &&
          classes.includes("font-bold")
        ) {
          offenders.push(`${file}:${line}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
```

- [ ] **Step 2: Prove it is not vacuous**

Temporarily add `className="h-11"` to a control in `components/contact/ContactForm.tsx`
and re-run:

```bash
npx vitest run test/customer-flow-size-scale.test.ts
```

Expected: FAIL, naming that file and line. **Then revert the temporary edit** and re-run
for green. A guard test that has never been seen to fail is a guard test nobody knows
works.

- [ ] **Step 3: Commit**

```bash
git add test/customer-flow-size-scale.test.ts
git commit -m "test: guard the customer flow's size and button scales"
```

---

### Task 5: Whole-branch verification and the PR

- [ ] **Step 1: Payload checks**

```bash
git diff origin/develop -- components/cis-documents/CisUploadForm.tsx | grep -E "^[-+].*(values\.|FormData|append|fetch\()"
git diff origin/develop -- components/contact/ContactForm.tsx | grep -E "^[-+].*(values\.|fetch\()"
```

Read both: every changed line must be presentational. A touched `append` or `values.` in
the request body is out of scope for this PR.

- [ ] **Step 2: Full gate**

```bash
npm ci
npm test && npm run typecheck && npm run lint && npm run build
```

- [ ] **Step 3: Open the PR**

```
feat(ui): finish the customer flow and guard the size scale
```

The description should carry: the three files the guard deliberately does not cover and
why, that the `/connect` change is invisible because `BANK_FEED_ENABLED` is false, and
the confirmation that both request bodies are unchanged.

---

## Self-review notes

- **Spec coverage.** §9's PR 5 row is `app/contact`, `app/upload/[token]`,
  `app/connect/*` — Tasks 1–3, with `app/upload/[token]/page.tsx` and
  `app/connect/result/page.tsx` needing nothing (decorative chips only). The guard test
  is Task 4.
- **The spec calls it a "repo-wide `h-11` guard".** It is not repo-wide and cannot be —
  see the section above. That is a correction to the spec, made explicit in the test's
  own header so the next reader does not "fix" the scope and break the build.
- **The guard catches heights the project never used** (`h-9`, `h-10`, `h-12`) as well as
  `h-11`. The point is the pattern, not one string — patching `h-12` next time would be
  the same mistake.
- **`MoneyField`'s hero override is `h-12 text-lg` in a `cn()` call**, not a
  `className="…"` literal, so the guard does not see it. That is correct — it is a
  deliberate, commented, single-call-site exception — but it does mean the guard reads
  literals only, and a patch written through `cn()` would slip past. Worth stating rather
  than implying the check is total.
