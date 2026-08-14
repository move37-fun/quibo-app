# PR 2 — the rest of `PrepareReturnForm`, and the declaration gate

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps
> use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish bringing `components/file-help/PrepareReturnForm.tsx` up to the
`base-nova` standard — every text input gets a real label inside a named `FieldSet`
section instead of a placeholder in an anonymous grid — and give
`components/declaration/DeclarationGate.tsx` the same treatment.

**Architecture:** PR 1 built the primitives (`field`, `lg` input size, `cta`/`block`
button sizes, `subtle-link`, `ChoiceRow`) and used them on the eleven Yes/No questions.
This PR spends them on the remaining ~16 controls. Twelve near-identical 18-line
`FormField` blocks collapse into one `TextField` wrapper; the four bare
`<div className="mt-6"><h3>…` section headers become `FieldSet` / `FieldLegend` /
`FieldDescription`; the two ad-hoc `<p className="text-destructive …">` server-error
paragraphs become the `FieldError` primitive; the submit buttons gain a `Spinner`.

**Tech Stack:** Next.js 16 (App Router, React 19), TypeScript strict, Tailwind v4,
shadcn/ui `base-nova` on Base UI (`@base-ui/react`), react-hook-form 7.80 + zod,
Vitest + `@testing-library/react` (`fireEvent` only — this repo has **no**
`@testing-library/user-event` dependency), Biome.

---

## Global Constraints

Copied from
[the design spec](../specs/2026-08-10-shadcn-base-ui-customer-flow-design.md).
Every task's requirements implicitly include this section.

- **This work is presentational.** No tax figure, box mapping, validation rule or API
  contract changes. **The JSON body POSTed to `/api/prepared-return` must come out of
  this PR byte-identical**, and the same for `/api/return-declaration`.
- **Nothing may be pre-selected on the TR2 or SA103S 5Q/6Q questions.** Untouched by
  this PR; the existing tests in `components/file-help/PrepareReturnForm.test.tsx` and
  `components/file-help/fields/ChoiceRow.test.tsx` must stay green.
- **The four declaration confirmations stay hard-coded `true` in `PrepareReturnForm`,
  reachable only via `DeclarationGate`'s `onConfirmed`.** Do not add a second mount
  path for `PrepareReturnForm`, and do not make `DeclarationGate` skippable.
- **`clampStep` never returns `prepare_return`.** Untouched; `lib/calculator/clamp-step.test.ts`
  and `lib/calculator/use-step-url.test.tsx` must stay green.
- **Existing tests are rewritten, never deleted.** A removed test is a silently lost
  invariant.
- Style with semantic tokens and `cn()` — no raw hex, no new brand colours, no
  bespoke CSS. Dark mode stays admin-only.
- Base UI polymorphism uses the **`render` prop**, not Radix's `asChild`. There is no
  Radix in the tree and `test/no-radix.test.ts` fails if any returns.
- The `rounded-full` CTA shape and the amber brand hue do not change.
- Per-PR verification: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`.
  `npm run preview` is **not** required here — this PR changes no dependency and no
  server code.
- **A fresh worktree needs `npm ci` before `next build`.** Test, typecheck and lint
  resolve from the parent checkout; Turbopack will not.
- **Do not run `npm run cf-typegen`.** Regenerating `cloudflare-env.d.ts` makes
  `Response.json()` return `unknown` and breaks the build at `PrepareReturnForm.tsx`.

## Two deliberate deviations from the spec, decided while planning

1. **§6 names "the address block" as a file under `components/file-help/fields/`. This
   plan does not create one.** Once `TextField` exists, the address block is four
   one-line calls; a file whose only job is to hold four lines — and which would need a
   generic-over-`TFieldValues` signature or a shared value type to avoid an import cycle
   with `PrepareReturnForm` — is worse code than the four lines. §6's actual intent
   ("both files hold their field components inline") is served by extracting the things
   that **repeat**: `TextField` (12 call sites) and `TradingDateField` (2). Recorded here
   rather than silently dropped.
2. **§5 lists `Empty` for "genuinely-empty cases". This PR uses none.** The one
   candidate on this screen is the "We can't prepare that year yet" panel, which is a
   *blocked* state, not an empty one — it has a heading, an explanation and an action.
   Forcing `Empty`'s dashed-border shell around it would be applying a primitive for its
   own sake. The calculator's genuinely-empty cases land in PR 3/4.

## File Structure

| File | Responsibility |
| --- | --- |
| **Create** `components/file-help/fields/TextField.tsx` | One labelled text input bound to react-hook-form. The single home of the label / control / description / error composition for text fields in this flow. |
| **Create** `components/file-help/fields/TextField.test.tsx` | That the label is a real `<label>` wired to the input, that the value round-trips, and that a caller's own input props survive. |
| **Create** `components/file-help/fields/TradingDateField.tsx` | The SA103S box 5 / box 6 date field. Moved verbatim out of `PrepareReturnForm`, re-expressed on `TextField`. |
| **Create** `components/declaration/DeclarationGate.test.tsx` | First tests for the gate: all four statements shown, CTA disabled until all four are ticked, a server refusal surfaced as an alert. |
| **Modify** `components/file-help/PrepareReturnForm.tsx` | Sections rebuilt on `FieldSet`; fields rebuilt on `TextField`; submit state and error treatment. |
| **Modify** `components/file-help/PrepareReturnForm.test.tsx` | New assertions for visible labels and section legends. Existing TR2 assertions unchanged. |
| **Modify** `components/declaration/DeclarationGate.tsx` | `cta` size, `Field`-based checkbox rows, `Spinner`, `FieldError`. |
| **Modify** `components/ui/button.tsx` | `gap-2` on the `cta` size, so a spinner and a label don't touch. |
| **Modify** `components/ui/size-scale.test.tsx` | Assertion for that gap. |
| **Modify** `components/Calculator.tsx` | One line: the declaration step's Back button, the last raw `linkClass` string on a PR-2 surface. |

**Note on blast radius:** `DeclarationGate` is mounted **twice** — `Calculator.tsx:517`
(the calculator's declaration step, this PR's surface) and `CisUploadForm.tsx:227` (the
tokenised CIS upload page, PR 5's surface). Task 5 therefore changes how the CIS upload
page looks too. That is fine and expected — it is one component — but say so in the PR
description rather than letting a reviewer discover it.

---

### Task 1: `TextField`

The wrapper the rest of the PR is built on. Twelve fields in `PrepareReturnForm`
currently repeat this block verbatim, differing only in name, placeholder and
autocomplete — and none of them has a visible label at all, only a placeholder (which
vanishes on the first keystroke) plus an `aria-label`.

**Files:**
- Create: `components/file-help/fields/TextField.tsx`
- Test: `components/file-help/fields/TextField.test.tsx`

**Interfaces:**
- Consumes: `Form`, `FormField`, `FormItem`, `FormLabel`, `FormControl`,
  `FormDescription`, `FormMessage` from `@/components/ui/form`; `Input` from
  `@/components/ui/input`.
- Produces:
  ```ts
  function TextField<TFieldValues extends FieldValues>(props: {
    control: Control<TFieldValues>;
    name: FieldPath<TFieldValues>;
    label: string;
    description?: string;
  } & Omit<React.ComponentProps<typeof Input>, "name" | "value" | "onChange" | "onBlur" | "ref">): React.JSX.Element;
  ```
  Tasks 2, 3, 4 and 6 all call it.

- [ ] **Step 1: Write the failing test**

Create `components/file-help/fields/TextField.test.tsx`:

```tsx
// @vitest-environment jsdom

/**
 * The label assertion is the one that carries weight. Every field on the prepare-return
 * form used to be placeholder-only with an `aria-label`, which reads fine to a screen
 * reader and disappears the moment the customer starts typing — so `getByLabelText`
 * would have passed against the old markup too. These assert a real <label> element
 * wired to the input by `for`/`id`, which is what actually changed.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../../test/dom-stubs";
import { TextField } from "@/components/file-help/fields/TextField";
import { Form } from "@/components/ui/form";

function Harness({
  onValues,
  ...props
}: {
  onValues?: (v: string) => void;
  description?: string;
  placeholder?: string;
  inputMode?: "numeric";
}) {
  const form = useForm<{ postcode: string }>({
    defaultValues: { postcode: "" },
  });
  onValues?.(form.watch("postcode"));
  return (
    <Form {...form}>
      <TextField
        control={form.control}
        name="postcode"
        label="Postcode"
        {...props}
      />
    </Form>
  );
}

/** The <label> element itself, and the input its `for` points at. */
function labelled(text: string) {
  const label = screen.getByText(text, { selector: "label" });
  const input = document.getElementById(label.getAttribute("for") ?? "");
  return { label, input };
}

afterEach(cleanup);

describe("TextField", () => {
  it("renders a real <label> wired to the input", () => {
    render(<Harness />);
    const { input } = labelled("Postcode");
    expect(input?.tagName).toBe("INPUT");
  });

  it("uses the large size scale, not base-nova's dense default", () => {
    render(<Harness />);
    expect(labelled("Postcode").input?.getAttribute("data-size")).toBe("lg");
  });

  it("writes what is typed into the form", () => {
    let latest = "";
    render(
      <Harness
        onValues={(v) => {
          latest = v;
        }}
      />,
    );
    fireEvent.change(labelled("Postcode").input as HTMLInputElement, {
      target: { value: "NE1 4ST" },
    });
    expect(latest).toBe("NE1 4ST");
  });

  it("passes a caller's own input props through", () => {
    render(<Harness placeholder="e.g. NE1 4ST" inputMode="numeric" />);
    const input = labelled("Postcode").input as HTMLInputElement;
    expect(input.getAttribute("placeholder")).toBe("e.g. NE1 4ST");
    expect(input.getAttribute("inputmode")).toBe("numeric");
  });

  it("renders a description only when given one", () => {
    const { unmount } = render(<Harness />);
    expect(screen.queryByText("If you work from home, use your home postcode.")).toBe(
      null,
    );
    unmount();
    render(<Harness description="If you work from home, use your home postcode." />);
    expect(
      screen.getByText("If you work from home, use your home postcode."),
    ).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run the test and watch it fail**

```bash
npx vitest run components/file-help/fields/TextField.test.tsx
```

Expected: FAIL — `Failed to resolve import "@/components/file-help/fields/TextField"`.

- [ ] **Step 3: Write `TextField`**

Create `components/file-help/fields/TextField.tsx`:

```tsx
"use client";

import type * as React from "react";
import type { Control, FieldPath, FieldValues } from "react-hook-form";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";

/**
 * The props react-hook-form's `field` owns. A caller must not be able to pass them —
 * they are spread last below and would be silently ignored, which is worse than a
 * compile error.
 */
type CallerInputProps = Omit<
  React.ComponentProps<typeof Input>,
  "name" | "value" | "onChange" | "onBlur" | "ref"
>;

/**
 * One labelled text input bound to react-hook-form, at the customer flow's `lg` size.
 *
 * The label is REQUIRED and always visible. Every field on this form used to be
 * placeholder-only with an `aria-label`: correct to a screen reader, and gone from the
 * screen the moment the customer types — which on a form asking for a UTR and a
 * National Insurance number is exactly when they need to know which box they are in.
 * A placeholder is now a format example ("e.g. AB123456C"), never the field's name.
 */
function TextField<TFieldValues extends FieldValues>({
  control,
  name,
  label,
  description,
  ...inputProps
}: {
  control: Control<TFieldValues>;
  name: FieldPath<TFieldValues>;
  label: string;
  /** Optional helper text under the control; wired to the input via aria-describedby. */
  description?: string;
} & CallerInputProps) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            {/* `size` first so a caller can override it; `field` last so its
                value/onChange/onBlur/ref always win. */}
            <Input size="lg" {...inputProps} {...field} />
          </FormControl>
          {description ? <FormDescription>{description}</FormDescription> : null}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

export { TextField };
```

- [ ] **Step 4: Run the test and watch it pass**

```bash
npx vitest run components/file-help/fields/TextField.test.tsx
```

Expected: PASS, 5/5, no warnings in the output.

- [ ] **Step 5: Commit**

```bash
git add components/file-help/fields/TextField.tsx components/file-help/fields/TextField.test.tsx
git commit -m "feat(file-help): add a labelled TextField for the prepare-return form"
```

---

### Task 2: Move `TradingDateField` out of `PrepareReturnForm`

A pure move plus a rewrite onto `TextField`. `PrepareReturnForm.tsx:240-273` currently
defines it inline and types it against that file's `PrepareValues`, which is why it
could not be moved before.

**Files:**
- Create: `components/file-help/fields/TradingDateField.tsx`
- Modify: `components/file-help/PrepareReturnForm.tsx` (delete lines 240-273, update
  the two call sites and the imports)

**Interfaces:**
- Consumes: `TextField` from Task 1; `SA103S_TAX_YEAR_START`, `SA103S_TAX_YEAR_END`
  from `@/config/hmrc-boxes`.
- Produces:
  ```ts
  function TradingDateField<TFieldValues extends FieldValues>(props: {
    control: Control<TFieldValues>;
    name: FieldPath<TFieldValues>;
    label: string;
  }): React.JSX.Element;
  ```

- [ ] **Step 1: Create the moved component**

Create `components/file-help/fields/TradingDateField.tsx`:

```tsx
"use client";

import type { Control, FieldPath, FieldValues } from "react-hook-form";
import { TextField } from "@/components/file-help/fields/TextField";
import {
  SA103S_TAX_YEAR_END,
  SA103S_TAX_YEAR_START,
} from "@/config/hmrc-boxes";

/**
 * SA103S box 5 / box 6 date, shown only when its question was answered Yes.
 * `min`/`max` bound the picker to the tax year the question is about, so the common
 * mistake (a date from a different year) is hard to make before validation has to
 * catch it.
 *
 * Generic over the form's values rather than typed to PrepareReturnForm's schema:
 * that file imports this one, so a concrete type here would be an import cycle.
 */
function TradingDateField<TFieldValues extends FieldValues>({
  control,
  name,
  label,
}: {
  control: Control<TFieldValues>;
  name: FieldPath<TFieldValues>;
  label: string;
}) {
  return (
    <TextField
      control={control}
      name={name}
      label={label}
      type="date"
      min={SA103S_TAX_YEAR_START}
      max={SA103S_TAX_YEAR_END}
    />
  );
}

export { TradingDateField };
```

- [ ] **Step 2: Delete the inline copy and import the moved one**

In `components/file-help/PrepareReturnForm.tsx`, delete the whole
`function TradingDateField({ … })` block (currently lines 235-273, including its
doc comment) and add to the imports, next to the existing `ChoiceRow` import:

```tsx
import { TradingDateField } from "@/components/file-help/fields/TradingDateField";
```

The two call sites at lines ~716 and ~731 do not change — the props are the same.

- [ ] **Step 3: Run the tests that cover the trading-period block**

```bash
npx vitest run components/file-help/PrepareReturnForm.test.tsx components/file-help/fields
```

Expected: PASS. `refuses to submit while the TR2 questions are unanswered` is the one
that exercises 5Q/6Q validation; it must still report `SA100_TR2_QUESTIONS.length + 2`
messages.

- [ ] **Step 4: Typecheck**

```bash
npm run typecheck
```

Expected: clean. If it complains that `Control` or `FormItem` is now unused in
`PrepareReturnForm.tsx`, delete those imports — they are orphans your change created.

- [ ] **Step 5: Commit**

```bash
git add components/file-help/fields/TradingDateField.tsx components/file-help/PrepareReturnForm.tsx
git commit -m "refactor(file-help): move TradingDateField into fields/ on top of TextField"
```

---

### Task 3: Rebuild the personal, address and business sections

The first 210 lines of the form body (`PrepareReturnForm.tsx:480-691`) are one
anonymous `<div className="mt-4 grid gap-3">` holding ten placeholder-only inputs.
This task gives them three named sections and ten visible labels.

**Files:**
- Modify: `components/file-help/PrepareReturnForm.tsx:480-691`
- Test: `components/file-help/PrepareReturnForm.test.tsx`

**Interfaces:**
- Consumes: `TextField` (Task 1); `FieldSet`, `FieldLegend`, `FieldDescription`,
  `FieldGroup` from `@/components/ui/field`.
- Produces: nothing new. The submitted payload is unchanged.

- [ ] **Step 1: Write the failing tests**

Add to `components/file-help/PrepareReturnForm.test.tsx`, after the existing
`describe` block. Add the `labelled` helper next to the existing `questionControl`
helper at the top of the file:

```tsx
/**
 * The <label> element for a field, and the input its `for` points at. Deliberately not
 * `getByLabelText`: that also matches `aria-label`, which every one of these fields
 * already had, so it would pass against the placeholder-only markup this replaces.
 */
function labelled(text: string) {
  const label = screen.getByText(text, { selector: "label" });
  return document.getElementById(label.getAttribute("for") ?? "");
}
```

```tsx
describe("PrepareReturnForm — the personal details", () => {
  it("groups the fields under named sections", () => {
    renderForm();
    for (const legend of ["Your details", "Your address", "About your business"]) {
      expect(screen.getByText(legend, { selector: "legend" })).toBeTruthy();
    }
  });

  it("gives every input a visible label, not just a placeholder", () => {
    // A placeholder is not a label: it is gone as soon as they type, on a form asking
    // for a UTR and a National Insurance number in adjacent boxes.
    renderForm();
    for (const label of [
      "Full name",
      "Unique Taxpayer Reference (UTR)",
      "National Insurance number",
      "Date of birth",
      "Address line 1",
      "Address line 2 (optional)",
      "Town or city",
      "Postcode",
      "Postcode of your business address",
      "What work do you do?",
    ]) {
      expect(labelled(label)?.tagName).toBe("INPUT");
    }
  });

  it("still prefills the business postcode from the home postcode, and never overwrites", () => {
    // SA103S box 2 is its own question (Aaron's request), not a silent copy — but for
    // the "I work from home" case it should be one keystroke. Prefill on focus, only
    // ever into an empty field.
    renderForm();
    fireEvent.change(labelled("Postcode") as HTMLInputElement, {
      target: { value: "NE1 4ST" },
    });
    const business = labelled("Postcode of your business address") as HTMLInputElement;
    // `focusIn`, not `focus`: React 17+ delegates onFocus to the bubbling `focusin`
    // event, and fireEvent.focus dispatches a non-bubbling `focus` that React never
    // sees — the handler would silently never run and the test would fail against
    // working code.
    fireEvent.focusIn(business);
    expect(business.value).toBe("NE1 4ST");

    fireEvent.change(business, { target: { value: "SW1A 1AA" } });
    fireEvent.focusIn(business);
    expect(business.value).toBe("SW1A 1AA");
  });
});
```

- [ ] **Step 2: Run them and watch them fail**

```bash
npx vitest run components/file-help/PrepareReturnForm.test.tsx
```

Expected: FAIL — `Unable to find an element with the text: Your details` on the first,
and the same for `Full name` with `selector: "label"` on the second. The third fails on
the same missing label.

- [ ] **Step 3: Replace the field block**

In `components/file-help/PrepareReturnForm.tsx`, replace everything from
`<div className="mt-4 grid gap-3">` (line ~480) through its closing `</div>`
(line ~691) with:

```tsx
        <FieldSet className="mt-6">
          <FieldLegend>Your details</FieldLegend>
          <FieldDescription>
            These go on the front page of your SA100, so they need to match what
            HMRC already holds for you.
          </FieldDescription>
          <FieldGroup>
            <TextField
              control={form.control}
              name="fullName"
              label="Full name"
              autoComplete="name"
            />
            <TextField
              control={form.control}
              name="utr"
              label="Unique Taxpayer Reference (UTR)"
              placeholder="10 digits"
              inputMode="numeric"
              autoComplete="off"
              description="On your HMRC letters and your CIS statements."
            />
            <TextField
              control={form.control}
              name="nino"
              label="National Insurance number"
              placeholder="e.g. AB123456C"
              autoComplete="off"
            />
            {/* HMRC asks for date of birth on SA100 box 1 — a date input so the value is
                already ISO and there's no DD/MM vs MM/DD ambiguity to get wrong. */}
            <TextField
              control={form.control}
              name="dateOfBirth"
              label="Date of birth"
              type="date"
              autoComplete="bday"
            />
          </FieldGroup>
        </FieldSet>

        <FieldSet className="mt-6">
          <FieldLegend>Your address</FieldLegend>
          <FieldDescription>
            Where HMRC should write to you about this return.
          </FieldDescription>
          <FieldGroup>
            <TextField
              control={form.control}
              name="addressLine1"
              label="Address line 1"
              autoComplete="address-line1"
            />
            <TextField
              control={form.control}
              name="addressLine2"
              label="Address line 2 (optional)"
              autoComplete="address-line2"
            />
            <TextField
              control={form.control}
              name="town"
              label="Town or city"
              autoComplete="address-level2"
            />
            <TextField
              control={form.control}
              name="postcode"
              label="Postcode"
              autoComplete="postal-code"
            />
          </FieldGroup>
        </FieldSet>

        <FieldSet className="mt-6">
          <FieldLegend>About your business</FieldLegend>
          <FieldGroup>
            {/* SA103S box 2. Its OWN question, at Aaron's request ("please add that as a
                question too"), not a silent copy of the postcode above — a subbie's
                business address need not be their home. Prefilled from the correspondence
                postcode on first focus so the common "I work from home" case is one
                keystroke, while still being an answer they gave rather than one we
                assumed. */}
            <TextField
              control={form.control}
              name="businessPostcode"
              label="Postcode of your business address"
              autoComplete="off"
              description="If you work from home, this is your home postcode."
              onFocus={() => {
                // Only ever fills an EMPTY field, so it can never overwrite something
                // they typed. Leaves the value dirty and editable either way.
                if (!form.getValues("businessPostcode").trim()) {
                  const home = form.getValues("postcode").trim();
                  if (home) form.setValue("businessPostcode", home);
                }
              }}
            />
            {/* SA103S box 1. Pre-filled from the trade they picked, but editable — the
                generic "other" trade would otherwise describe everyone as
                "Subcontractor". */}
            <TextField
              control={form.control}
              name="businessDescription"
              label="What work do you do?"
              placeholder="e.g. Plumber"
              autoComplete="off"
            />
          </FieldGroup>
        </FieldSet>
```

Then update the imports at the top of the file — add `FieldGroup` to the existing
`@/components/ui/field` import, and add `TextField`:

```tsx
import { TextField } from "@/components/file-help/fields/TextField";
import {
  FieldDescription,
  FieldGroup,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
```

- [ ] **Step 4: Run the tests and watch them pass**

```bash
npx vitest run components/file-help/PrepareReturnForm.test.tsx
```

Expected: PASS, including all four pre-existing TR2 assertions.

- [ ] **Step 5: Commit**

```bash
git add components/file-help/PrepareReturnForm.tsx components/file-help/PrepareReturnForm.test.tsx
git commit -m "feat(file-help): give the personal and address fields real labels and sections"
```

---

### Task 4: Rebuild the repayment section

`PrepareReturnForm.tsx:782-870` is the last `<div className="mt-6"><h3>…<p>…<div
className="mt-3 grid gap-3">` header pattern on the screen.

**Files:**
- Modify: `components/file-help/PrepareReturnForm.tsx:782-870`
- Test: `components/file-help/PrepareReturnForm.test.tsx`

**Interfaces:**
- Consumes: `TextField`, `FieldSet`, `FieldLegend`, `FieldDescription`, `FieldGroup`
  — all already imported by Task 3.
- Produces: nothing new. Field names, validation and payload unchanged.

- [ ] **Step 1: Write the failing test**

Add to the `describe("PrepareReturnForm — the personal details")` block from Task 3:

```tsx
  it("labels the optional repayment fields and says they are optional", () => {
    // Genuinely optional — a blank block still produces a valid, postable return — so
    // the section has to say so rather than implying it is required.
    renderForm();
    expect(
      screen.getByText("Where should HMRC send your refund?", {
        selector: "legend",
      }),
    ).toBeTruthy();
    for (const label of [
      "Name of bank or building society",
      "Name of account holder",
      "Sort code",
      "Account number",
    ]) {
      expect(labelled(label)?.tagName).toBe("INPUT");
    }
  });
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run components/file-help/PrepareReturnForm.test.tsx -t "repayment"
```

Expected: FAIL — the heading is an `<h3>`, not a `<legend>`.

- [ ] **Step 3: Replace the block**

Replace `PrepareReturnForm.tsx:782-870` (the whole
`{/* Repayment details … */}<div className="mt-6">…</div>`) with:

```tsx
        {/* Repayment details — SA100 boxes 4–7. Genuinely optional: leaving them blank
            still produces a valid, postable return, so we say so rather than implying
            they're required. Nothing here is stored; it goes straight onto the PDF. */}
        <FieldSet className="mt-6">
          <FieldLegend>Where should HMRC send your refund?</FieldLegend>
          <FieldDescription>
            Optional. Fill this in and we&apos;ll complete the bank boxes on your
            return. Leave it blank and HMRC will arrange your refund another way —
            you can also write it on by hand later.
          </FieldDescription>
          <FieldGroup>
            <TextField
              control={form.control}
              name="bankName"
              label="Name of bank or building society"
              autoComplete="off"
            />
            <TextField
              control={form.control}
              name="accountHolder"
              label="Name of account holder"
              autoComplete="off"
            />
            <TextField
              control={form.control}
              name="sortCode"
              label="Sort code"
              placeholder="6 digits"
              inputMode="numeric"
              autoComplete="off"
            />
            <TextField
              control={form.control}
              name="accountNumber"
              label="Account number"
              placeholder="8 digits"
              inputMode="numeric"
              autoComplete="off"
            />
          </FieldGroup>
        </FieldSet>
```

- [ ] **Step 4: Run the tests and watch them pass**

```bash
npx vitest run components/file-help/PrepareReturnForm.test.tsx
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add components/file-help/PrepareReturnForm.tsx components/file-help/PrepareReturnForm.test.tsx
git commit -m "feat(file-help): give the repayment block a legend and labelled fields"
```

---

### Task 5: The declaration gate

`DeclarationGate` has **no tests at all** today, and this task changes it, so the tests
come first. It also carries the two shared patterns Task 6 reuses — a `Spinner` in the
CTA and `FieldError` for the server error — because they can be exercised here with
four clicks, where reaching `PrepareReturnForm`'s submit needs ~20 valid fields.

**Files:**
- Create: `components/declaration/DeclarationGate.test.tsx`
- Modify: `components/declaration/DeclarationGate.tsx`
- Modify: `components/ui/button.tsx` (one class on the `cta` size)
- Modify: `components/ui/size-scale.test.tsx` (one assertion)
- Modify: `components/Calculator.tsx:527-534` (one Back button)

**Interfaces:**
- Consumes: `Field`-family primitives, `Spinner`, `Button`'s `cta`/`subtle-link`/`block`.
- Produces: nothing new. `POST /api/return-declaration`'s body is unchanged.

- [ ] **Step 1: Write the failing tests**

Create `components/declaration/DeclarationGate.test.tsx`:

```tsx
// @vitest-environment jsdom

/**
 * First tests for the pre-submit declaration gate. The invariant worth pinning is the
 * flat all-or-nothing rule Aaron required: the CTA stays disabled until every statement
 * is ticked, with no partial confirmation and no risk-based branching. The statements
 * themselves are asserted against config/declaration.ts rather than retyped, so
 * changing the wording without bumping DECLARATION_VERSION is a visible diff here.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { DeclarationGate } from "@/components/declaration/DeclarationGate";
import { DECLARATION_STATEMENTS } from "@/config/declaration";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const cta = () =>
  screen.getByRole("button", { name: /confirm/i }) as HTMLButtonElement;

describe("DeclarationGate", () => {
  it("shows every statement from the config, verbatim", () => {
    render(<DeclarationGate />);
    for (const statement of DECLARATION_STATEMENTS) {
      expect(screen.getByText(statement.text)).toBeTruthy();
    }
  });

  it("keeps the CTA disabled until every statement is ticked", () => {
    render(<DeclarationGate />);
    const boxes = screen.getAllByRole("checkbox");
    // Anchor the count first: zero checkboxes would also satisfy "all ticked".
    expect(boxes.length).toBe(DECLARATION_STATEMENTS.length);
    expect(cta().disabled).toBe(true);

    for (const box of boxes.slice(0, -1)) {
      fireEvent.click(box);
    }
    expect(cta().disabled).toBe(true);

    fireEvent.click(boxes[boxes.length - 1]);
    expect(cta().disabled).toBe(false);
  });

  it("surfaces a server refusal as an alert", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: false, error: "Declaration refused." }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      }),
    );
    render(<DeclarationGate />);
    for (const box of screen.getAllByRole("checkbox")) {
      fireEvent.click(box);
    }
    fireEvent.click(cta());

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Declaration refused.",
      );
    });
  });
});
```

- [ ] **Step 2: Run them**

```bash
npx vitest run components/declaration/DeclarationGate.test.tsx
```

Expected: the first two PASS (they describe behaviour that already holds — they are
regression cover for this task's edits, not a red-green cycle). The third FAILS with
`Unable to find an accessible element with the role "alert"`, because the server error
is a bare `<p>` today.

- [ ] **Step 3: Give the `cta` size a gap**

In `components/ui/button.tsx`, the `cta` size currently sets no `gap`, so a spinner and
its label would touch. Change that one line:

```tsx
        // The customer-flow primary action: a full-width brand pill. Promoted from a
        // duplicated className string copy-pasted into four files, which overrode the
        // whole size system including the radius. Deliberately carries no margin —
        // spacing is the call site's job. `gap-2` is for the pending-state spinner:
        // the base cva sets no gap, and only the `default`/`sm` sizes ship one.
        cta: "h-auto w-full gap-2 rounded-full py-3.5 text-base font-bold",
```

And add the covering assertion to `components/ui/size-scale.test.tsx`, inside the
`describe("the cta Button size")` block:

```tsx
  it("spaces an icon from its label", () => {
    // The pending state puts a Spinner next to the label; the base cva sets no gap.
    render(<Button size="cta">Continue</Button>);
    expect(
      screen.getByRole("button", { name: "Continue" }).className,
    ).toContain("gap-2");
  });
```

- [ ] **Step 4: Rebuild the gate's rows, error and CTA**

In `components/declaration/DeclarationGate.tsx`:

Update the imports:

```tsx
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldContent, FieldError, FieldGroup } from "@/components/ui/field";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Spinner } from "@/components/ui/spinner";
```

Replace the statements block (currently lines 166-191) with:

```tsx
        <FieldGroup className="mt-5 gap-4">
          {DECLARATION_STATEMENTS.map((statement) => (
            <FormField
              key={statement.id}
              control={form.control}
              name={statement.id}
              render={({ field }) => (
                // `orientation="horizontal"` with a FieldContent child gives the
                // start-aligned checkbox row the old hand-rolled
                // `flex items-start gap-3` produced, including the checkbox's optical
                // nudge — so the `mt-0.5` magic number goes.
                <FormItem orientation="horizontal">
                  <FormControl>
                    <Checkbox
                      checked={field.value}
                      onCheckedChange={(v) => field.onChange(v === true)}
                    />
                  </FormControl>
                  <FieldContent>
                    <FormLabel className="font-normal leading-snug">
                      {statement.text}
                    </FormLabel>
                    <FormMessage />
                  </FieldContent>
                </FormItem>
              )}
            />
          ))}
        </FieldGroup>
```

Replace the server-error paragraph (currently lines 193-197) with:

```tsx
        {serverError && (
          <FieldError className="mt-3 font-medium">{serverError}</FieldError>
        )}
```

Replace the submit button (currently lines 199-205) with:

```tsx
        <Button
          type="submit"
          disabled={form.formState.isSubmitting || !allTicked}
          size="cta"
          className="mt-5"
        >
          {form.formState.isSubmitting ? (
            <>
              <Spinner />
              Submitting…
            </>
          ) : (
            ctaLabel
          )}
        </Button>
```

The old className carried `px-6`, which the `cta` size does not. On a full-width button
with a centred label that is invisible — the padding never reaches the text — so it is
dropped rather than preserved, matching the four call sites PR 1 already converted.

- [ ] **Step 5: Convert the declaration step's Back button**

In `components/Calculator.tsx`, lines ~527-534 are the last raw `linkClass` string on a
PR-2 surface. Replace:

```tsx
            <Button
              type="button"
              variant="link"
              onClick={() => setStep("file_help")}
              className="mt-3 h-auto w-full p-0 text-sm font-semibold text-muted-foreground underline decoration-dotted underline-offset-4"
            >
              Back
            </Button>
```

with:

```tsx
            <Button
              type="button"
              variant="subtle-link"
              size="block"
              onClick={() => setStep("file_help")}
              className="mt-3"
            >
              Back
            </Button>
```

- [ ] **Step 6: Run the covering tests**

```bash
npx vitest run components/declaration components/ui/size-scale.test.tsx components/Calculator.test.tsx
```

Expected: PASS, 3/3 in `DeclarationGate.test.tsx`, and `Calculator.test.tsx` unchanged
and green.

- [ ] **Step 7: Commit**

```bash
git add components/declaration components/ui/button.tsx components/ui/size-scale.test.tsx components/Calculator.tsx
git commit -m "feat(declaration): rebuild the gate on the field primitives with a pending state"
```

---

### Task 6: `PrepareReturnForm`'s submit state, error treatment and orphaned imports

The same two patterns Task 5 proved, applied to this screen — plus the import cleanup
Tasks 2-4 created.

**Files:**
- Modify: `components/file-help/PrepareReturnForm.tsx`

**Interfaces:**
- Consumes: `FieldError` from `@/components/ui/field`, `Spinner` from
  `@/components/ui/spinner`.
- Produces: nothing new.

- [ ] **Step 1: Replace the server-error paragraph**

`PrepareReturnForm.tsx:872-876` becomes:

```tsx
        {serverError && (
          <FieldError className="mt-3 font-medium">{serverError}</FieldError>
        )}
```

Add `FieldError` to the existing `@/components/ui/field` import.

- [ ] **Step 2: Add the pending spinner**

`PrepareReturnForm.tsx:878-887` becomes:

```tsx
        <Button
          type="submit"
          disabled={form.formState.isSubmitting}
          size="cta"
          className="mt-5"
        >
          {form.formState.isSubmitting ? (
            <>
              <Spinner />
              Preparing…
            </>
          ) : (
            "Prepare my return to print"
          )}
        </Button>
```

Add `import { Spinner } from "@/components/ui/spinner";`.

Note for the reviewer: `Spinner` carries `role="status" aria-label="Loading"`, so while
submitting the button's accessible name becomes "Loading Preparing…". The existing test
queries `{ name: /prepare/i }` before submission, so it is unaffected — and a screen
reader announcing the pending state on the control the user just activated is the point.

- [ ] **Step 3: Remove the imports your changes orphaned**

Every field on this screen now goes through `TextField`, `TradingDateField` or
`ChoiceRow`, so `PrepareReturnForm.tsx` should import only `Form` from
`@/components/ui/form`, and should no longer import `Input` or `Control`. Confirm with:

```bash
npx biome check components/file-help/PrepareReturnForm.tsx
```

Expected: clean. Biome's `noUnusedImports` is what catches a missed one.

- [ ] **Step 4: Run the file's tests**

```bash
npx vitest run components/file-help
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add components/file-help/PrepareReturnForm.tsx
git commit -m "feat(file-help): show a pending spinner and one error treatment on submit"
```

---

### Task 7: Whole-branch verification and the PR

**Files:** none changed unless verification finds something.

- [ ] **Step 1: Confirm the payload is unchanged**

This is the constraint the whole PR hangs on, and no test asserts it directly. Read
`onSubmit` in `components/file-help/PrepareReturnForm.tsx` against `origin/develop`:

```bash
git diff origin/develop -- components/file-help/PrepareReturnForm.tsx | grep -n "^[-+].*values\." 
```

Expected: **no output**. Every `values.*` read in the request body is untouched. If any
line appears, stop and report it — a changed payload is out of scope for this PR.

- [ ] **Step 2: Install, so Turbopack can resolve**

```bash
npm ci
```

(Only needed once per worktree. Test, typecheck and lint resolve from the parent
checkout; `next build` does not.)

- [ ] **Step 3: Run the full gate**

```bash
npm test && npm run typecheck && npm run lint && npm run build
```

Expected: all four clean. `npm test` should report at least the 1615 tests PR 1 left,
plus the new ones. Warnings in the output are findings, not noise.

- [ ] **Step 4: Open the PR**

```bash
/commit-push-pr
```

The PR title is the squashed commit message, so it must be a Conventional Commit:

```
feat(ui): label and section the prepare-return form and the declaration gate
```

The description should name, at minimum: the two spec deviations recorded at the top of
this plan, that `DeclarationGate` is also mounted on the CIS upload page so PR 5's
surface changes too, and that `DeclarationGate` had no tests before this PR.

---

## Self-review notes

Checked while writing, recorded so they are not re-derived:

- **Spec coverage.** §9's PR 2 row lists "address block, trading period, repayment
  details, declaration". Address → Task 3. Trading period → Task 2 (the Yes/No questions
  themselves shipped in PR 1; what remained was `TradingDateField`'s extraction).
  Repayment → Task 4. Declaration → Task 5. §5's "Spinner on every pending submit" →
  Tasks 5 and 6; "one destructive-token treatment" → the same two tasks; "section
  rhythm" → Tasks 3, 4; `Empty`/`Item` → deviation 2 above.
- **Type consistency.** `TextField`'s generic parameter is `TFieldValues extends
  FieldValues` in Task 1 and is used identically in Task 2's `TradingDateField`.
  `labelled()` is defined once (Task 3) and used in Tasks 3 and 4; Task 1's test has its
  own copy returning `{ label, input }` because it asserts on the label element too.
- **`FieldGroup` sets `gap-5` where the old grid used `gap-3`.** That is the intended
  change — more air is what "screen-level polish" means here — but it is a visible
  difference, not a no-op. `FieldGroup` also establishes `@container/field-group`,
  which enables `Field`'s `responsive` orientation; nothing in this PR uses it, and
  `ChoiceRow`'s rows sit in a plain `<div>` outside any `FieldGroup`, unchanged.
- **`FieldLegend` is `text-base font-medium` where the old repayment heading was
  `text-base font-bold`.** Deliberate: all five sections on the screen now share one
  heading treatment instead of two.
- **`FieldDescription` tightens under a `FieldLegend`** via
  `[[data-variant=legend]+&]:-mt-1.5`, which needs the description to be the legend's
  immediate next sibling. Tasks 3 and 4 satisfy that. The "What makes up your return?"
  section does not — its legend shares a wrapper with the answered-counter — and already
  carries a hand-applied `-mt-1.5` with a comment saying why. Do not remove it.
