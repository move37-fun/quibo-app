# Persist the calculator's current step in the URL — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A subbie who refreshes the calculator page — or presses Back — resumes where they were with their figures intact, without any monetary value or lead id ever appearing in the URL.

**Architecture:** The URL carries only a coarse step token (`?step=result`); the figures live in `sessionStorage` under one versioned key. On mount a post-hydration effect rehydrates the figures, re-derives the estimate through the same pure engine call the live flow uses, then runs one pure `clampStep` function that decides which step the restored state can legitimately support — clamping a hand-edited or stale token down to a reachable step. Forward transitions `pushState`, so Back walks the flow.

**Tech Stack:** Next 16 App Router (client component), React 19, TypeScript strict, zod v4 (`^4.4.3`), Vitest (`environment: "node"` by default, jsdom via per-file docblock), `@testing-library/react` v16, Biome.

**Spec:** [docs/superpowers/specs/2026-08-03-calculator-step-in-url-design.md](../specs/2026-08-03-calculator-step-in-url-design.md) — read §2 (the clamp) and §3 (what is stored) before starting.

## Global Constraints

Every task's requirements implicitly include these.

- **No monetary value, and no lead id, ever reaches the URL.** `fbq` sends the full document URL in its PageView payload, and `app/cookie-policy/page.tsx:108` publicly promises Meta never receives income, CIS deductions or a refund estimate.
- **No PII in `sessionStorage`.** Permitted keys are exactly: `v`, `slug`, `figures` (`total`, `cis`, `materials`, `expenses`, `assetPurchases`, `assetDisposals`), `taxYear`, `showAdvanced`, `captured`, `leadId`. Never name, mobile, email, UTR, NI, address or bank details.
- **A restore fires zero analytics.** Not `calc_done`, `calc_vat_gate`, `file_help_opened`, `hmrc_box_guide_opened` or `prepared_return_opened`; neither does a `popstate`.
- **`clampStep` never returns `prepare_return`.** `components/file-help/PrepareReturnForm.tsx:389` hard-codes all four declaration confirmations to `true` on the strength of having been reached through `DeclarationGate`.
- Storage key is the string `"qb_calc_v1"`. Query parameter is the string `"step"`.
- Use `window.history.pushState` / `replaceState`, **never** `router.replace` — the latter triggers an RSC refetch on these dynamically rendered pages.
- Money is parsed only with `parseMoney` from `@/lib/format` (signature: `parseMoney(raw: string): number | null`). Never `parseFloat`.
- `TAX_YEAR` is `"2025/26"`; `VAT_REGISTRATION_THRESHOLD` is `90_000`. Both from `@/config/tax-rates`.
- Tests: `describe`/`it`/`expect` imported explicitly from `vitest` (no globals). Component tests need `// @vitest-environment jsdom` as line 1 and an explicit `cleanup()` in `afterEach` — RTL's auto-cleanup does not run in this repo.
- Commits are Conventional Commits. **Never commit to `develop` or `main`** — a PreToolUse hook blocks it. Work stays on `feature/calculator-step-in-url`.
- Before the PR: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build` must all pass.

---

### Task 1: Extract the step vocabulary

Moves the `Step` union out of `Calculator.tsx` so the resume logic can validate a step token at runtime — a bare type union cannot.

**Files:**
- Create: `lib/calculator/steps.ts`
- Create: `lib/calculator/steps.test.ts`
- Modify: `components/Calculator.tsx:46-69` (delete the comment + `type Step` block, add an import)

**Interfaces:**
- Consumes: nothing.
- Produces: `CALC_STEPS: readonly Step[]`, `type Step`, `STEP_PARAM: "step"`, `parseStep(raw: string | null | undefined): Step | null`.

- [ ] **Step 1: Write the failing test**

Create `lib/calculator/steps.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { CALC_STEPS, parseStep, STEP_PARAM } from "@/lib/calculator/steps";

describe("parseStep", () => {
  it("accepts every step in the vocabulary", () => {
    for (const step of CALC_STEPS) {
      expect(parseStep(step)).toBe(step);
    }
  });

  it("rejects anything outside the vocabulary", () => {
    // Exact match only — no trimming, no case-folding. A stale or hand-edited
    // token must be refused outright rather than coerced into a near-miss.
    for (const raw of [
      "Result",
      " result",
      "result ",
      "RESULT",
      "results",
      "prepare-return",
      "",
      "__proto__",
      "input,result",
    ]) {
      expect(parseStep(raw)).toBeNull();
    }
  });

  it("rejects an absent parameter", () => {
    expect(parseStep(null)).toBeNull();
    expect(parseStep(undefined)).toBeNull();
  });

  it("names the query parameter the URL uses", () => {
    expect(STEP_PARAM).toBe("step");
  });

  it("lists the ten journey steps, input first", () => {
    // input must be first: it is the flow's entry point and the clamp's floor.
    expect(CALC_STEPS[0]).toBe("input");
    expect(CALC_STEPS).toHaveLength(10);
    expect(new Set(CALC_STEPS).size).toBe(10);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/calculator/steps.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/calculator/steps"`.

- [ ] **Step 3: Write the implementation**

Create `lib/calculator/steps.ts`. The long comment block is moved verbatim from `Calculator.tsx:46-58` — it documents the union, so it travels with it:

```ts
/**
 * The calculator's journey steps — a runtime list plus the matching union.
 *
 * This lives outside components/Calculator.tsx because the resume logic
 * (lib/calculator/resume.ts) and the URL hook both have to validate an untrusted
 * step token from the query string, which a type-only union cannot do.
 */

// "vat" is the out-of-scope gate: at/above the VAT-registration threshold we show
// a "speak to us" screen instead of an estimate (see onCalculate).
// "file_help" is the opt-in post-completion step reached FROM "done" — an intro to
// the HMRC self-assessment help; the flow already ended before it.
// "box_guide" is the box-by-box SA103S assist reached FROM "file_help": which figure
// from the estimate goes in which HMRC box. No PII, no submission — see HmrcBoxGuide.
// "prepare_return" is the PII-collection step also reached FROM "file_help": it collects the
// SA100 details and hands back a print-ready return. Gated behind the `paperPostEnabled` prop
// (server-derived from the PAPER_POST_FLOW_ENABLED env var in page.tsx; dark by default) and
// only offered when we hold real, non-defaulted expenses.
// "declaration" sits BETWEEN "file_help" and "prepare_return": the subbie must confirm the
// four fixed declaration statements (DeclarationGate) before we prepare the return. Same
// gating as "prepare_return"; the /api/prepared-return route re-checks the confirmation.
export const CALC_STEPS = [
  "input",
  "result",
  "vat",
  "capture",
  "upload",
  "done",
  "file_help",
  "box_guide",
  "declaration",
  "prepare_return",
] as const;

export type Step = (typeof CALC_STEPS)[number];

/** The query parameter that carries the active step. */
export const STEP_PARAM = "step";

/**
 * Narrow an untrusted string (a query param — stale, shared or hand-edited) to a
 * Step. Exact match only, no trimming or case-folding, mirroring the vocabulary
 * checks in lib/admin/lead-status.ts. Returns null for anything unrecognised, so
 * the caller falls back to the default step rather than rendering a guarded
 * screen with nothing behind it.
 */
export function parseStep(raw: string | null | undefined): Step | null {
  if (!raw) return null;
  return (CALC_STEPS as readonly string[]).includes(raw) ? (raw as Step) : null;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/calculator/steps.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Point Calculator.tsx at the new module**

In `components/Calculator.tsx`, delete the whole block from the `// "vat" is the out-of-scope gate:` comment through the closing `| "prepare_return";` of `type Step` (currently lines 46-69). Add to the import block, in the alphabetical position Biome's `organizeImports` wants (after the `@/lib/analytics/track` import):

```ts
import type { Step } from "@/lib/calculator/steps";
```

- [ ] **Step 6: Verify nothing else broke**

Run: `npm run typecheck && npx vitest run lib/calculator/steps.test.ts && npm run lint`
Expected: all pass. `typecheck` proves `Calculator.tsx` still resolves `Step`.

- [ ] **Step 7: Commit**

```bash
git add lib/calculator/steps.ts lib/calculator/steps.test.ts components/Calculator.tsx
git commit -m "refactor(calculator): extract the step vocabulary into lib/calculator/steps"
```

---

### Task 2: Resume state — schema and session storage

The persisted slice and its self-healing reader. Pure schema plus three thin `sessionStorage` accessors.

**Files:**
- Create: `lib/calculator/resume.ts`
- Create: `lib/calculator/resume.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `RESUME_STORAGE_KEY: "qb_calc_v1"`, `type ResumeFigures`, `type ResumeState`, `readResumeState(slug: string): ResumeState | null`, `writeResumeState(state: ResumeState): void`, `clearResumeState(): void`.

- [ ] **Step 1: Write the failing test**

Create `lib/calculator/resume.test.ts`. Note the docblock — these tests need a real `sessionStorage`:

```ts
// @vitest-environment jsdom

/**
 * Tests for the calculator's resume state.
 *
 * The value here is defensive: this reader is fed whatever is in the browser's
 * session storage, which may be a payload from an older deploy, a hand-edited
 * blob, or nothing at all. Every one of those has to degrade to "no stored
 * state" rather than half-restore the journey.
 */

import { afterEach, describe, expect, it } from "vitest";
import {
  clearResumeState,
  readResumeState,
  RESUME_STORAGE_KEY,
  type ResumeState,
  writeResumeState,
} from "@/lib/calculator/resume";

const SLUG = "plumber-tax-calculator";

/** A complete, valid stored payload. */
function storedState(overrides: Partial<ResumeState> = {}): ResumeState {
  return {
    v: 1,
    slug: SLUG,
    figures: {
      total: "42,000",
      cis: "8,400",
      materials: "",
      expenses: "3,500",
      assetPurchases: "",
      assetDisposals: "",
    },
    taxYear: "2025/26",
    showAdvanced: true,
    captured: false,
    ...overrides,
  };
}

afterEach(() => {
  window.sessionStorage.clear();
});

describe("writeResumeState / readResumeState", () => {
  it("round-trips a valid payload", () => {
    const state = storedState();
    writeResumeState(state);
    expect(readResumeState(SLUG)).toEqual(state);
  });

  it("writes under the versioned key", () => {
    writeResumeState(storedState());
    expect(window.sessionStorage.getItem(RESUME_STORAGE_KEY)).toBeTypeOf("string");
    expect(RESUME_STORAGE_KEY).toBe("qb_calc_v1");
  });

  it("persists NOTHING beyond the allow-list", () => {
    // The guard that matters: if someone later adds `name` or `email` to the
    // persisted slice, this fails instead of quietly writing PII to the browser.
    writeResumeState(storedState({ captured: true, leadId: "lead-1" }));
    const raw = window.sessionStorage.getItem(RESUME_STORAGE_KEY) as string;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(
      ["captured", "figures", "leadId", "showAdvanced", "slug", "taxYear", "v"].sort(),
    );
    expect(Object.keys(parsed.figures as object).sort()).toEqual(
      [
        "assetDisposals",
        "assetPurchases",
        "cis",
        "expenses",
        "materials",
        "total",
      ].sort(),
    );
  });

  it("returns null when nothing is stored", () => {
    expect(readResumeState(SLUG)).toBeNull();
  });

  it("ignores a payload written by another page", () => {
    // Scoped by slug so plumber figures can never restore onto the electrician
    // calculator in the same tab.
    writeResumeState(storedState());
    expect(readResumeState("electrician-tax-calculator")).toBeNull();
  });

  it("distinguishes a town page from its canonical page", () => {
    writeResumeState(storedState({ slug: "plumber-tax-calculator/newcastle" }));
    expect(readResumeState("plumber-tax-calculator")).toBeNull();
    expect(readResumeState("plumber-tax-calculator/newcastle")).not.toBeNull();
  });

  it("rejects and clears a payload from an older version", () => {
    window.sessionStorage.setItem(
      RESUME_STORAGE_KEY,
      JSON.stringify({ ...storedState(), v: 0 }),
    );
    expect(readResumeState(SLUG)).toBeNull();
    expect(window.sessionStorage.getItem(RESUME_STORAGE_KEY)).toBeNull();
  });

  it("rejects and clears malformed JSON", () => {
    window.sessionStorage.setItem(RESUME_STORAGE_KEY, "{not json");
    expect(readResumeState(SLUG)).toBeNull();
    expect(window.sessionStorage.getItem(RESUME_STORAGE_KEY)).toBeNull();
  });

  it("rejects an unknown key rather than stripping it", () => {
    // Strict: an unexpected key means the payload isn't ours (or isn't this
    // version's), so restoring part of it would be guessing.
    window.sessionStorage.setItem(
      RESUME_STORAGE_KEY,
      JSON.stringify({ ...storedState(), email: "someone@example.com" }),
    );
    expect(readResumeState(SLUG)).toBeNull();
  });

  it("rejects a payload missing a required field", () => {
    const { taxYear: _dropped, ...incomplete } = storedState();
    window.sessionStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify(incomplete));
    expect(readResumeState(SLUG)).toBeNull();
  });

  it("rejects figures that aren't strings", () => {
    // Money stays a string all the way through, exactly as the form holds it.
    window.sessionStorage.setItem(
      RESUME_STORAGE_KEY,
      JSON.stringify({
        ...storedState(),
        figures: { ...storedState().figures, total: 42000 },
      }),
    );
    expect(readResumeState(SLUG)).toBeNull();
  });

  it("clears on demand", () => {
    writeResumeState(storedState());
    clearResumeState();
    expect(readResumeState(SLUG)).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/calculator/resume.test.ts`
Expected: FAIL — `Failed to resolve import "@/lib/calculator/resume"`.

- [ ] **Step 3: Write the implementation**

Create `lib/calculator/resume.ts`:

```ts
/**
 * Resume state for the calculator journey.
 *
 * The URL carries only a coarse step token; the figures behind it live here, in
 * sessionStorage. That split is deliberate and load-bearing: `fbq` sends the full
 * document URL in its PageView payload, and app/cookie-policy/page.tsx promises
 * Meta never receives a subbie's income, CIS deductions or refund estimate — so a
 * money figure in the query string would silently falsify published copy.
 *
 * sessionStorage (not localStorage) mirrors the qb_sid session cookie in
 * lib/session.ts: it survives reloads within the browser session and is gone when
 * the tab closes.
 *
 * WHAT IS PERSISTED IS AN ALLOW-LIST, AND IT CONTAINS NO PII. No name, mobile,
 * email, UTR, NI, address or bank details — ever. resume.test.ts asserts the
 * written key set, so adding one fails CI rather than shipping quietly.
 */

import { z } from "zod";

/** Versioned so a shape change can't half-restore an older payload. */
export const RESUME_STORAGE_KEY = "qb_calc_v1";

/**
 * The money fields exactly as the input form holds them — strings, because that's
 * what the user typed ("42,000", "£8,400") and parseMoney is the single source of
 * truth for what a valid figure is. Mirrors the shape of `InputValues` in
 * components/Calculator.tsx.
 */
const figuresSchema = z.strictObject({
  total: z.string(),
  cis: z.string(),
  materials: z.string(),
  expenses: z.string(),
  assetPurchases: z.string(),
  assetDisposals: z.string(),
});

const resumeStateSchema = z.strictObject({
  v: z.literal(1),
  /** The trade (or trade/town) page that wrote this — see readResumeState. */
  slug: z.string(),
  figures: figuresSchema,
  taxYear: z.string(),
  showAdvanced: z.boolean(),
  /** A lead was captured in this session. */
  captured: z.boolean(),
  /** Present only when the capture returned an id; needed to bind the upload step. */
  leadId: z.string().optional(),
});

export type ResumeFigures = z.infer<typeof figuresSchema>;
export type ResumeState = z.infer<typeof resumeStateSchema>;

/**
 * Read the stored state for `slug`, or null.
 *
 * Every failure mode degrades to null: no storage (SSR), storage that throws
 * (Safari private mode), nothing stored, malformed JSON, a payload from another
 * version, an unknown key, or a payload written by a different page. A corrupt or
 * stale payload is also deleted, so the browser self-heals on the next load.
 *
 * A slug mismatch does NOT delete: the other page's session is still valid if the
 * subbie navigates back to it. There is one slot, so the next write there wins.
 */
export function readResumeState(slug: string): ResumeState | null {
  if (typeof window === "undefined") return null;

  let raw: string | null;
  try {
    raw = window.sessionStorage.getItem(RESUME_STORAGE_KEY);
  } catch {
    // Private-mode browsers throw on any storage access. Resume is a
    // convenience, never a requirement.
    return null;
  }
  if (!raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    clearResumeState();
    return null;
  }

  const result = resumeStateSchema.safeParse(parsed);
  if (!result.success) {
    clearResumeState();
    return null;
  }

  return result.data.slug === slug ? result.data : null;
}

/** Persist the resumable slice. Silently a no-op if storage is unavailable. */
export function writeResumeState(state: ResumeState): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private mode or quota exhaustion — never break the flow over resume.
  }
}

/** Drop the stored state (used on a corrupt or out-of-version payload). */
export function clearResumeState(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(RESUME_STORAGE_KEY);
  } catch {
    // As above.
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/calculator/resume.test.ts`
Expected: PASS (12 tests).

If Biome flags the `catch {}` blocks under `suspicious/noEmptyBlockStatements`, the comment alone may not satisfy it — add `return;` as the body's statement (`catch { return; }` for the read path) rather than disabling the rule.

- [ ] **Step 5: Commit**

```bash
git add lib/calculator/resume.ts lib/calculator/resume.test.ts
git commit -m "feat(calculator): persist the resumable figures in sessionStorage"
```

---

### Task 3: Re-derive the estimate from stored figures

One helper both the live calculate and the restore go through, so a restored result cannot differ from a live one.

**Files:**
- Modify: `lib/calculator/resume.ts` (append)
- Modify: `lib/calculator/resume.test.ts` (append a describe block)

**Interfaces:**
- Consumes: `ResumeFigures` (Task 2).
- Produces: `type EstimateOutcome = { kind: "none" } | { kind: "vat" } | { kind: "estimate"; estimate: RefundEstimate }` and `estimateFrom(figures: ResumeFigures, opts: { trade: string; expenseRate?: number }): EstimateOutcome`.

- [ ] **Step 1: Write the failing test**

Append to `lib/calculator/resume.test.ts` (and add `estimateFrom` to the existing import from `@/lib/calculator/resume`, plus `import { calculateRefund } from "@/lib/engine/calculator";` and `import { VAT_REGISTRATION_THRESHOLD } from "@/config/tax-rates";`):

```ts
describe("estimateFrom", () => {
  const opts = { trade: "plumber", expenseRate: 0.25 };

  /** Only the figures matter here, so start from a blank set and fill what's needed. */
  function figures(overrides: Partial<ResumeFigures> = {}): ResumeFigures {
    return {
      total: "",
      cis: "",
      materials: "",
      expenses: "",
      assetPurchases: "",
      assetDisposals: "",
      ...overrides,
    };
  }

  it("produces the same estimate the live calculate produces", () => {
    // The whole point of the shared helper: a restored result is byte-identical
    // to the one the subbie saw, because both go through this call.
    const stored = figures({ total: "42,000", cis: "8,400", expenses: "3,500" });
    const outcome = estimateFrom(stored, opts);
    expect(outcome.kind).toBe("estimate");
    if (outcome.kind !== "estimate") return;
    expect(outcome.estimate).toEqual(
      calculateRefund({
        totalPaidBeforeDeductions: 42000,
        cisDeducted: 8400,
        materials: undefined,
        annualExpenses: 3500,
        expenseRate: 0.25,
        trade: "plumber",
      }),
    );
  });

  it("reports the VAT gate instead of an estimate at the threshold", () => {
    // At/above the threshold the live flow never ran the engine, so a restore
    // must not manufacture an estimate the subbie was never shown.
    expect(estimateFrom(figures({ total: String(VAT_REGISTRATION_THRESHOLD) }), opts)).toEqual({
      kind: "vat",
    });
    expect(estimateFrom(figures({ total: "120000" }), opts)).toEqual({ kind: "vat" });
  });

  it("estimates just below the threshold", () => {
    const outcome = estimateFrom(
      figures({ total: String(VAT_REGISTRATION_THRESHOLD - 1) }),
      opts,
    );
    expect(outcome.kind).toBe("estimate");
  });

  it("reports nothing for figures that can't support a calculation", () => {
    for (const total of ["", "0", "-100", "abc", "£"]) {
      expect(estimateFrom(figures({ total }), opts)).toEqual({ kind: "none" });
    }
  });

  it("treats blank optional fields as absent, not as zero", () => {
    // A blank expenses field must fall back to the trade default, exactly as it
    // does on the live path — not pin expenses to £0 and inflate the refund.
    const outcome = estimateFrom(figures({ total: "42,000" }), opts);
    expect(outcome.kind).toBe("estimate");
    if (outcome.kind !== "estimate") return;
    expect(outcome.estimate.expensesWereDefaulted).toBe(true);
    expect(outcome.estimate.cisWasDefaulted).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/calculator/resume.test.ts`
Expected: FAIL — `estimateFrom is not a function` / no exported member.

- [ ] **Step 3: Write the implementation**

Append to `lib/calculator/resume.ts` (and add the imports `import { VAT_REGISTRATION_THRESHOLD } from "@/config/tax-rates";`, `import { calculateRefund } from "@/lib/engine/calculator";`, `import type { RefundEstimate } from "@/lib/engine/types";`, `import { parseMoney } from "@/lib/format";`):

```ts
/**
 * What a set of figures supports: nothing at all, the out-of-scope VAT gate, or a
 * real estimate. A discriminated union rather than `RefundEstimate | null` so the
 * caller cannot confuse "no figures" with "figures we refuse to estimate on".
 */
export type EstimateOutcome =
  | { kind: "none" }
  | { kind: "vat" }
  | { kind: "estimate"; estimate: RefundEstimate };

/**
 * Derive the estimate from raw figure strings.
 *
 * THE single path from figures to an estimate — the live calculate and the
 * post-reload restore both call this, which is what guarantees a restored result
 * can't drift from the one the subbie actually saw. Pure and deterministic.
 *
 * Capital items (assetPurchases/assetDisposals) are deliberately absent: they are
 * capture-only and never enter the engine, because capital assets have no single
 * tax treatment. See the note in Calculator.onCalculate.
 */
export function estimateFrom(
  figures: ResumeFigures,
  opts: { trade: string; expenseRate?: number },
): EstimateOutcome {
  const total = parseMoney(figures.total);
  if (total === null || total <= 0) return { kind: "none" };

  // VAT gate: at or above the registration threshold the subbie is out of scope
  // for a self-serve estimate, so the engine is never run (this mirrors
  // Calculator.onCalculate, and stays out of calculateRefund, a pure calculator).
  if (total >= VAT_REGISTRATION_THRESHOLD) return { kind: "vat" };

  return {
    kind: "estimate",
    estimate: calculateRefund({
      totalPaidBeforeDeductions: total,
      // Blank optional fields mean "not entered", so the engine applies its own
      // defaults — never 0, which would inflate the refund.
      cisDeducted: parseMoney(figures.cis) ?? undefined,
      materials: parseMoney(figures.materials) ?? undefined,
      annualExpenses: parseMoney(figures.expenses) ?? undefined,
      expenseRate: opts.expenseRate,
      trade: opts.trade,
    }),
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/calculator/resume.test.ts`
Expected: PASS (17 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/calculator/resume.ts lib/calculator/resume.test.ts
git commit -m "feat(calculator): derive the estimate from stored figures through one shared helper"
```

---

### Task 4: The clamp

The heart of the feature: one pure function deciding which step a restored session may land on.

**Files:**
- Modify: `lib/calculator/resume.ts` (append)
- Create: `lib/calculator/clamp-step.test.ts`

**Interfaces:**
- Consumes: `Step` (Task 1), `RefundEstimate`.
- Produces: `interface ResumeContext { outcome: EstimateOutcome; captured: boolean; hasLeadId: boolean; paperPostEnabled: boolean }` and `clampStep(requested: Step, ctx: ResumeContext): Step`.

> **Amended after review (human ruling).** This task originally specified `ResumeContext` as `{ estimate: RefundEstimate | null; vatGated: boolean; … }`. That flattened the very union `estimateFrom` returns to prevent the confusion — four representable states for three legal ones, with `vatGated ⇒ estimate === null` surviving only as a comment. Carrying `outcome: EstimateOutcome` makes the illegal state unrepresentable. Tasks 5 and 6 below are written against the amended shape.
>
> The same review also ruled that this task's seven test contexts be extracted to one shared `ALL_CONTEXTS` array, since the list was written out at four sites and an eighth fixture wired to only one of them would silently narrow both safety properties while the suite stayed green.
>
> The interface block above reflects the ruling. The **code blocks in this task's steps below still show the pre-amendment shape** — `lib/calculator/resume.ts` and `lib/calculator/clamp-step.test.ts` as committed are authoritative for it. No clamp row's behaviour changed; the amendment is a representation change.

- [ ] **Step 1: Write the failing test**

Create `lib/calculator/clamp-step.test.ts` (its own file — the table is long enough to deserve one, and it needs no DOM):

```ts
/**
 * Tests for the restore clamp.
 *
 * Everything about a URL-restorable journey is safe or unsafe here. A step token
 * arrives from the query string, so it may be stale, shared, or hand-edited, and
 * the screens behind it are all guarded on state the token itself doesn't carry.
 * Two properties are asserted as properties, not examples: the clamp is
 * idempotent (so the URL correction can't oscillate) and it never returns
 * prepare_return (so a signed declaration can't become a client-side constant).
 */

import { describe, expect, it } from "vitest";
import { clampStep, type ResumeContext } from "@/lib/calculator/resume";
import { CALC_STEPS, type Step } from "@/lib/calculator/steps";
import type { RefundEstimate } from "@/lib/engine/types";

/**
 * A stand-in estimate. clampStep reads only `expensesWereDefaulted`; the figures
 * are arbitrary and deliberately not asserted on anywhere in this file.
 */
function estimateStub(expensesWereDefaulted = false): RefundEstimate {
  return {
    low: 1000,
    central: 1200,
    high: 1400,
    breakdown: {
      totalPaidBeforeDeductions: 42000,
      materials: 0,
      expenses: 10500,
      profit: 31500,
      incomeTax: 3766,
      class4Nic: 0,
      taxDue: 3766,
      cisDeducted: 8400,
      refund: 4634,
    },
    noRefundDue: false,
    expensesWereDefaulted,
    cisWasDefaulted: true,
    disclaimer: "Estimate — confirm before you file.",
  };
}

function context(overrides: Partial<ResumeContext> = {}): ResumeContext {
  return {
    estimate: null,
    vatGated: false,
    captured: false,
    hasLeadId: false,
    paperPostEnabled: false,
    ...overrides,
  };
}

/** Nothing usable was stored — a fresh visitor following someone else's link. */
const EMPTY = context();
/** The stored total was at/above the VAT threshold, so the live flow showed the gate. */
const VAT_GATED = context({ vatGated: true });
/** Figures that support an estimate, but no capture yet. */
const ESTIMATED = context({ estimate: estimateStub() });
/** Captured, but the capture returned no lead id. */
const CAPTURED_NO_ID = context({ estimate: estimateStub(), captured: true });
/** Captured with a lead id — the upload step can bind. */
const CAPTURED = context({ estimate: estimateStub(), captured: true, hasLeadId: true });
/** Captured, with the paper-post flow enabled and real (non-defaulted) expenses. */
const PAPER_POST = context({
  estimate: estimateStub(false),
  captured: true,
  hasLeadId: true,
  paperPostEnabled: true,
});
/** Paper-post enabled, but the expenses were the trade-average default. */
const PAPER_POST_DEFAULTED = context({
  estimate: estimateStub(true),
  captured: true,
  hasLeadId: true,
  paperPostEnabled: true,
});

describe("clampStep", () => {
  it("always allows the input step", () => {
    for (const ctx of [EMPTY, VAT_GATED, ESTIMATED, CAPTURED, PAPER_POST]) {
      expect(clampStep("input", ctx)).toBe("input");
    }
  });

  describe("with nothing usable stored", () => {
    it("floors every step at input", () => {
      for (const step of CALC_STEPS) {
        expect(clampStep(step, EMPTY)).toBe("input");
      }
    });
  });

  describe("when the stored total was VAT-gated", () => {
    it("shows the gate for every step that needs an estimate", () => {
      for (const step of CALC_STEPS) {
        expect(clampStep(step, VAT_GATED)).toBe(step === "input" ? "input" : "vat");
      }
    });
  });

  describe("with an estimate but no capture", () => {
    const cases: Array<[Step, Step]> = [
      ["result", "result"],
      ["capture", "capture"],
      // The VAT screen is unreachable for figures that produced an estimate, so a
      // token saying otherwise is stale.
      ["vat", "input"],
      // Everything past capture needs a captured lead; result is the deepest
      // screen the live flow could be showing.
      ["upload", "result"],
      ["done", "result"],
      ["file_help", "result"],
      ["box_guide", "result"],
      ["declaration", "result"],
      ["prepare_return", "result"],
    ];
    for (const [requested, expected] of cases) {
      it(`clamps ${requested} to ${expected}`, () => {
        expect(clampStep(requested, ESTIMATED)).toBe(expected);
      });
    }
  });

  describe("after capture", () => {
    it("restores the upload step when the lead id is held", () => {
      expect(clampStep("upload", CAPTURED)).toBe("upload");
    });

    it("skips the upload step when the lead id is missing", () => {
      // The upload has to bind to a lead; without an id the live flow went
      // straight to done (see onCaptured).
      expect(clampStep("upload", CAPTURED_NO_ID)).toBe("done");
    });

    it("restores the post-capture screens", () => {
      expect(clampStep("done", CAPTURED)).toBe("done");
      expect(clampStep("file_help", CAPTURED)).toBe("file_help");
      expect(clampStep("box_guide", CAPTURED)).toBe("box_guide");
    });
  });

  describe("the paper-post gate", () => {
    it("lands on the declaration gate, never on the PII form", () => {
      // PrepareReturnForm hard-codes all four confirmations to true on the
      // strength of having been reached through DeclarationGate. A restore
      // therefore has to make the subbie confirm again.
      expect(clampStep("prepare_return", PAPER_POST)).toBe("declaration");
      expect(clampStep("declaration", PAPER_POST)).toBe("declaration");
    });

    it("falls back to file_help when the flow is disabled", () => {
      expect(clampStep("prepare_return", CAPTURED)).toBe("file_help");
      expect(clampStep("declaration", CAPTURED)).toBe("file_help");
    });

    it("falls back to file_help when the expenses were defaulted", () => {
      // Aaron's rule: a trade-average default must never feed a filing return.
      expect(clampStep("prepare_return", PAPER_POST_DEFAULTED)).toBe("file_help");
      expect(clampStep("declaration", PAPER_POST_DEFAULTED)).toBe("file_help");
    });

    it("NEVER returns prepare_return, in any context", () => {
      const contexts = [
        EMPTY,
        VAT_GATED,
        ESTIMATED,
        CAPTURED_NO_ID,
        CAPTURED,
        PAPER_POST,
        PAPER_POST_DEFAULTED,
      ];
      for (const ctx of contexts) {
        for (const step of CALC_STEPS) {
          expect(clampStep(step, ctx)).not.toBe("prepare_return");
        }
      }
    });
  });

  it("is idempotent for every step in every context", () => {
    // The URL is rewritten to the clamped step, so a non-idempotent clamp would
    // rewrite it again on the next load, and again after that.
    const contexts = [
      EMPTY,
      VAT_GATED,
      ESTIMATED,
      CAPTURED_NO_ID,
      CAPTURED,
      PAPER_POST,
      PAPER_POST_DEFAULTED,
    ];
    for (const ctx of contexts) {
      for (const step of CALC_STEPS) {
        const once = clampStep(step, ctx);
        expect(clampStep(once, ctx)).toBe(once);
      }
    }
  });

  it("only ever returns a step the live flow could be showing", () => {
    // Restore ⊆ reachable. Without this, a restore can render a screen the
    // subbie could not have navigated to.
    const reachable = new Map<ResumeContext, Step[]>([
      [EMPTY, ["input"]],
      [VAT_GATED, ["input", "vat"]],
      [ESTIMATED, ["input", "result", "capture"]],
      [CAPTURED_NO_ID, ["input", "result", "capture", "done", "file_help", "box_guide"]],
      [
        CAPTURED,
        ["input", "result", "capture", "upload", "done", "file_help", "box_guide"],
      ],
      [
        PAPER_POST,
        [
          "input",
          "result",
          "capture",
          "upload",
          "done",
          "file_help",
          "box_guide",
          "declaration",
        ],
      ],
      [
        PAPER_POST_DEFAULTED,
        ["input", "result", "capture", "upload", "done", "file_help", "box_guide"],
      ],
    ]);
    for (const [ctx, allowed] of reachable) {
      for (const step of CALC_STEPS) {
        expect(allowed).toContain(clampStep(step, ctx));
      }
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/calculator/clamp-step.test.ts`
Expected: FAIL — `clampStep is not a function` / no exported member `ResumeContext`.

- [ ] **Step 3: Write the implementation**

Append to `lib/calculator/resume.ts` (and add `import type { Step } from "@/lib/calculator/steps";`):

```ts
/**
 * What a rehydrated session can actually support. Rebuilt from storage before the
 * clamp runs, never read from the URL.
 */
export interface ResumeContext {
  /**
   * What the stored figures support: nothing, the VAT gate, or a real estimate.
   * Carrying the union (rather than an estimate/vatGated pair) makes "gated AND
   * holding an estimate" unrepresentable — that combination would otherwise let the
   * clamp hand a refund figure to a subbie the product refuses to estimate for.
   */
  outcome: EstimateOutcome;
  /** A lead was captured in this session. */
  captured: boolean;
  /** We hold the lead id, so the bank-statement upload step can bind to it. */
  hasLeadId: boolean;
  /** The paper-post flow is enabled on this page (server-derived prop). */
  paperPostEnabled: boolean;
}

/**
 * Reduce a requested step to the deepest step the restored session can legitimately
 * show.
 *
 * Every screen past "input" is guarded on state the URL doesn't carry, so an
 * unclamped token renders an empty card at best. Two properties hold (both tested
 * in clamp-step.test.ts): the function is IDEMPOTENT, so rewriting the URL to its
 * result can't oscillate; and its output is always a step the live flow could have
 * reached with the same context ("restore ⊆ reachable").
 */
export function clampStep(requested: Step, ctx: ResumeContext): Step {
  // Always legitimate: it's where the flow starts and where "edit my numbers"
  // returns to, whatever was stored.
  if (requested === "input") return "input";

  // The floor. With no rebuildable estimate the only screens the live flow could
  // be showing are the VAT gate (total at/above the threshold) or the input form.
  const floor: Step = ctx.outcome.kind === "vat" ? "vat" : "input";
  // ORDER IS LOAD-BEARING: a "vat" token is only honest when the figures really
  // were gated, and this row must be decided BEFORE the no-estimate check. Reverse
  // the two and a stale "vat" token in a context holding an estimate falls past
  // every later guard into the paper-post tail.
  if (requested === "vat") return floor;
  if (ctx.outcome.kind !== "estimate") return floor;
  const estimate = ctx.outcome.estimate;

  // From here an estimate exists, so "result" is the shallowest legitimate screen
  // and the fallback for every deeper step whose preconditions aren't met.
  if (requested === "result" || requested === "capture") return requested;
  if (!ctx.captured) return "result";

  // The upload has to bind to a lead; a capture that returned no id went straight
  // to "done" on the live path, so a restore does the same.
  if (requested === "upload") return ctx.hasLeadId ? "upload" : "done";
  if (requested === "done" || requested === "file_help" || requested === "box_guide") {
    return requested;
  }

  // "declaration" | "prepare_return" — and this NEVER returns prepare_return.
  // PrepareReturnForm hard-codes all four declaration confirmations to true on the
  // strength of having been reached through DeclarationGate, and
  // /api/prepared-return can only re-validate what the client sends. Mounting that
  // form from a URL would therefore assert a declaration the subbie never made, so
  // a restore lands on the gate and asks again.
  const paperPostReachable =
    ctx.paperPostEnabled && !estimate.expensesWereDefaulted;
  return paperPostReachable ? "declaration" : "file_help";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/calculator/clamp-step.test.ts`
Expected: PASS (14 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/calculator/resume.ts lib/calculator/clamp-step.test.ts
git commit -m "feat(calculator): clamp a restored step to what the session can support"
```

---

### Task 5: The URL hook

Owns the step state and mirrors it into the URL — `pushState` forward, `popstate` back, one `replaceState` to normalise.

**Files:**
- Create: `lib/calculator/use-step-url.ts`
- Create: `lib/calculator/use-step-url.test.tsx`

**Interfaces:**
- Consumes: `Step`, `STEP_PARAM`, `parseStep` (Task 1); `clampStep`, `ResumeContext` (Task 4).
- Produces: `useStepUrl(getContext: () => ResumeContext): { step: Step; setStep: (next: Step) => void; restore: (context: ResumeContext) => void }`.

> **Amended after review (human ruling).** Two tests in this task's file below are vacuous as written and were strengthened; the committed `lib/calculator/use-step-url.test.tsx` is authoritative:
>
> - *"does not write history on a popstate"* — `clampStep("capture", ESTIMATED)` returns `"capture"`, so a spurious `replaceState` would write the identical URL and the URL/step assertions would still pass. It now spies on `pushState`/`replaceState` and asserts neither is called.
> - *"removes its popstate listener on unmount"* — a state setter called from an unmounted closure is a silent no-op in React 18+, so `not.toThrow()` passed with or without the effect cleanup. It now asserts `removeEventListener` was called with the same handler reference `addEventListener` received.
>
> One behaviour change came with it: `restore` now strips a `step` parameter that `parseStep` rejects (`?step=banana`), which previously lingered in the address bar forever while a valid-but-unreachable step was normalised away. A URL with no `step` parameter at all must still write nothing.

- [ ] **Step 1: Write the failing test**

Create `lib/calculator/use-step-url.test.tsx`:

```tsx
// @vitest-environment jsdom

/**
 * Tests for the step ⇄ URL hook.
 *
 * A tiny probe component stands in for the calculator: all that matters here is
 * the relationship between the step state and the address bar, and driving it
 * through a real component is what exercises the effects and the popstate
 * listener.
 *
 * NOT covered (stated so the gap isn't mistaken for coverage): that a real
 * browser Back button reaches the popstate handler. jsdom's history.back() is
 * asynchronous and unreliable under fake session history, so these tests rewind
 * the URL and dispatch popstate directly — which proves the handler's logic, not
 * the browser wiring. That last hop is verified manually.
 */

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ResumeContext } from "@/lib/calculator/resume";
import type { Step } from "@/lib/calculator/steps";
import { useStepUrl } from "@/lib/calculator/use-step-url";
import type { RefundEstimate } from "@/lib/engine/types";

/** clampStep reads only expensesWereDefaulted; the figures are arbitrary. */
const ESTIMATE = {
  low: 1000,
  central: 1200,
  high: 1400,
  breakdown: {
    totalPaidBeforeDeductions: 42000,
    materials: 0,
    expenses: 10500,
    profit: 31500,
    incomeTax: 3766,
    class4Nic: 0,
    taxDue: 3766,
    cisDeducted: 8400,
    refund: 4634,
  },
  noRefundDue: false,
  expensesWereDefaulted: false,
  cisWasDefaulted: true,
  disclaimer: "Estimate — confirm before you file.",
} satisfies RefundEstimate;

function context(overrides: Partial<ResumeContext> = {}): ResumeContext {
  return {
    outcome: { kind: "none" },
    captured: false,
    hasLeadId: false,
    paperPostEnabled: false,
    ...overrides,
  };
}

/** A context whose stored figures support a real estimate. */
const ESTIMATED: ResumeContext = context({
  outcome: { kind: "estimate", estimate: ESTIMATE },
});

/** Exposes the hook's step and lets a test drive setStep/restore. */
function Probe({ ctx }: { ctx: ResumeContext }) {
  const { step, setStep, restore } = useStepUrl(() => ctx);
  return (
    <div>
      <output data-testid="step">{step}</output>
      <button type="button" onClick={() => setStep("result")}>
        to result
      </button>
      <button type="button" onClick={() => setStep("input")}>
        to input
      </button>
      <button type="button" onClick={() => restore(ctx)}>
        restore
      </button>
    </div>
  );
}

function currentUrl(): string {
  return `${window.location.pathname}${window.location.search}`;
}

function step(): string {
  return screen.getByTestId("step").textContent ?? "";
}

/** Click one of the probe's buttons inside act() so React flushes. */
async function click(label: string) {
  await act(async () => {
    screen.getByText(label).click();
  });
}

beforeEach(() => {
  window.history.replaceState(null, "", "/plumber-tax-calculator");
});

afterEach(() => {
  // RTL's auto-cleanup only runs with `globals: true`, which this repo doesn't set.
  cleanup();
});

describe("useStepUrl", () => {
  it("starts on input and leaves a clean URL alone", () => {
    render(<Probe ctx={context()} />);
    expect(step()).toBe("input");
    expect(currentUrl()).toBe("/plumber-tax-calculator");
  });

  it("writes the step to the URL on a forward transition", async () => {
    render(<Probe ctx={ESTIMATED} />);
    await click("to result");
    expect(step()).toBe("result");
    expect(currentUrl()).toBe("/plumber-tax-calculator?step=result");
  });

  it("drops the parameter again on the way back to input", async () => {
    render(<Probe ctx={ESTIMATED} />);
    await click("to result");
    await click("to input");
    expect(currentUrl()).toBe("/plumber-tax-calculator");
  });

  it("preserves other query parameters", async () => {
    // ?ref= is read on mount by the calculator and stamped onto the lead — losing
    // it would silently break referral attribution.
    window.history.replaceState(null, "", "/plumber-tax-calculator?ref=mate");
    render(<Probe ctx={ESTIMATED} />);
    await click("to result");
    expect(currentUrl()).toBe("/plumber-tax-calculator?ref=mate&step=result");
  });

  it("restores a step the context supports", async () => {
    window.history.replaceState(null, "", "/plumber-tax-calculator?step=result");
    render(<Probe ctx={ESTIMATED} />);
    await click("restore");
    expect(step()).toBe("result");
    expect(currentUrl()).toBe("/plumber-tax-calculator?step=result");
  });

  it("corrects the URL when the requested step is clamped", async () => {
    // The address bar must never advertise a step we refused to show, or the next
    // refresh asks for it all over again.
    window.history.replaceState(
      null,
      "",
      "/plumber-tax-calculator?step=prepare_return",
    );
    render(
      <Probe
        ctx={context({
          outcome: { kind: "estimate", estimate: ESTIMATE },
          captured: true,
          hasLeadId: true,
          paperPostEnabled: true,
        })}
      />,
    );
    await click("restore");
    expect(step()).toBe("declaration");
    expect(currentUrl()).toBe("/plumber-tax-calculator?step=declaration");
  });

  it("strips a step parameter it cannot honour", async () => {
    window.history.replaceState(null, "", "/plumber-tax-calculator?step=result");
    render(<Probe ctx={context()} />);
    await click("restore");
    expect(step()).toBe("input");
    expect(currentUrl()).toBe("/plumber-tax-calculator");
  });

  it("ignores an unrecognised token", async () => {
    window.history.replaceState(null, "", "/plumber-tax-calculator?step=banana");
    render(<Probe ctx={ESTIMATED} />);
    await click("restore");
    expect(step()).toBe("input");
  });

  it("moves the step when the browser navigates back", async () => {
    render(<Probe ctx={ESTIMATED} />);
    await click("to result");
    // Stand in for the Back button: rewind the URL, then fire popstate (see the
    // coverage note at the top of this file).
    await act(async () => {
      window.history.replaceState(null, "", "/plumber-tax-calculator");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(step()).toBe("input");
  });

  it("does not write history on a popstate", async () => {
    render(<Probe ctx={ESTIMATED} />);
    await click("to result");
    await act(async () => {
      window.history.replaceState(null, "", "/plumber-tax-calculator?step=capture");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    // The browser already moved the entry; writing back would fight it.
    expect(currentUrl()).toBe("/plumber-tax-calculator?step=capture");
    expect(step()).toBe("capture");
  });

  it("re-clamps a popstate into a step the context no longer supports", async () => {
    render(<Probe ctx={context()} />);
    await act(async () => {
      window.history.replaceState(null, "", "/plumber-tax-calculator?step=done");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(step()).toBe("input");
  });

  it("removes its popstate listener on unmount", async () => {
    const { unmount } = render(<Probe ctx={ESTIMATED} />);
    await click("to result");
    unmount();
    // No listener left to throw on a stray event after the component is gone.
    expect(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    }).not.toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/calculator/use-step-url.test.tsx`
Expected: FAIL — `Failed to resolve import "@/lib/calculator/use-step-url"`.

- [ ] **Step 3: Write the implementation**

Create `lib/calculator/use-step-url.ts`:

```ts
"use client";

/**
 * The calculator's step, mirrored into the URL.
 *
 * - forward transitions pushState, so Back walks the flow instead of leaving the page
 * - popstate re-reads the parameter, re-clamps it and moves the step, writing nothing back
 * - `restore` is called once by the caller after it rehydrates figures from storage:
 *   it clamps the requested step and normalises the URL if the request wasn't honoured
 *
 * window.history directly, NOT router.replace: this page is dynamically rendered,
 * so a router navigation would trigger an RSC refetch (and can move scroll) for
 * what is purely a client-side step change. Next supports history.pushState for
 * exactly this case.
 *
 * The step token is coarse and carries no figures — see lib/calculator/resume.ts
 * for why nothing monetary may appear in the URL.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { clampStep, type ResumeContext } from "@/lib/calculator/resume";
import { parseStep, type Step, STEP_PARAM } from "@/lib/calculator/steps";

/** The path the given step should be reachable at, preserving every other param. */
function stepUrl(step: Step): string {
  const url = new URL(window.location.href);
  // The default step needs no parameter: a landing page URL stays clean until the
  // subbie actually does something.
  if (step === "input") url.searchParams.delete(STEP_PARAM);
  else url.searchParams.set(STEP_PARAM, step);
  return `${url.pathname}${url.search}${url.hash}`;
}

function currentPath(): string {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

/** The step the URL is currently asking for, or null when it isn't asking. */
function requestedStep(): Step | null {
  return parseStep(new URL(window.location.href).searchParams.get(STEP_PARAM));
}

/**
 * @param getContext Reads the CURRENT resume context. Called on popstate, when the
 *   caller's state has moved on from mount — so it must be a getter, not a value.
 */
export function useStepUrl(getContext: () => ResumeContext): {
  step: Step;
  setStep: (next: Step) => void;
  restore: (context: ResumeContext) => void;
} {
  const [step, setStepState] = useState<Step>("input");
  // Mirrors `step` for the callbacks, which are stable and must not close over a
  // stale render's value.
  const stepRef = useRef<Step>("input");
  const contextRef = useRef(getContext);
  useEffect(() => {
    contextRef.current = getContext;
  }, [getContext]);

  /** Move to a step and record it in history. */
  const setStep = useCallback((next: Step) => {
    if (next === stepRef.current) return;
    stepRef.current = next;
    window.history.pushState(null, "", stepUrl(next));
    setStepState(next);
  }, []);

  const apply = useCallback((next: Step) => {
    stepRef.current = next;
    setStepState(next);
  }, []);

  /**
   * Adopt the step the URL asks for, as far as `context` allows. Call once, after
   * rehydrating from storage. No-op on a URL with no step parameter.
   */
  const restore = useCallback(
    (context: ResumeContext) => {
      const requested = requestedStep();
      if (!requested) return;

      const clamped = clampStep(requested, context);
      apply(clamped);

      // Normalise: replaceState (not push — this is a correction, not a
      // navigation) whenever the canonical URL for the step we actually adopted
      // differs from the one we were given. Covers both a clamped step and a
      // redundant ?step=input, and makes a further refresh idempotent.
      const target = stepUrl(clamped);
      if (target !== currentPath()) window.history.replaceState(null, "", target);
    },
    [apply],
  );

  useEffect(() => {
    function onPopState() {
      // Re-clamp: the state behind a step can have gone away since that history
      // entry was written.
      apply(clampStep(requestedStep() ?? "input", contextRef.current()));
      // Deliberately no history write — the browser has already moved the entry,
      // and writing back would fight it.
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [apply]);

  return { step, setStep, restore };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/calculator/use-step-url.test.tsx`
Expected: PASS (12 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/calculator/use-step-url.ts lib/calculator/use-step-url.test.tsx
git commit -m "feat(calculator): mirror the active step into the URL with history state"
```

---

### Task 6: Wire the calculator up

Replaces the `estimate` state with one derived from the submitted figures, then adds the restore and persist effects.

**Files:**
- Modify: `components/Calculator.tsx` (the container component, ~lines 169-300)
- Create: `components/Calculator.test.tsx`

**Interfaces:**
- Consumes: everything produced by Tasks 1-5.
- Produces: no new exports.

- [ ] **Step 1: Write the failing test**

Create `components/Calculator.test.tsx`:

```tsx
// @vitest-environment jsdom

/**
 * Tests for the calculator's resume behaviour.
 *
 * The regressions that matter here are all silent. A step token with nothing
 * behind it renders an empty card rather than an error. A restore that re-fires
 * analytics inflates the funnel by one conversion per refresh, invisibly. And a
 * restore that lands inside PrepareReturnForm asserts four declarations the
 * subbie never made, on a form that renders perfectly.
 *
 * NOT covered (stated so the gap isn't mistaken for coverage): the visual
 * one-frame flash of the input screen before a restore lands (by design — see the
 * spec, §5), and real browser Back-button wiring (see use-step-url.test.tsx).
 */

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../test/dom-stubs";
import { Calculator } from "@/components/Calculator";
import { CookieConsentProvider } from "@/lib/consent/context";
import { setTracker, type TrackEvent } from "@/lib/analytics/track";
import { RESUME_STORAGE_KEY, type ResumeState } from "@/lib/calculator/resume";
import { getTradeById } from "@/config/trades";

const trade = getTradeById("plumber");
if (!trade) throw new Error("fixture trade missing from config/trades.ts");

const events: TrackEvent[] = [];

function stored(overrides: Partial<ResumeState> = {}): ResumeState {
  return {
    v: 1,
    slug: trade.slug,
    figures: {
      total: "42,000",
      cis: "8,400",
      materials: "",
      expenses: "3,500",
      assetPurchases: "",
      assetDisposals: "",
    },
    taxYear: "2025/26",
    showAdvanced: false,
    captured: false,
    ...overrides,
  };
}

function seed(state: ResumeState) {
  window.sessionStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify(state));
}

/** Mount at a URL, flushing the mount effects that perform the restore. */
async function mountAt(url: string, paperPostEnabled = false) {
  window.history.replaceState(null, "", url);
  await act(async () => {
    render(
      <CookieConsentProvider>
        <Calculator
          trade={trade}
          expenseRate={0.25}
          paperPostEnabled={paperPostEnabled}
        />
      </CookieConsentProvider>,
    );
  });
}

function currentUrl(): string {
  return `${window.location.pathname}${window.location.search}`;
}

beforeEach(() => {
  events.length = 0;
  setTracker({
    track: (event) => {
      events.push(event);
    },
  });
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe("Calculator resume", () => {
  it("shows the input step on a clean URL", async () => {
    await mountAt(`/${trade.slug}`);
    expect(screen.getByText("Your CIS refund estimate")).toBeDefined();
  });

  it("falls back to the input step when a step token has nothing behind it", async () => {
    // The regression this exists for: rendering `result` with no estimate shows an
    // empty card, which is strictly worse than starting over.
    await mountAt(`/${trade.slug}?step=result`);
    expect(screen.getByText("Your CIS refund estimate")).toBeDefined();
    expect(currentUrl()).toBe(`/${trade.slug}`);
  });

  it("resumes the result step with the stored figures", async () => {
    seed(stored());
    await mountAt(`/${trade.slug}?step=result`);
    expect(screen.getByText("You could be owed around")).toBeDefined();
    // The income the estimate was built from, proving the figures came back.
    expect(screen.getByText("£42,000")).toBeDefined();
  });

  it("resumes the VAT gate for a total at the threshold", async () => {
    seed(stored({ figures: { ...stored().figures, total: "120000" } }));
    await mountAt(`/${trade.slug}?step=vat`);
    expect(screen.getByText("This one needs a human")).toBeDefined();
  });

  it("lands on the declaration gate, never inside the PII form", async () => {
    seed(stored({ captured: true, leadId: "lead-1" }));
    await mountAt(`/${trade.slug}?step=prepare_return`, true);
    expect(screen.getByText("Before we prepare your return")).toBeDefined();
    expect(currentUrl()).toBe(`/${trade.slug}?step=declaration`);
  });

  it("fires no analytics on any restore", async () => {
    // One refresh must not read as another completed calculation.
    seed(stored({ captured: true, leadId: "lead-1" }));
    await mountAt(`/${trade.slug}?step=file_help`);
    expect(events).toEqual([]);
  });

  it("fires no analytics when a restore is clamped away", async () => {
    await mountAt(`/${trade.slug}?step=result`);
    expect(events).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run components/Calculator.test.tsx`
Expected: FAIL — the restore tests find the input screen where they expect the result screen (no restore wired up yet). The two "clean URL" and "falls back" cases may already pass; that's fine.

- [ ] **Step 3: Replace the estimate state with derived state**

In `components/Calculator.tsx`, add to the imports:

```ts
import { useEffect, useMemo, useRef, useState } from "react";
import {
  estimateFrom,
  type ResumeFigures,
  readResumeState,
  writeResumeState,
} from "@/lib/calculator/resume";
import { useStepUrl } from "@/lib/calculator/use-step-url";
```

Then replace the state block (currently `Calculator.tsx:193-212`) with:

```ts
  const [showAdvanced, setShowAdvanced] = useState(false);
  // The submitted figures are the single source of truth for everything downstream:
  // the estimate is DERIVED from them (below), and they're the only thing written to
  // sessionStorage for resume. null until the first successful calculate.
  const [submitted, setSubmitted] = useState<ResumeFigures | null>(null);
  const [ref, setRef] = useState<string | undefined>(undefined);
  // Anonymous session id minted once on first render (client-side). Reused for every
  // event in the calc → capture flow and stamped on the lead so anonymous `calc_done`
  // events can be joined back to the lead. Lazy initializer → runs once.
  const [sessionId] = useState(getOrCreateSessionId);
  // Set once the lead is captured; needed to bind the bank-statement upload step to it.
  const [leadId, setLeadId] = useState<string | null>(null);
  // True once a lead has been captured. Distinct from leadId, which stays null when a
  // capture returns no id (see onCaptured) — the flow still moved past capture, and a
  // restore has to know that.
  const [captured, setCaptured] = useState(false);
  // Which tax year the subbie says they're claiming for. CAPTURE-ONLY — stored on the
  // lead, never fed into the engine. Defaults to the current signed-off year.
  const [taxYear, setTaxYear] = useState<string>(TAX_YEAR);

  // Estimate and VAT gate, DERIVED from the submitted figures rather than held
  // separately. One source of truth means a restored result can't drift from a live
  // one: both go through the same estimateFrom call.
  const outcome = useMemo(
    () =>
      submitted
        ? estimateFrom(submitted, { trade: trade.id, expenseRate })
        : ({ kind: "none" } as const),
    [submitted, trade.id, expenseRate],
  );
  const estimate = outcome.kind === "estimate" ? outcome.estimate : null;
  const vatGated = outcome.kind === "vat";
  // Capital items — CAPTURE ONLY, derived from the submitted figures. They are
  // deliberately NOT inputs to the engine and never move the estimate (see
  // onCalculate); undefined = not entered.
  const assetPurchases = submitted
    ? (parseMoney(submitted.assetPurchases) ?? undefined)
    : undefined;
  const assetDisposals = submitted
    ? (parseMoney(submitted.assetDisposals) ?? undefined)
    : undefined;

  // Step state lives in the URL (see use-step-url.ts) so a refresh resumes and Back
  // walks the flow. The context is a getter: popstate reads it long after mount.
  const { step, setStep, restore } = useStepUrl(() => ({
    // The union goes straight through — the clamp decides what it supports.
    outcome,
    captured,
    hasLeadId: leadId !== null,
    paperPostEnabled: paperPostEnabled ?? false,
  }));

  // Page identity for the stored state — the town variant is a different page, so a
  // town's figures must not restore onto the canonical trade page.
  const resumeSlug = town ? `${trade.slug}/${town}` : trade.slug;
```

- [ ] **Step 4: Rewrite onCalculate to go through the shared helper**

Replace the body of `onCalculate` (currently `Calculator.tsx:235-297`) with:

```ts
  function onCalculate(values: InputValues) {
    // The submitted figures drive everything downstream — the derived estimate and
    // the persisted resume state. Capital items are among them and are recorded for
    // the accountant, but NEVER fed to the engine: capital assets have no single tax
    // treatment (AIA in-year / written-down carry-forward / no claim), so the
    // estimate is identical with or without them.
    setSubmitted(values);

    // The same call the derived `outcome` memo makes on the next render. Pure and
    // deterministic, so the figures we track and the figures we render can't disagree.
    const result = estimateFrom(values, { trade: trade.id, expenseRate });

    if (result.kind === "vat") {
      // VAT gate: at or above the registration threshold the subbie is out of scope
      // for a self-serve estimate. Record the gate hit — this segment never reaches
      // calc_done, so without its own event we'd have no visibility of (likely
      // high-value) VAT-registered subbies.
      track(
        "calc_vat_gate",
        {
          product: trade.id,
          source: trade.slug,
          town,
          total: parseMoney(values.total) ?? 0,
        },
        { sessionId },
      );
      setStep("vat");
      return;
    }

    // Unreachable: inputSchema already rejected a blank, unparseable or non-positive
    // total. Present so the outcome narrows to the estimate branch below.
    if (result.kind === "none") return;

    setStep("result");

    track(
      "calc_done",
      {
        product: trade.id,
        source: trade.slug,
        town,
        total: result.estimate.breakdown.totalPaidBeforeDeductions,
        cisDeducted: result.estimate.breakdown.cisDeducted,
        materials: result.estimate.breakdown.materials,
        expenses: result.estimate.breakdown.expenses,
        low: result.estimate.low,
        central: result.estimate.central,
        high: result.estimate.high,
        noRefundDue: result.estimate.noRefundDue,
        // Whether materials/expenses/CIS were user-entered or defaulted, so a £0
        // materials or trade-average expense is interpretable in analytics.
        expensesWereDefaulted: result.estimate.expensesWereDefaulted,
        cisWasDefaulted: result.estimate.cisWasDefaulted,
      },
      // Anonymous — no leadId yet; the session id ties this to a later capture.
      { sessionId },
    );
  }
```

- [ ] **Step 5: Add the restore and persist effects**

Immediately after the existing `?ref=` effect (`Calculator.tsx:229-233`), add:

```ts
  // Restore the journey after a reload. Runs in an effect, NOT a lazy state
  // initialiser: the server renders this page and can see ?step=, but it can't see
  // sessionStorage, so it can't know whether the step is restorable — rendering
  // anything but "input" server-side would risk a hydration mismatch. The cost is
  // one frame of the input screen, accepted because the widget sits below the fold.
  //
  // Fires NO analytics: events record what a subbie did, not what we re-rendered.
  const restored = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: deliberately a run-once mount effect — the `restored` guard, not the dependency list, is what keeps a later render from re-restoring over the subbie's live state.
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;

    const stored = readResumeState(resumeSlug);
    if (stored) {
      setSubmitted(stored.figures);
      setTaxYear(stored.taxYear);
      setShowAdvanced(stored.showAdvanced);
      setCaptured(stored.captured);
      if (stored.leadId) setLeadId(stored.leadId);
      // So "Edit my numbers" shows what they actually typed, not empty fields.
      form.reset(stored.figures);
    }

    // Built from what we just read, not from render-time state — those setters
    // haven't landed yet. `restore` no-ops when the URL carries no step, and
    // normalises the URL when it carries one we can't honour.
    const rebuilt = stored
      ? estimateFrom(stored.figures, { trade: trade.id, expenseRate })
      : ({ kind: "none" } as const);
    restore({
      outcome: rebuilt,
      captured: stored?.captured ?? false,
      hasLeadId: Boolean(stored?.leadId),
      paperPostEnabled: paperPostEnabled ?? false,
    });
  }, []);

  // Mirror the resumable slice into sessionStorage. Only the SUBMITTED figures (never
  // live keystrokes) and never any PII — the allow-list lives in resume.ts.
  useEffect(() => {
    if (!submitted) return;
    writeResumeState({
      v: 1,
      slug: resumeSlug,
      figures: submitted,
      taxYear,
      showAdvanced,
      captured,
      leadId: leadId ?? undefined,
    });
  }, [resumeSlug, submitted, taxYear, showAdvanced, captured, leadId]);
```

- [ ] **Step 6: Record the capture in state**

In the `CaptureForm` block (currently `Calculator.tsx:340-345`), replace the `onCaptured` handler with:

```tsx
          onCaptured={(id) => {
            // `captured` is what a restore reads: the flow moved past capture even
            // when no id came back.
            setCaptured(true);
            setLeadId(id || null);
            // Continue into the concierge bank-statement upload step; if we somehow
            // got no lead id back, skip straight to done (the upload can't be bound).
            setStep(id ? "upload" : "done");
          }}
```

- [ ] **Step 7: Run the tests**

Run: `npx vitest run components/Calculator.test.tsx lib/calculator`
Expected: PASS.

If a child component (`StatementUploadForm`, `DeclarationGate`, `PrepareReturnForm`, `FileHelpIntro`, `HmrcBoxGuide`) drags an unresolvable module into the jsdom run, mock that one child with `vi.mock` and say in the mock's comment which screen it stands in for — do not weaken the assertions.

- [ ] **Step 8: Verify the whole suite and the types**

Run: `npm test && npm run typecheck && npm run lint`
Expected: all pass. `typecheck` is what proves `setEstimate` has no leftover callers and the derived `estimate` still satisfies every child's props.

- [ ] **Step 9: Commit**

```bash
git add components/Calculator.tsx components/Calculator.test.tsx
git commit -m "feat(calculator): resume the journey from the URL after a reload"
```

---

### Task 7: Companion documentation

The published cookie policy and the repo's trap ledger.

**Files:**
- Modify: `app/cookie-policy/page.tsx:80-87` (the strictly-necessary paragraph)
- Modify: `CLAUDE.md` (append one Corrections & gotchas entry)

- [ ] **Step 1: Extend the strictly-necessary paragraph**

In `app/cookie-policy/page.tsx`, the strictly-necessary paragraph currently ends with the sentence about `quibo_consent`. Append one sentence inside that same `<p>`:

```tsx
            It also includes a copy of the figures you type into the calculator,
            which we keep in your browser&apos;s session storage so that reloading
            the page doesn&apos;t lose your progress. That copy never leaves your
            device and is cleared when you close the tab.
```

> **Amended after review (human ruling).** This task's first draft read "the figures you type into the calculator, which stay in your own browser for the session … and they are never sent to advertisers." Two of those clauses verify against the code, but the subject does not: `calc_done` sends `total`, `cisDeducted`, `materials`, `expenses` and the low/central/high range through `track()` to `/api/events`, persisted in the server-only `events` table. So "the figures … stay in your own browser" reads as an assurance they never leave the device, which is false — a published policy claim that overstates the code is worse than no claim. The wording above fixes it by making the subject *the stored copy*, which genuinely never leaves. The analytics transmission is pre-existing and untouched by this branch.

- [ ] **Step 2: Append the ledger entry**

Add to the end of the **Corrections & gotchas** list in `CLAUDE.md`:

```markdown
- **Making the calculator's step restorable from the URL without clamping `prepare_return` back to the declaration gate** — [PrepareReturnForm](components/file-help/PrepareReturnForm.tsx) hard-codes all four declaration confirmations to `true`, and says why in a comment: "the calculator only reaches this form via DeclarationGate's onConfirmed, which requires all four ticked." That invariant was true while `step` lived only in `useState`. Put the step in the URL and `?step=prepare_return` mounts the form directly, so the client asserts four statements the subbie never made — and [app/api/prepared-return/route.ts](app/api/prepared-return/route.ts), the "authoritative gate", can't catch it: it re-validates the declaration's *version and completeness*, which is all still perfectly satisfied by a hard-coded `true`. The output is a signed-looking return whose declaration nobody made, and nothing renders wrong. `clampStep` in [lib/calculator/resume.ts](lib/calculator/resume.ts) therefore NEVER returns `prepare_return` — a restore lands on `declaration` and asks again — with a test asserting that across every context. The general rule: before making any step deep-linkable, check what each screen assumes about *how it was reached*, because a URL satisfies none of it.
```

- [ ] **Step 3: Verify**

Run: `npm run lint && npm run typecheck`
Expected: pass. (`npm test` is unaffected — no test reads either file.)

- [ ] **Step 4: Commit**

```bash
git add app/cookie-policy/page.tsx CLAUDE.md
git commit -m "docs(calculator): disclose session storage of typed figures and log the deep-link trap"
```

---

### Task 8: Ship it

- [ ] **Step 1: Run the full pre-PR gauntlet**

```bash
npm test && npm run typecheck && npm run lint && npm run build
```
Expected: all four pass. `npm run build` matters here — this task adds a client hook to a component rendered by two dynamic routes.

- [ ] **Step 2: Manual check of the two things tests can't prove**

Run `npm run dev`, open a trade page, and confirm by hand:

1. Enter a figure → the URL gains `?step=result`. Refresh → the result screen comes back with the same figures. Press Back → the input form, with the figures still in the fields.
2. The one-frame input flash on refresh is not objectionable (spec §5 accepted it; this is the check that it was the right call).

- [ ] **Step 3: Push and open the PR**

```bash
git push -u origin feature/calculator-step-in-url
gh pr create --draft --base develop \
  --title "feat(calculator): resume the journey from the URL after a reload" \
  --body "$(cat <<'EOF'
Persists the calculator's active step in the URL so a refresh — or the Back
button — resumes in place instead of dropping the subbie on an empty form.

Spec: docs/superpowers/specs/2026-08-03-calculator-step-in-url-design.md

The URL carries only a coarse step token. The figures stay in sessionStorage,
because `fbq` sends the full document URL in its PageView payload and
app/cookie-policy/page.tsx promises Meta never receives income, CIS deductions
or a refund estimate — a `?total=` would have falsified published copy silently.

One pure `clampStep` decides what a restored session may show. It is idempotent,
its output is always a step the live flow could have reached, and it NEVER
returns `prepare_return`: PrepareReturnForm hard-codes all four declaration
confirmations to `true` on the strength of having been reached through
DeclarationGate, so a restore lands on the gate and asks again.

A restore fires no analytics, so a refresh can't inflate the funnel.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

- [ ] **Step 4: Mark the Things task done**

The task is `Persist the calculator's current step in the URL` (uuid `J6VHDCioDJva2mZ3R1QfmQ`) in the **Self-filing engine** project. Complete it only once the PR is merged, not when it's opened.

---

## Self-Review

**Spec coverage.** §1 behaviour contract → Tasks 5 and 6 (URL writes, restore, Back) plus the manual check in Task 8. §2 clamp → Task 4, including both properties. §3 storage → Tasks 2 and 3 (allow-list, slug scoping, strings-not-estimate, self-healing reads). §4 modules → Tasks 1, 2/3/4, 5. §5 hydration → Task 6 Step 5's effect and its comment. §6 invariants → the no-analytics tests in Task 6, the never-`prepare_return` test in Task 4, and the URL-content constraint enforced by `stepUrl` only ever writing a step token. §7 tests → Tasks 1-6. §8 companion changes → Task 7. No gaps.

**Placeholders.** None: every code step carries the real code, and every test step names the command and the expected result.

**Type consistency.** `ResumeFigures` / `ResumeState` / `ResumeContext` / `EstimateOutcome` are defined in Task 2-4 and used with those exact names in Tasks 5-6. `clampStep(requested, ctx)`, `estimateFrom(figures, opts)`, `readResumeState(slug)`, `writeResumeState(state)`, `parseStep(raw)`, `useStepUrl(getContext)` keep one signature throughout. `ResumeFigures` is structurally identical to `InputValues` in `Calculator.tsx` (the same six string fields), which is what lets Task 6 pass `values` straight into `estimateFrom` and `form.reset(stored.figures)`.

**One deliberate scope call worth flagging at review:** Task 6 removes the `estimate`, `assetPurchases` and `assetDisposals` state in favour of deriving all three from `submitted`. That is slightly more than the minimum edit, and it is the reason the restore path is short — restoring one field instead of four, with no chance of the derived values disagreeing with the figures they came from.
