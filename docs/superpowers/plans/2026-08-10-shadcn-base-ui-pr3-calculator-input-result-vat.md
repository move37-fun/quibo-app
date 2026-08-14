# PR 3 — Calculator steps: `input`, `result`, `vat`

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps
> use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract the first three calculator steps out of the 1,266-line
`components/Calculator.tsx` into `components/calculator/steps/`, and bring them onto the
primitives PR 1 built — `lg` sizes instead of `h-11` patches, `Field`/`FieldSet` instead
of hand-rolled label and section markup.

**Architecture:** The container keeps every piece of state, every analytics call and
every `setStep` — the extracted files are presentational and receive exactly the props
they already receive today. The one genuinely shared thing that has to move first is
`inputSchema`/`InputValues`: the step components need that type, and importing it from
the container would be a cycle, so it goes to `lib/calculator/` alongside the other
pure calculator modules.

**Tech Stack:** Next.js 16 (App Router, React 19), TypeScript strict, Tailwind v4,
shadcn/ui `base-nova` on Base UI, react-hook-form 7.80 + zod, Vitest +
`@testing-library/react` (`fireEvent` only — no `user-event` in this repo), Biome.

---

## Global Constraints

From [the design spec](../specs/2026-08-10-shadcn-base-ui-customer-flow-design.md).
Every task's requirements implicitly include this section.

- **Presentational only.** No tax figure, band, rate, threshold or engine call changes.
  `calculateRefund` is not touched, and neither is any figure it reads.
- **No analytics change.** `calc_done`, `calc_vat_gate` and `lead_captured` keep firing
  from exactly where they fire now — the container. An extracted step must not gain a
  `track()` call. `lib/calculator/resume.test.ts` and `Calculator.test.tsx` both assert
  that a *restore* fires nothing; that must stay true.
- **`clampStep` never returns `prepare_return`.** Untouched.
  `lib/calculator/clamp-step.test.ts` and `lib/calculator/use-step-url.test.tsx` must
  stay green.
- **The VAT gate stays a hard stop.** `step === "vat"` renders no refund range and makes
  no engine call. It is reachable at *or above* `VAT_REGISTRATION_THRESHOLD`.
- **The estimate is always a RANGE with its disclaimer.** `ResultStep` must keep
  rendering `estimate.disclaimer`, the low–high pair, and every existing caveat
  paragraph — the defaulted-expenses note, the "no other personal circumstances" note,
  the wrong-tax-year note, and the assets note. **A caveat silently dropped during a
  move is the failure mode this PR is most exposed to.**
- Extracted files are **pure moves plus the stated polish** — each committed separately
  from behaviour change so a reviewer can read a move as a move.
- Style on semantic tokens and `cn()`. Base UI polymorphism uses `render`, not `asChild`.
  No Radix (`test/no-radix.test.ts`).
- Per-PR verification: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`.
- **A fresh worktree needs `npm ci` before `next build`.**
- **Do not run `npm run cf-typegen`.**

## Three deliberate deviations from the spec

Recorded here rather than silently taken. The first two carry forward from PR 2.

1. **§5 lists `Item` for "result and summary rows"; the result breakdown keeps its
   `<dl>`.** The breakdown is seven label→figure pairs rendered as `<dl>/<dt>/<dd>`,
   which is the semantically correct element for a definition list. The registry's
   `Item` is a `div` container built for list rows with media, title, description and
   actions. Swapping would **lose** semantics a screen reader uses, in exchange for
   looking more like the registry. `Item` earns its place in PR 4's `done` step, which
   genuinely is a list of actions.
2. **§5 lists `Empty`; this PR uses none.** The VAT gate is a *blocked* state with a
   heading, an explanation and an action — not an empty one, same reasoning as PR 2.
3. **`MoneyField` goes to `components/calculator/fields/`, not `steps/`.** It is a
   field, not a step, and this mirrors `components/file-help/fields/` from PRs 1–2.

## File Structure

| File | Responsibility |
| --- | --- |
| **Create** `lib/calculator/input-schema.ts` | `inputSchema` + `InputValues`. Pure zod, no React — moved out of the container so step components can type against it without a cycle. |
| **Create** `components/calculator/fields/MoneyField.tsx` | One labelled money input bound to react-hook-form, at the `lg` size. |
| **Create** `components/calculator/steps/VatGateStep.tsx` | The `vat` step. |
| **Create** `components/calculator/steps/ResultStep.tsx` | The `result` step, with its local `Row`. |
| **Create** `components/calculator/steps/InputStep.tsx` | The `input` step. |
| **Create** `components/calculator/steps/InputStep.test.tsx` | The polish this PR adds: labelled tax-year select, the advanced disclosure, `lg` sizing. |
| **Modify** `components/Calculator.tsx` | Delete the five moved components, import them, re-export nothing. |
| **Modify** `components/ui/size-scale.test.tsx` | One assertion for the inline `subtle-link` shape. |

**What stays in `Calculator.tsx`:** all state, `onCalculate`, the analytics calls, the
resume/step-URL wiring, and the `capture` / `upload` / `done` / `file_help` /
`box_guide` / `declaration` / `prepare_return` branches (PR 4's scope).

---

### Task 1: Move the input schema to `lib/calculator/`

Nothing else can be extracted until `InputValues` lives somewhere both the container and
the steps can import.

**Files:**
- Create: `lib/calculator/input-schema.ts`
- Modify: `components/Calculator.tsx:70-107` (delete), imports

**Interfaces:**
- Produces: `inputSchema` (a `z.ZodEffects`-wrapped object) and
  `type InputValues = z.infer<typeof inputSchema>`. Tasks 2 and 5 import both.

- [ ] **Step 1: Read the current schema before moving it**

```bash
sed -n '56,108p' components/Calculator.tsx
```

It is a `z.object({...}).superRefine(...)` over six money strings plus its
`VAT_REGISTRATION_THRESHOLD` check. **Move it verbatim** — including every comment and
the `parseMoney` import it depends on. Do not "tidy" it: the threshold comparison is a
regulated boundary and this task is a move.

- [ ] **Step 2: Create the module**

Create `lib/calculator/input-schema.ts` with the moved `inputSchema` and:

```ts
/** The calculator's first-screen values. All six are money STRINGS as typed. */
export type InputValues = z.infer<typeof inputSchema>;
```

Give the file a header comment saying why it is here:

```ts
/**
 * The calculator input form's schema, in lib/ rather than beside the component because
 * both the container (components/Calculator.tsx) and the extracted input step
 * (components/calculator/steps/InputStep.tsx) need `InputValues`, and importing it from
 * the container would be a cycle. Pure zod — no React, no rendering.
 */
```

- [ ] **Step 3: Update the container**

Delete lines 70-107 of `components/Calculator.tsx` and import instead:

```tsx
import {
  inputSchema,
  type InputValues,
} from "@/lib/calculator/input-schema";
```

Remove any import the deletion orphaned (`parseMoney` may still be used elsewhere in the
container — check before deleting it).

- [ ] **Step 4: Verify**

```bash
npx vitest run components/Calculator.test.tsx lib/calculator
npm run typecheck
```

Expected: PASS, no type errors. This is a pure move; a failure here means something was
changed rather than moved.

- [ ] **Step 5: Commit**

```bash
git add lib/calculator/input-schema.ts components/Calculator.tsx
git commit -m "refactor(calculator): move the input schema into lib/calculator"
```

---

### Task 2: Extract `MoneyField` and put it on the `lg` scale

Six call sites today, five of them patching `inputClassName="h-11"` and one
`"h-12 text-lg md:text-lg"`.

**Files:**
- Create: `components/calculator/fields/MoneyField.tsx`
- Modify: `components/Calculator.tsx:1212-1257` (delete)

**Interfaces:**
- Consumes: `InputValues` (Task 1), `Input`, the `Form*` primitives.
- Produces:
  ```ts
  function MoneyField(props: {
    control: Control<InputValues>;
    name: keyof InputValues;
    label: string;
    hint?: string;
    placeholder: string;
    itemClassName?: string;
    inputClassName?: string;
    autoFocus?: boolean;
    /** `lg` is the flow default; `hero` is the single first-screen figure. */
    scale?: "lg" | "hero";
  }): React.JSX.Element;
  ```

- [ ] **Step 1: Create the moved component**

Create `components/calculator/fields/MoneyField.tsx`. Move the body verbatim from
`Calculator.tsx:1212-1257`, then make two changes:

```tsx
          <FormControl>
            <Input
              inputMode="decimal"
              autoFocus={autoFocus}
              placeholder={placeholder}
              size="lg"
              // The first screen's single figure is deliberately larger than the rest
              // of the flow — it is the one number the whole estimate turns on. `lg`
              // is h-11/text-base; this is the one call site that goes beyond it, so
              // it stays a className rather than becoming a fourth size nobody else
              // would use.
              className={cn(scale === "hero" && "h-12 text-lg", inputClassName)}
              {...field}
            />
          </FormControl>
```

Keep the existing `FormLabel` markup exactly as it is — the label/hint baseline row is
deliberate and is not the `h-11` problem this PR fixes.

- [ ] **Step 2: Delete the inline copy and rewire**

Delete `Calculator.tsx:1212-1257`, add
`import { MoneyField } from "@/components/calculator/fields/MoneyField";`, and at the six
call sites replace `inputClassName="h-11"` with nothing (the `lg` default now covers it)
and the hero's `inputClassName="h-12 text-lg md:text-lg"` with `scale="hero"`.

- [ ] **Step 3: Verify**

```bash
npx vitest run components/Calculator.test.tsx
npm run typecheck
```

Expected: PASS. `Calculator.test.tsx` fills these fields by label, so a broken label
wiring fails here.

- [ ] **Step 4: Commit**

```bash
git add components/calculator/fields/MoneyField.tsx components/Calculator.tsx
git commit -m "refactor(calculator): extract MoneyField onto the lg size scale"
```

---

### Task 3: Extract `VatGateStep`

The smallest of the three, and a pure move — do it first of the steps so the pattern is
established on the file with the least to get wrong.

**Files:**
- Create: `components/calculator/steps/VatGateStep.tsx`
- Modify: `components/Calculator.tsx:876-911` (delete), `:412` (call site)

**Interfaces:**
- Produces: `function VatGateStep({ onEdit }: { onEdit: () => void })`.

- [ ] **Step 1: Move it**

Create `components/calculator/steps/VatGateStep.tsx` with the body of `VatGateView`
verbatim, renamed to `VatGateStep`, keeping its `VAT_REGISTRATION_THRESHOLD` import and
**both** its section comments — the "out of scope for a self-serve estimate" banner
comment and the "No engine call, no calc_done event" note. That second comment is the
only place the no-analytics invariant is written down at the component level.

- [ ] **Step 2: Rewire**

Delete `Calculator.tsx:876-911`; change the call site at `:412` to
`{step === "vat" && <VatGateStep onEdit={() => setStep("input")} />}` and add the import.

- [ ] **Step 3: Verify**

```bash
npx vitest run components/Calculator.test.tsx -t "VAT"
```

Expected: PASS — `resumes the VAT gate for a total at the threshold` is the covering
test.

- [ ] **Step 4: Commit**

```bash
git add components/calculator/steps/VatGateStep.tsx components/Calculator.tsx
git commit -m "refactor(calculator): extract the VAT gate step"
```

---

### Task 4: Extract `ResultStep`

**Files:**
- Create: `components/calculator/steps/ResultStep.tsx`
- Modify: `components/Calculator.tsx:719-874` (delete), `:1259-1266` (delete `Row`),
  `:399-410` (call site)

**Interfaces:**
- Consumes: `RefundEstimate`, `Trade`, `formatGBP`, `multiYearBandFor`,
  `shouldShowLowFigureNudge`, `TAX_YEAR`.
- Produces:
  ```ts
  function ResultStep(props: {
    estimate: RefundEstimate;
    trade: Trade;
    taxYear: string;
    assetsEntered: boolean;
    onEdit: () => void;
    onWantExact: () => void;
  }): React.JSX.Element;
  ```

- [ ] **Step 1: Write the failing test**

Create `components/calculator/steps/ResultStep.test.tsx`. This is the guard against the
caveat-dropping failure mode named in Global Constraints:

```tsx
// @vitest-environment jsdom

/**
 * The result screen is mostly caveats, and a caveat silently dropped during a file move
 * looks like nothing at all — the figure still renders, the tests still pass, and the
 * estimate quietly stops saying what it does not account for. These assert the ones
 * that are conditional, because an unconditional paragraph is at least visible on any
 * render.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../../test/dom-stubs";
import { ResultStep } from "@/components/calculator/steps/ResultStep";
import { TAX_YEAR } from "@/config/tax-rates";
import { getTradeById } from "@/config/trades";
import type { RefundEstimate } from "@/lib/engine/types";

const trade = getTradeById("plumber");

function estimateWith(over: Partial<RefundEstimate> = {}): RefundEstimate {
  return {
    low: 1800,
    central: 2100,
    high: 2400,
    noRefundDue: false,
    disclaimer: "Estimate — confirm before you file.",
    expensesWereDefaulted: false,
    cisWasDefaulted: false,
    breakdown: {
      totalPaidBeforeDeductions: 42000,
      materials: 0,
      expenses: 9000,
      profit: 33000,
      taxDue: 6300,
      cisDeducted: 8400,
      refund: 2100,
    },
    ...over,
  } as RefundEstimate;
}

function renderResult(over: Partial<RefundEstimate> = {}, props = {}) {
  return render(
    <ResultStep
      estimate={estimateWith(over)}
      trade={trade}
      taxYear={TAX_YEAR}
      assetsEntered={false}
      onEdit={() => {}}
      onWantExact={() => {}}
      {...props}
    />,
  );
}

afterEach(cleanup);

describe("ResultStep", () => {
  it("shows the range and its disclaimer, never a single figure", () => {
    renderResult();
    expect(screen.getByText(/Estimate — confirm before you file\./)).toBeTruthy();
    expect(screen.getByText(/£1,800/)).toBeTruthy();
    expect(screen.getByText(/£2,400/)).toBeTruthy();
  });

  it("says so when the expenses or CIS figures were defaulted", () => {
    renderResult({ expensesWereDefaulted: true, cisWasDefaulted: true });
    expect(screen.getByText(/average/i)).toBeTruthy();
    expect(screen.getByText(/standard 20%/i)).toBeTruthy();
  });

  it("caveats a claim year the engine does not hold rates for", () => {
    // The engine only carries signed-off current-year rates; an earlier claim year is
    // estimated on those as a guide and the screen has to say so.
    renderResult({}, { taxYear: "2022/23" });
    expect(screen.getByText(/current-year/i)).toBeTruthy();
  });

  it("says assets are recorded but not counted", () => {
    renderResult({}, { assetsEntered: true });
    expect(screen.getByText(/not reflected in this estimate/i)).toBeTruthy();
  });

  it("states the no-refund case without hiding the breakdown", () => {
    renderResult({ noRefundDue: true });
    expect(screen.getByText(/No refund showing on these figures/i)).toBeTruthy();
    expect(screen.getByText("Taxable profit")).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run components/calculator/steps/ResultStep.test.tsx
```

Expected: FAIL — `Failed to resolve import "@/components/calculator/steps/ResultStep"`.

- [ ] **Step 3: Move `ResultView` → `ResultStep`**

Create the file with the body of `Calculator.tsx:723-874` verbatim, renamed, and move
`Row` (`:1259-1266`) into the same file as a local, non-exported helper directly below
it — it is eight lines and has exactly one consumer.

Keep the `<dl>/<dt>/<dd>` markup exactly as it is. See deviation 1: this is the correct
element for a definition list of figures and `Item` would be a semantic downgrade.

- [ ] **Step 4: Rewire the call site**

Delete `Calculator.tsx:719-874` and `:1259-1266`; rename the element at `:400` from
`<ResultView` to `<ResultStep` and add the import.

- [ ] **Step 5: Verify**

```bash
npx vitest run components/calculator components/Calculator.test.tsx
npm run typecheck
```

Expected: PASS, 5/5 new plus the container's suite.

- [ ] **Step 6: Commit**

```bash
git add components/calculator/steps/ResultStep.tsx components/calculator/steps/ResultStep.test.tsx components/Calculator.tsx
git commit -m "refactor(calculator): extract the result step with its caveats pinned"
```

---

### Task 5: Extract `InputStep`, and give it the primitives

The only task with real polish in it.

**Files:**
- Create: `components/calculator/steps/InputStep.tsx`
- Create: `components/calculator/steps/InputStep.test.tsx`
- Modify: `components/Calculator.tsx:586-717` (delete), `:387-397` (call site)
- Modify: `components/ui/size-scale.test.tsx`

**Interfaces:**
- Consumes: `InputValues` (Task 1), `MoneyField` (Task 2), `TAX_YEAR_OPTIONS` from
  `@/config/tax-rates`, `Field`/`FieldLabel`/`FieldSet`/`FieldLegend`/`FieldGroup`.
- Produces: `function InputStep(props)` with the same seven props `InputForm` takes today.

- [ ] **Step 1: Write the failing test**

Create `components/calculator/steps/InputStep.test.tsx`:

```tsx
// @vitest-environment jsdom

/**
 * The first screen. The tax-year select used to be a bare <label> + Select outside
 * react-hook-form with an `h-11` patch; the "know your numbers" block was an anonymous
 * div. These assert the primitives that replaced them, and that the advanced fields
 * stay hidden until asked for — the screen's whole premise is "just one figure".
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import "../../../test/dom-stubs";
import { InputStep } from "@/components/calculator/steps/InputStep";
import { getTradeById } from "@/config/trades";
import { TAX_YEAR } from "@/config/tax-rates";
import type { InputValues } from "@/lib/calculator/input-schema";

function Harness() {
  const form = useForm<InputValues>({
    defaultValues: {
      total: "",
      cis: "",
      materials: "",
      expenses: "",
      assetPurchases: "",
      assetDisposals: "",
    },
  });
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [taxYear, setTaxYear] = useState(TAX_YEAR);
  return (
    <InputStep
      form={form}
      onSubmit={() => {}}
      showAdvanced={showAdvanced}
      setShowAdvanced={setShowAdvanced}
      trade={getTradeById("plumber")}
      taxYear={taxYear}
      onTaxYearChange={setTaxYear}
    />
  );
}

afterEach(cleanup);

describe("InputStep", () => {
  it("labels the tax-year select through the field primitives", () => {
    render(<Harness />);
    const label = screen.getByText(/which tax year/i, { selector: "label" });
    expect(label.getAttribute("for")).toBeTruthy();
  });

  it("keeps the advanced figures hidden until asked for", () => {
    // "Just one figure to start" is the screen's promise; the optional fields are a
    // disclosure, not a form to fill in.
    render(<Harness />);
    expect(screen.queryByText(/CIS tax already deducted/i)).toBe(null);
    fireEvent.click(screen.getByRole("button", { name: /know your numbers/i }));
    expect(screen.getByText(/CIS tax already deducted/i)).toBeTruthy();
  });

  it("groups the optional figures under a named section", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: /know your numbers/i }));
    expect(
      screen.getByText(/your own figures/i, { selector: "legend" }),
    ).toBeTruthy();
  });

  it("sizes the money fields for the flow, not base-nova's dense default", () => {
    render(<Harness />);
    const total = screen.getByPlaceholderText("e.g. 42,000");
    expect(total.getAttribute("data-size")).toBe("lg");
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run components/calculator/steps/InputStep.test.tsx
```

Expected: FAIL — unresolved import.

- [ ] **Step 3: Create `InputStep` with the polish**

Move `Calculator.tsx:586-717` verbatim, rename to `InputStep`, then apply exactly three
changes.

**(a) The tax-year select** — replace the hand-rolled `<div className="mt-4 grid
gap-1.5"><label htmlFor="tax-year">` block with the field primitives. It stays **outside**
react-hook-form (it is lifted container state and never touches the calculation), so it
uses `Field`/`FieldLabel` directly rather than `FormField`:

```tsx
        {/* Capture-only tax-year selector. Held as lifted state on the container and
            stored on the lead — it never changes the estimate (see onCalculate /
            calculateRefund, which always use the signed-off current-year rates). Kept
            out of react-hook-form / inputSchema, which are money-string specific, so
            this uses Field/FieldLabel directly rather than the Form* bridge. */}
        <Field className="mt-4">
          <FieldLabel htmlFor="tax-year">
            Which tax year are you claiming for?
          </FieldLabel>
          <Select
            value={taxYear}
            onValueChange={(value) => onTaxYearChange(value ?? "")}
          >
            <SelectTrigger id="tax-year" size="lg" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TAX_YEAR_OPTIONS.map((year) => (
                <SelectItem key={year} value={year}>
                  {year}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
```

**(b) The disclosure toggle** — the last raw `linkClass` string in the calculator:

```tsx
        {/* `w-auto` cancels the `block` size's `w-full`: this toggle hugs its text and
            sits left under the field, unlike the full-width secondary actions the size
            was promoted for. One call site, so it overrides rather than earning a
            fourth size. */}
        <Button
          type="button"
          variant="subtle-link"
          size="block"
          onClick={() => setShowAdvanced(!showAdvanced)}
          className="mt-3 w-auto"
        >
          {showAdvanced ? "Hide" : "Know your numbers? Add them"}
        </Button>
```

**(c) The advanced block** — give it a legend instead of an anonymous div:

```tsx
        {showAdvanced && (
          <FieldSet className="mt-3">
            <FieldLegend>Your own figures</FieldLegend>
            <FieldDescription>
              All optional. Anything you leave blank we estimate from {trade.name}{" "}
              averages.
            </FieldDescription>
            <FieldGroup>
              {/* …the five MoneyFields, unchanged apart from the dropped
                  inputClassName="h-11" from Task 2… */}
            </FieldGroup>
          </FieldSet>
        )}
```

Keep the capital-items comment above the `assetPurchases` field verbatim — it records
why those figures are captured but not used.

- [ ] **Step 4: Rewire the call site**

Delete `Calculator.tsx:586-717`; rename `<InputForm` at `:388` to `<InputStep` and add
the import.

- [ ] **Step 5: Add the inline-link assertion**

In `components/ui/size-scale.test.tsx`, inside `describe("the cta Button size")`:

```tsx
  it("lets a block action hug its text when the layout needs it", () => {
    // The calculator's "know your numbers" disclosure is a subtle link that sits left
    // under a field rather than spanning the card.
    render(
      <Button variant="subtle-link" size="block" className="w-auto">
        Know your numbers?
      </Button>,
    );
    const cls = screen.getByRole("button", { name: "Know your numbers?" }).className;
    expect(cls).toContain("w-auto");
    // twMerge must have dropped the size's w-full, or the override is cosmetic only.
    expect(cls).not.toContain("w-full");
  });
```

- [ ] **Step 6: Verify**

```bash
npx vitest run components/calculator components/Calculator.test.tsx components/ui/size-scale.test.tsx
npm run typecheck
npx biome check .
```

Expected: PASS throughout. Biome's `noUnusedImports` is what catches an import the
extraction orphaned in the container — expect several (`Select*`, `Input`, `Control`,
the `Form*` family) and remove exactly the ones it names.

- [ ] **Step 7: Commit**

```bash
git add components/calculator components/Calculator.tsx components/ui/size-scale.test.tsx
git commit -m "feat(calculator): extract the input step onto the field primitives"
```

---

### Task 6: Whole-branch verification and the PR

- [ ] **Step 1: Confirm nothing behavioural moved**

The extraction must not have moved an analytics call or an engine call into a step:

```bash
grep -rn "track(\|calculateRefund(" components/calculator/
```

Expected: **no output**. Both belong to the container. If either appears, stop — that is
a behaviour change wearing a refactor's clothes.

- [ ] **Step 2: Confirm the size patches are gone from this PR's surface**

```bash
grep -rn "h-11" components/calculator/ components/Calculator.tsx
```

Expected: no output from `components/calculator/`. `Calculator.tsx` may still show
`h-11` inside the `capture` / `upload` branches — those are PR 4's, and the repo-wide
guard test lands in PR 5.

- [ ] **Step 3: Install and run the full gate**

```bash
npm ci
npm test && npm run typecheck && npm run lint && npm run build
```

Expected: all four clean, output pristine.

- [ ] **Step 4: Open the PR**

Conventional-Commit title, since it becomes the squashed commit:

```
feat(calculator): extract the input, result and VAT steps onto the field primitives
```

The description should name the three spec deviations, the line count moved out of
`Calculator.tsx`, and that `ResultStep`'s tests exist specifically to pin the caveats
against a silent drop.

---

## Self-review notes

- **Spec coverage.** §9's PR 3 row is "Calculator steps: `input`, `result`, `vat`" —
  Tasks 3, 4, 5. §6's `components/calculator/steps/` — Tasks 3–5, with `CaptureStep`
  and `DoneStep` explicitly left to PR 4. §3.2's "every `h-11` becomes `size="lg"`" —
  Tasks 2 and 5. §5 section rhythm — Task 5(c); `Item`/`Empty` — deviations 1 and 2.
- **Type consistency.** `InputValues` is defined once (Task 1) and imported by Tasks 2
  and 5. `MoneyField`'s `scale` prop is `"lg" | "hero"` in both its definition and its
  six call sites.
- **`Field` vs `FormItem`.** The tax-year select uses `Field` directly because it is not
  a react-hook-form field. `FormItem` would work but would need a `FormField` wrapper
  around state that deliberately is not in the form — `Field` is the honest primitive
  here, and `FieldLabel` still needs its explicit `htmlFor` since there is no
  `useFormField` context to derive an id from.
- **`SelectTrigger` already has a `size` prop** (`"sm" | "default" | "lg"` after PR 1),
  so `size="lg"` there is the real API, not a className override.
- **The hero money field keeps a className.** `lg` is `h-11`/`text-base`; the first
  screen's single figure is `h-12`/`text-lg`. One call site in the whole app wants it,
  so it stays an override rather than becoming a fourth size — recorded in the
  component so the next reader does not "fix" it.
