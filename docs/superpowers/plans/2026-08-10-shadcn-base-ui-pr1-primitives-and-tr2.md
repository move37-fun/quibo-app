# shadcn Base UI upgrade — PR 1: primitives layer + TR2 screen

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Establish the shadcn `base-nova` primitives layer this app is missing, replace the eleven Yes/No dropdowns on the prepare-to-post form with an accessible segmented radio control, and remove the last Radix dependency.

**Architecture:** Everything customer-facing today patches the design system at the call site — `h-11 w-full` on controls, a `ctaClass` string on buttons, per-screen label/error markup. This PR moves those decisions into `components/ui/` where they belong: a real `lg` size variant driven by a `data-size` attribute, a `cta` Button size, and `form.tsx` re-expressed on the registry's `field` primitive. On top of that foundation it builds `SegmentedRadio` (a `ui/` primitive) and `ChoiceRow` (the react-hook-form-bound row), and swaps the TR2 screen onto them.

**Tech Stack:** Next.js 16 (App Router, React 19), TypeScript strict, Tailwind v4, shadcn/ui `base-nova` style on Base UI (`@base-ui/react`), react-hook-form + zod, Vitest + @testing-library/react, Biome.

**Source spec:** [docs/superpowers/specs/2026-08-10-shadcn-base-ui-customer-flow-design.md](../specs/2026-08-10-shadcn-base-ui-customer-flow-design.md)

## Global Constraints

- **Base UI, not Radix.** Polymorphism uses the `render` prop, never Radix's `asChild`. After Task 4 there must be zero `@radix-ui/*` imports and zero `@radix-ui/*` entries in `package.json`.
- **Semantic tokens only.** Style with `bg-primary`, `text-muted-foreground`, `border-border`, `border-input`, `text-destructive` and the `cn()` helper from `@/lib/utils`. No raw hex, no new brand colours. The single brand hue is amber `#F7B135` mapped to `primary`.
- **Dark mode stays admin-only.** Do not add a `.dark` wrapper or dark-mode-only styling to any customer-facing surface. Keeping the `dark:` variants that ship inside registry components is fine and expected.
- **Nothing may be pre-selected on any SA100 TR2 or SA103S 5Q/6Q question.** A defaulted "No" is a false declaration on a signed return. `UNANSWERED` is the empty string `""` (`components/file-help/PrepareReturnForm.tsx:86`); Base UI clears to `null`, so every binding maps `null` back to `UNANSWERED`.
- **No behaviour change to the submitted payload.** This PR is presentational. The request body `PrepareReturnForm` POSTs to `/api/prepared-return`, and every validation rule in its zod schema, must be byte-identical before and after.
- **`cn()` uses `twMerge`**, so a later conflicting Tailwind utility wins. This is why a `rounded-full` size variant correctly overrides the base `rounded-lg`.
- **Never commit to `develop` or `main`.** A PreToolUse hook blocks it. Work on `feat/shadcn-base-ui-primitives-tr2` cut from `develop`.
- **No green, no commit.** `npm test`, `npm run typecheck`, `npm run lint` must pass before every commit.
- **The repo has no `user-event` dependency.** Use `fireEvent` from `@testing-library/react`. Do not add `user-event`.

---

## File Structure

**Created:**

| File | Responsibility |
| --- | --- |
| `components/ui/radio-group.tsx` | Registry item. `RadioGroup` group wrapper + `RadioGroupItem` (the dot-style radio, used by later PRs). |
| `components/ui/field.tsx` | Registry item. `Field`, `FieldLabel`, `FieldDescription`, `FieldError`, `FieldGroup`, `FieldLegend`, `FieldSet`, `FieldSeparator`, `FieldContent`, `FieldTitle`. |
| `components/ui/item.tsx` | Registry item. Result/summary row composition. |
| `components/ui/empty.tsx` | Registry item. Empty-state composition. |
| `components/ui/spinner.tsx` | Registry item. Pending-state indicator. |
| `components/ui/input-group.tsx` | Registry item. Input with adornments. |
| `components/ui/button-group.tsx` | Registry item. Grouped buttons. |
| `components/ui/segmented-radio.tsx` | **Ours.** `SegmentedRadio` + `SegmentedRadioItem` — radio semantics, segmented appearance. |
| `components/ui/segmented-radio.test.tsx` | Behaviour of the above. |
| `components/file-help/fields/ChoiceRow.tsx` | **Ours.** react-hook-form-bound question row: question left, segmented control right. |
| `components/file-help/fields/ChoiceRow.test.tsx` | Behaviour of the above. |
| `components/ui/form.test.tsx` | Proves `FormControl` still wires `id` / `aria-describedby` / `aria-invalid` after the Slot removal. |
| `test/no-radix.test.ts` | Guard: no `@radix-ui` import or dependency anywhere. |

**Modified:**

| File | Change |
| --- | --- |
| `components/ui/input.tsx` | Add `size` variant (`default` \| `lg`) driven by `data-size`. |
| `components/ui/select.tsx` | Extend `size` union with `lg`. |
| `components/ui/textarea.tsx` | Add `size` variant; `lg` changes horizontal padding only. |
| `components/ui/button.tsx` | Add `cta` and `block` sizes, `subtle-link` variant. |
| `components/ui/form.tsx` | `FormControl` on `useRender`; presentational parts on `field`. |
| `components/Calculator.tsx` | Retire the local `ctaClass` / `linkClass` copies. |
| `components/file-help/FileHelpIntro.tsx` | Retire its `ctaClass` / `linkClass` copies. |
| `components/file-help/HmrcBoxGuide.tsx` | Retire its `linkClass` copy. |
| `components/file-help/PrepareReturnForm.tsx` | Retire its `ctaClass` / `linkClass` copies; `YesNoField` → `ChoiceRow`; TR2 section rhythm + answered counter. |
| `components/file-help/PrepareReturnForm.test.tsx` | Queries move from `combobox` to `radio`. |
| `package.json` | Drop `@radix-ui/react-slot`. |

**Note on placement, refining the spec.** The spec put `ChoiceRow` in `components/file-help/fields/`. That is kept, but the segmented control itself is split out into `components/ui/segmented-radio.tsx`: the control is brand/system-level and reusable, while `ChoiceRow` is react-hook-form-bound and app-level. Two units, two responsibilities.

---

## Task 1: Add the missing registry primitives

**Files:**
- Create: `components/ui/radio-group.tsx`, `components/ui/field.tsx`, `components/ui/item.tsx`, `components/ui/empty.tsx`, `components/ui/spinner.tsx`, `components/ui/input-group.tsx`, `components/ui/button-group.tsx`

**Interfaces:**
- Consumes: nothing.
- Produces: `RadioGroup` (Base UI `RadioGroup.Props`) and `RadioGroupItem` from `@/components/ui/radio-group`; `Field`, `FieldLabel`, `FieldDescription`, `FieldError`, `FieldGroup`, `FieldLegend`, `FieldSet` from `@/components/ui/field`. `FieldError` accepts `React.ComponentProps<"div">` plus an optional `errors` array and renders `role="alert"`.

- [ ] **Step 1: Install dependencies in the worktree**

A fresh worktree has no `node_modules`. Vitest and `tsc` resolve from the parent checkout, but Turbopack will not, so `npm run build` fails until this runs.

```bash
npm ci
```

- [ ] **Step 2: Add the seven registry items**

Each is prefixed `@shadcn/` explicitly. `components.json` also registers three Shadcn Studio registries whose URLs interpolate `${EMAIL}` and `${LICENSE_KEY}`; naming the registry avoids any resolution against them.

```bash
yes n | npx shadcn@latest add -y @shadcn/radio-group @shadcn/field @shadcn/item @shadcn/empty @shadcn/spinner @shadcn/input-group @shadcn/button-group
```

**The `yes n` is required, not belt-and-braces.** `-y` skips only the *initial*
confirmation. The CLI still prompts **per file** before overwriting an existing one, and
in a non-interactive shell that blocks — on the first attempt it hung on
`components/ui/label.tsx` having written just 3 of the 7 items. Piping `n` declines every
overwrite explicitly. Do **not** pass `-o` / `--overwrite`.

The files it will offer to overwrite — `components/ui/label.tsx`, `separator.tsx`,
`button.tsx`, `input.tsx`, `textarea.tsx` — are registry dependencies of `field` and
`input-group` that already exist here and must survive untouched. Expect the CLI to
report `Created 7 files` / `Skipped 5 files`. Step 3 verifies it held.

- [ ] **Step 3: Verify nothing existing was overwritten**

```bash
git status --short
```

Expected: only the seven new `components/ui/*.tsx` files appear as untracked (`??`). If any pre-existing file shows as modified (` M`), restore it:

```bash
git checkout -- components/ui/label.tsx components/ui/separator.tsx components/ui/button.tsx components/ui/input.tsx components/ui/textarea.tsx
```

- [ ] **Step 4: Read every added file before committing it**

Open each of the seven. Confirm each one:
- starts with `"use client"` if it uses hooks or Base UI components,
- imports `cn` from `@/lib/utils` (not `@/registry/base-nova/lib/utils` — the CLI rewrites this via the `aliases` block in `components.json`; if any file still has the registry path, fix it by hand),
- imports no path containing `@/registry/` (notably `@/registry/icons/icon-placeholder`, which does not exist here and would break the build).

- [ ] **Step 5: Format to repo style**

The registry ships Prettier-style source; this repo uses Biome.

```bash
npx biome check --write components/ui/
```

- [ ] **Step 6: Verify the tree still builds and passes**

```bash
npm run typecheck && npm run lint && npm test
```

Expected: typecheck clean, lint clean, 1591 tests passing (no new tests yet — this task only adds unreferenced files).

- [ ] **Step 7: Commit**

```bash
git add components/ui/radio-group.tsx components/ui/field.tsx components/ui/item.tsx components/ui/empty.tsx components/ui/spinner.tsx components/ui/input-group.tsx components/ui/button-group.tsx
git commit -m "feat(ui): add the missing base-nova primitives"
```

---

## Task 2: A real `lg` size variant on Input, Select and Textarea

**Files:**
- Modify: `components/ui/input.tsx`, `components/ui/select.tsx`, `components/ui/textarea.tsx`
- Test: `components/ui/size-scale.test.tsx` (create)

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `<Input size="lg" />`, `<Textarea size="lg" />`, `<SelectTrigger size="lg" />`. All three render `data-size="lg"`. `Input`'s props type becomes `React.ComponentProps<"input"> & { size?: "default" | "lg" }`; note this **shadows** the native `size` attribute, which is unused in this codebase.

**Why `data-size` rather than raw classes:** `select.tsx` already drives its height from `data-[size=…]` classes. Matching that in `input` and `textarea` gives all three one testable API surface, so the test asserts an attribute contract rather than a Tailwind class string.

- [ ] **Step 1: Write the failing test**

Create `components/ui/size-scale.test.tsx`:

```tsx
// @vitest-environment jsdom

/**
 * The customer flow needs larger controls than base-nova's dense h-8 default. Before
 * this variant existed, every call site patched it with className="h-11 w-full", which
 * grew the box while padding, font size and icon size stayed at their h-8 values — the
 * stretched look this variant exists to fix.
 *
 * These assert the `data-size` contract, not Tailwind class strings: the classes are
 * keyed off the attribute, so the attribute is the API.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import { Input } from "@/components/ui/input";
import { Select, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

afterEach(cleanup);

describe("the lg size scale", () => {
  it("defaults Input to the dense size", () => {
    render(<Input aria-label="dense" />);
    expect(screen.getByLabelText("dense").getAttribute("data-size")).toBe(
      "default",
    );
  });

  it("marks a large Input", () => {
    render(<Input size="lg" aria-label="large" />);
    expect(screen.getByLabelText("large").getAttribute("data-size")).toBe("lg");
  });

  it("marks a large Textarea", () => {
    render(<Textarea size="lg" aria-label="large area" />);
    expect(screen.getByLabelText("large area").getAttribute("data-size")).toBe(
      "lg",
    );
  });

  it("marks a large SelectTrigger", () => {
    render(
      <Select>
        <SelectTrigger size="lg" aria-label="large select">
          <SelectValue placeholder="Pick one" />
        </SelectTrigger>
      </Select>,
    );
    expect(
      screen.getByLabelText("large select").getAttribute("data-size"),
    ).toBe("lg");
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

```bash
npx vitest run components/ui/size-scale.test.tsx
```

Expected: FAIL. The Input and Textarea cases fail because neither renders `data-size` (received `null`); the Select case fails to typecheck `size="lg"` against `"sm" | "default"`.

- [ ] **Step 3: Add the variant to `components/ui/input.tsx`**

Replace the whole file:

```tsx
import { Input as InputPrimitive } from "@base-ui/react/input";
import type * as React from "react";

import { cn } from "@/lib/utils";

/**
 * LOCAL DIVERGENCE FROM THE REGISTRY. Upstream base-nova hard-codes h-8 with no size
 * variant; the customer flow needs a larger touch target where height, padding and
 * font size scale together. A future `shadcn add input` will show this as a diff —
 * it is an intentional local addition, not drift. See
 * docs/superpowers/specs/2026-08-10-shadcn-base-ui-customer-flow-design.md §3.2.
 *
 * `size` shadows the native input `size` attribute, which this codebase never uses.
 */
function Input({
  className,
  type,
  size = "default",
  ...props
}: Omit<React.ComponentProps<"input">, "size"> & {
  size?: "default" | "lg";
}) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      data-size={size}
      className={cn(
        "w-full min-w-0 rounded-lg border border-input bg-transparent transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        "data-[size=default]:h-8 data-[size=default]:px-2.5 data-[size=default]:py-1 data-[size=default]:text-base md:data-[size=default]:text-sm",
        "data-[size=lg]:h-11 data-[size=lg]:px-3 data-[size=lg]:py-2 data-[size=lg]:text-base",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
```

- [ ] **Step 4: Add the variant to `components/ui/textarea.tsx`**

`lg` changes horizontal padding only, so a text field and a textarea stacked in one form align. Height stays with the call site (`ContactForm.tsx:244` sets `min-h-28`), and the font is already `text-base`.

```tsx
import type * as React from "react";

import { cn } from "@/lib/utils";

/**
 * LOCAL DIVERGENCE FROM THE REGISTRY — see the note in input.tsx. Textarea needs less
 * than Input does: it is already text-base with min-h-16, so `lg` only matches the
 * larger Input's horizontal padding. Height stays a call-site decision.
 */
function Textarea({
  className,
  size = "default",
  ...props
}: React.ComponentProps<"textarea"> & { size?: "default" | "lg" }) {
  return (
    <textarea
      data-slot="textarea"
      data-size={size}
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent py-2 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        "data-[size=default]:px-2.5 data-[size=lg]:px-3",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
```

- [ ] **Step 5: Extend the Select trigger's size union**

In `components/ui/select.tsx`, change the `SelectTrigger` props type:

```tsx
}: SelectPrimitive.Trigger.Props & {
  size?: "sm" | "default" | "lg";
}) {
```

and append these three utilities to the trigger's `cn(...)` string, immediately after the existing `data-[size=sm]:rounded-[min(var(--radius-md),10px)]`:

```
data-[size=lg]:h-11 data-[size=lg]:pl-3 data-[size=lg]:text-base
```

This is purely additive — the existing `data-[size=default]:h-8` and `data-[size=sm]:h-7` are untouched, so a future `shadcn add select` produces a readable diff.

- [ ] **Step 6: Run the test to verify it passes**

```bash
npx vitest run components/ui/size-scale.test.tsx
```

Expected: PASS, 4 tests.

- [ ] **Step 7: Verify nothing else regressed**

The `Input` props type changed from `React.ComponentProps<"input">` to an `Omit<…, "size">` intersection. Any call site passing a native `size` attribute would now fail.

```bash
npm run typecheck && npm test
```

Expected: both clean. If typecheck reports a `size` conflict at any call site, that call site was using the native attribute — change it to a `className` width instead.

- [ ] **Step 8: Commit**

```bash
git add components/ui/input.tsx components/ui/textarea.tsx components/ui/select.tsx components/ui/size-scale.test.tsx
git commit -m "feat(ui): give Input, Textarea and Select a real lg size"
```

---

## Task 3: Promote the duplicated `ctaClass` / `linkClass` strings to Button variants

**Files:**
- Modify: `components/ui/button.tsx`, `components/Calculator.tsx`, `components/file-help/FileHelpIntro.tsx`, `components/file-help/HmrcBoxGuide.tsx`, `components/file-help/PrepareReturnForm.tsx`
- Test: `components/ui/size-scale.test.tsx` (extend)

**Interfaces:**
- Consumes: nothing.
- Produces: `<Button size="cta">` — the full-width brand pill. `<Button variant="subtle-link" size="block">` — the muted dotted-underline secondary action.

**Context — this is bigger than the spec implied.** The two strings are **copy-pasted into four files**, with `FileHelpIntro.tsx:22` carrying a comment that admits it ("matches Calculator.tsx's `ctaClass`; inlined here…"). Exact current values, identical in every copy:

```
ctaClass  = "mt-5 h-auto w-full rounded-full py-3.5 text-base font-bold"
linkClass = "mt-3 h-auto w-full p-0 text-sm font-semibold text-muted-foreground underline decoration-dotted underline-offset-4"
```

All thirteen call sites:

| File | `ctaClass` | `linkClass` |
| --- | --- | --- |
| `components/Calculator.tsx` | 713, 863, 1151 | 866, 898, 1159, 1188 |
| `components/file-help/FileHelpIntro.tsx` | 74 | 96 |
| `components/file-help/HmrcBoxGuide.tsx` | — | 176 |
| `components/file-help/PrepareReturnForm.tsx` | 911 | 510, 921 |

**Two additions, one per cva axis.** `linkClass` is *not* the upstream `link` variant — that one is `text-primary underline-offset-4 hover:underline`, a different colour with no dotted decoration and no always-on underline. It gets its own `subtle-link` variant (colour and decoration) plus a `block` size (dimensions), rather than redefining `link` and diverging further from the registry. Every `variant="link"` in the app today is paired with `linkClass`, so nothing else consumes the upstream variant either way.

The `mt-5` and `mt-3` are layout spacing and do **not** belong in a button's identity — they move to the call sites. The `rounded-full` pill **is** kept; it is a brand decision. `cn()` uses `twMerge`, so `rounded-full` in the size variant correctly overrides the base cva's `rounded-lg`.

- [ ] **Step 1: Write the failing test**

Append to `components/ui/size-scale.test.tsx`:

```tsx
describe("the cta Button size", () => {
  it("renders a full-width pill", () => {
    render(<Button size="cta">Work out my refund</Button>);
    const cls = screen.getByRole("button", { name: "Work out my refund" })
      .className;
    expect(cls).toContain("rounded-full");
    expect(cls).toContain("w-full");
    // The base cva's rounded-lg must have been merged away by twMerge, or the pill
    // silently loses to it depending on stylesheet order.
    expect(cls).not.toContain("rounded-lg");
  });

  it("carries no layout margin — spacing belongs to the call site", () => {
    render(<Button size="cta">Continue</Button>);
    expect(
      screen.getByRole("button", { name: "Continue" }).className,
    ).not.toContain("mt-5");
  });

  it("renders the subtle secondary action muted and dotted", () => {
    render(
      <Button variant="subtle-link" size="block">
        Edit my figures
      </Button>,
    );
    const cls = screen.getByRole("button", { name: "Edit my figures" })
      .className;
    expect(cls).toContain("text-muted-foreground");
    expect(cls).toContain("decoration-dotted");
    // Distinct from the upstream `link` variant, which is primary-coloured.
    expect(cls).not.toContain("text-primary");
  });
});
```

Add the import at the top of the file:

```tsx
import { Button } from "@/components/ui/button";
```

- [ ] **Step 2: Run it to make sure it fails**

```bash
npx vitest run components/ui/size-scale.test.tsx
```

Expected: FAIL — `size="cta"` is not assignable to the existing size union.

- [ ] **Step 3: Add the size and the variant**

In `components/ui/button.tsx`, add one entry to the `size` variants object, after `"icon-lg"`:

```ts
        // The customer-flow primary action: a full-width brand pill. Promoted from a
        // `ctaClass` string copy-pasted into four files, which overrode the whole size
        // system including the radius. Deliberately carries no margin — spacing is the
        // call site's job.
        cta: "h-auto w-full rounded-full py-3.5 text-base font-bold",
        // Dimensions for a full-width text action stacked under a CTA.
        block: "h-auto w-full p-0 text-sm font-semibold",
```

and one entry to the `variant` variants object, after `link`:

```ts
        // The muted, dotted-underline secondary action ("edit", "back"). Distinct from
        // `link`, which is primary-coloured, solid and underlined only on hover.
        // `hover:text-foreground` is a DELIBERATE addition, not carried over: the old
        // linkClass had no hover rule, so these links did not respond to the cursor at
        // all. Approved by Gabriel on 2026-08-10 as the one intended appearance change in
        // an otherwise byte-for-byte refactor.
        "subtle-link":
          "text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-foreground",
```

- [ ] **Step 4: Run the test to verify it passes**

```bash
npx vitest run components/ui/size-scale.test.tsx
```

Expected: PASS, 7 tests.

- [ ] **Step 5: Retire the duplicated strings in all four files**

In each of `components/Calculator.tsx`, `components/file-help/FileHelpIntro.tsx`, `components/file-help/HmrcBoxGuide.tsx` and `components/file-help/PrepareReturnForm.tsx`, delete the local `ctaClass` / `linkClass` constants **and their now-inaccurate comments** (including `FileHelpIntro.tsx:22`, which explains why the string was inlined — that reason no longer holds).

Then rewrite each call site:

```tsx
// was: <Button className={ctaClass}>
<Button size="cta" className="mt-5">

// was: <Button variant="link" className={linkClass}>
<Button variant="subtle-link" size="block" className="mt-3">
```

The margins are carried over **verbatim from each file's own copy** — do not assume they
match. `mt-5` holds for every `ctaClass` site, and `mt-3` for every `linkClass` site
**except `HmrcBoxGuide.tsx:51`, whose copy is `mt-6`**. Read each constant before deleting
it. Where a call site already sets its own `className`, merge rather than replace.

- [ ] **Step 6: Verify no orphans**

```bash
grep -rn "ctaClass\|linkClass" components app
```

Expected: only `components/site/Footer.tsx` and `components/billing/CardMandateForm.tsx`.
Those two carry their **own** unrelated constants of the same name — Footer's is applied to
a `<Link>` rather than a Button, and CardMandateForm sits in the unmounted billing flow.
Both are outside this PR's customer-flow scope; leave them alone. Anything else in the
output is an orphan from this task and must be fixed.

```bash
npm run typecheck && npm run lint && npm test
```

Expected: all clean. `components/Calculator.test.tsx` still 8 passing, `components/file-help/PrepareReturnForm.test.tsx` still 3 passing.

- [ ] **Step 7: Commit**

```bash
git add components/ui/button.tsx components/ui/size-scale.test.tsx components/Calculator.tsx components/file-help/FileHelpIntro.tsx components/file-help/HmrcBoxGuide.tsx components/file-help/PrepareReturnForm.tsx
git commit -m "feat(ui): promote the duplicated CTA and link styles to Button variants"
```

---

## Task 4: Replace Radix Slot with Base UI `useRender`

**Files:**
- Modify: `components/ui/form.tsx:3` and its `FormControl`, `package.json`
- Test: `components/ui/form.test.tsx` (create), `test/no-radix.test.ts` (create)

**Interfaces:**
- Consumes: nothing.
- Produces: `FormControl` keeps its exact call-site shape — `<FormControl><Input {...field} /></FormControl>` — and still applies `id`, `aria-describedby` and `aria-invalid` to its single child element.

**Context:** `@radix-ui/react-slot` at `components/ui/form.tsx:3` is the **only** Radix import in `components/`, `lib/`, `app/` and `hooks/`. `@base-ui/react` exports `useRender` (confirmed in `node_modules/@base-ui/react/index.d.ts`), whose `props` parameter merges onto the rendered element exactly as Slot's prop-cloning does — event handlers merged, `className` joined, other props overwritten.

- [ ] **Step 1: Write the failing behaviour test**

Create `components/ui/form.test.tsx`:

```tsx
// @vitest-environment jsdom

/**
 * FormControl is what wires a control to its label, description and error text. It was
 * built on Radix's Slot; this asserts the wiring survives the move to Base UI's
 * useRender, because a broken aria-describedby is invisible on screen.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";

function Harness({ error }: { error?: string }) {
  const form = useForm<{ nickname: string }>({
    defaultValues: { nickname: "" },
    // Seed the error directly rather than driving a submit — the assertion is about
    // wiring, not about validation.
    errors: error ? { nickname: { type: "manual", message: error } } : undefined,
  });
  return (
    <Form {...form}>
      <FormField
        control={form.control}
        name="nickname"
        render={({ field }) => (
          <FormItem>
            <FormLabel>Nickname</FormLabel>
            <FormControl>
              <Input {...field} />
            </FormControl>
            <FormDescription>What your mates call you.</FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
    </Form>
  );
}

afterEach(cleanup);

describe("FormControl", () => {
  it("gives the control the id its label points at", () => {
    render(<Harness />);
    const input = screen.getByLabelText("Nickname");
    expect(input.id).toBeTruthy();
    expect(screen.getByText("Nickname").getAttribute("for")).toBe(input.id);
  });

  it("describes the control by its description when valid", () => {
    render(<Harness />);
    const input = screen.getByLabelText("Nickname");
    expect(input.getAttribute("aria-invalid")).toBe("false");
    const describedBy = input.getAttribute("aria-describedby") ?? "";
    expect(describedBy).toBe(
      screen.getByText("What your mates call you.").id,
    );
  });

  it("adds the message to aria-describedby and flags invalid when errored", () => {
    render(<Harness error="Tell us your nickname." />);
    const input = screen.getByLabelText("Nickname");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const describedBy = input.getAttribute("aria-describedby") ?? "";
    expect(describedBy).toContain(
      screen.getByText("What your mates call you.").id,
    );
    expect(describedBy).toContain(
      screen.getByText("Tell us your nickname.").id,
    );
  });
});
```

- [ ] **Step 2: Run it against the current Slot implementation**

```bash
npx vitest run components/ui/form.test.tsx
```

Expected: PASS, 3 tests. This is the characterisation baseline — it must pass **before** the change so that a regression after it is unambiguous. If it fails now, stop: the test is wrong, not the code, and it must be corrected before proceeding.

- [ ] **Step 3: Commit the characterisation test on its own**

```bash
git add components/ui/form.test.tsx
git commit -m "test(ui): characterise FormControl's accessibility wiring"
```

- [ ] **Step 4: Write the Radix guard test**

Create `test/no-radix.test.ts`:

```ts
/**
 * The app migrated from Radix to Base UI. One import survived in components/ui/form.tsx
 * and held @radix-ui/react-slot in the dependency tree; this fails if either the import
 * or the dependency comes back. Base UI's `render` prop and `useRender` cover every case
 * Radix's asChild/Slot did, and mixing the two libraries' polymorphism conventions in one
 * codebase is how the wrong one gets reached for.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOTS = ["components", "lib", "app", "hooks"];
const SOURCE = /\.(ts|tsx)$/;

function sourceFiles(dir: string): string[] {
  let found: string[] = [];
  for (const entry of readdirSync(dir)) {
    // Skip dot-directories: .claude/worktrees holds throwaway checkouts of this
    // whole tree, and walking them would scan every file twice.
    if (entry.startsWith(".") || entry === "node_modules") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      found = found.concat(sourceFiles(path));
    } else if (SOURCE.test(entry)) {
      found.push(path);
    }
  }
  return found;
}

describe("no Radix", () => {
  it("has no @radix-ui import in the source tree", () => {
    const offenders = ROOTS.flatMap((root) => sourceFiles(root)).filter((file) =>
      readFileSync(file, "utf8").includes("@radix-ui"),
    );
    expect(offenders).toEqual([]);
  });

  it("has no @radix-ui entry in package.json", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const named = [
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
    ].filter((name) => name.startsWith("@radix-ui/"));
    expect(named).toEqual([]);
  });

  // Without this, emptying ROOTS would make the first assertion pass vacuously.
  it("actually scans a non-trivial number of files", () => {
    expect(ROOTS.flatMap((root) => sourceFiles(root)).length).toBeGreaterThan(
      200,
    );
  });
});
```

- [ ] **Step 5: Run it to make sure it fails**

```bash
npx vitest run test/no-radix.test.ts
```

Expected: FAIL on both of the first two — `offenders` is `["components/ui/form.tsx"]` and `named` is `["@radix-ui/react-slot"]`. The third should pass.

- [ ] **Step 6: Rewrite `FormControl` on `useRender`**

In `components/ui/form.tsx`, delete the `import { Slot } from "@radix-ui/react-slot";` line and add:

```tsx
import { useRender } from "@base-ui/react/use-render";
```

Then replace the whole `FormControl` function:

```tsx
/**
 * Applies a field's accessibility wiring to whatever single element it wraps. Built on
 * Base UI's useRender rather than Radix's Slot: same prop-merging behaviour (handlers
 * merged, className joined, other props overwritten), one fewer UI library in the tree.
 */
function FormControl({
  children,
  ...props
}: { children: React.ReactElement } & React.HTMLAttributes<HTMLElement>) {
  const { error, formItemId, formDescriptionId, formMessageId } =
    useFormField();

  return useRender({
    render: children,
    props: {
      "data-slot": "form-control",
      id: formItemId,
      "aria-describedby": !error
        ? `${formDescriptionId}`
        : `${formDescriptionId} ${formMessageId}`,
      "aria-invalid": !!error,
      ...props,
    },
  });
}
```

- [ ] **Step 7: Drop the dependency**

```bash
npm uninstall @radix-ui/react-slot
```

- [ ] **Step 8: Run both tests to verify they pass**

```bash
npx vitest run test/no-radix.test.ts components/ui/form.test.tsx
```

Expected: PASS, 6 tests. The three `form.test.tsx` assertions passing **unchanged** across the implementation swap is the whole point — the wiring is provably identical.

- [ ] **Step 9: Verify the whole suite**

Every form in the app routes through `FormControl`, so this is the broad blast radius.

```bash
npm run typecheck && npm run lint && npm test
```

Expected: all clean. `package-lock.json` will have changed.

- [ ] **Step 10: Commit**

```bash
git add components/ui/form.tsx test/no-radix.test.ts package.json package-lock.json
git commit -m "refactor(ui): drop Radix Slot for Base UI useRender"
```

---

## Task 5: Rebuild `form.tsx`'s presentational parts on `Field`

**Files:**
- Modify: `components/ui/form.tsx`
- Test: `components/ui/form.test.tsx` (unchanged — it must keep passing)

**Interfaces:**
- Consumes: `Field`, `FieldLabel`, `FieldDescription`, `FieldError` from `@/components/ui/field` (Task 1).
- Produces: `FormItem`, `FormLabel`, `FormDescription`, `FormMessage` keep their **exported names and call-site shapes**. `FormItem` gains an optional `orientation?: "vertical" | "horizontal" | "responsive"` forwarded to `Field`.

**The one thing that must not be lost:** `FormMessage` currently renders `<p id={formMessageId}>`. `FieldError` renders a `<div role="alert">` and does **not** accept an id of its own beyond spread props. The id must be passed explicitly or `aria-describedby` points at nothing — which the Task 4 tests will catch.

- [ ] **Step 1: Confirm the baseline is green**

```bash
npx vitest run components/ui/form.test.tsx
```

Expected: PASS, 3 tests. These are the contract for this task; they are not modified.

- [ ] **Step 2: Rewrite the four presentational components**

In `components/ui/form.tsx`, add the import:

```tsx
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
```

Remove the now-unused `import { Label } from "@/components/ui/label";` and `import { cn } from "@/lib/utils";` only if nothing else in the file still uses them — check before deleting.

Replace the four functions:

```tsx
/**
 * One field's layout. Delegates to the registry's Field so label, description and error
 * rhythm is defined in one place rather than restated per screen.
 */
function FormItem({
  className,
  ...props
}: React.ComponentProps<typeof Field>) {
  const id = React.useId();

  return (
    <FormItemContext.Provider value={{ id }}>
      <Field data-slot="form-item" className={className} {...props} />
    </FormItemContext.Provider>
  );
}

function FormLabel({
  className,
  ...props
}: React.ComponentProps<typeof FieldLabel>) {
  const { error, formItemId } = useFormField();

  return (
    <FieldLabel
      data-slot="form-label"
      data-error={!!error}
      className={cn("data-[error=true]:text-destructive", className)}
      htmlFor={formItemId}
      {...props}
    />
  );
}

function FormDescription({
  className,
  ...props
}: React.ComponentProps<typeof FieldDescription>) {
  const { formDescriptionId } = useFormField();

  return (
    <FieldDescription
      data-slot="form-description"
      id={formDescriptionId}
      className={className}
      {...props}
    />
  );
}

function FormMessage({
  className,
  ...props
}: React.ComponentProps<typeof FieldError>) {
  const { error, formMessageId } = useFormField();
  const body = error ? String(error?.message ?? "") : props.children;

  if (!body) {
    return null;
  }

  return (
    // The id is explicit and load-bearing: FormControl's aria-describedby points at it.
    <FieldError
      data-slot="form-message"
      id={formMessageId}
      className={className}
      {...props}
    >
      {body}
    </FieldError>
  );
}
```

Note `FormItem` no longer applies `grid gap-2` — `Field` supplies `flex w-full flex-col gap-2` through `fieldVariants`, which is the same rhythm from the shared source.

- [ ] **Step 3: Run the contract test**

```bash
npx vitest run components/ui/form.test.tsx
```

Expected: PASS, 3 tests, unmodified.

- [ ] **Step 4: Run the whole suite — this touches every form in the app**

```bash
npm run typecheck && npm run lint && npm test
```

Expected: all clean, 1591+ passing. If a component test fails on markup shape (for example a query expecting a `<p>` where a `<div role="alert">` now renders), the **test** is updated to query by text or role rather than tag — do not reintroduce the `<p>`.

- [ ] **Step 5: Commit**

```bash
git add components/ui/form.tsx
git commit -m "refactor(ui): express form fields through the Field primitive"
```

---

## Task 6: The `SegmentedRadio` primitive

**Files:**
- Create: `components/ui/segmented-radio.tsx`, `components/ui/segmented-radio.test.tsx`

**Interfaces:**
- Consumes: `@base-ui/react/radio`, `@base-ui/react/radio-group`, `cn` from `@/lib/utils`.
- Produces:
  - `SegmentedRadio(props: RadioGroup.Props)` — the group. Renders `role="radiogroup"`. Key props: `value` (pass `null` for "nothing selected"), `onValueChange(value, eventDetails)`, `aria-label`, `aria-invalid`.
  - `SegmentedRadioItem(props: Radio.Root.Props)` — one segment. Requires `value`. Renders `role="radio"` on a `<span>` with a hidden `<input>` beside it, and exposes `data-checked` when selected.

**Why not `ToggleGroup`:** Base UI's `ToggleGroup` renders `aria-pressed` buttons in a `role="group"`. A screen reader announces "No, pressed", never "selected, 1 of 2", and the group carries no `required` or `aria-invalid` semantics and no arrow-key roving focus. These controls answer mandatory either/or questions on a tax return, so radio is the correct contract. The appearance is identical.

- [ ] **Step 1: Write the failing test**

Create `components/ui/segmented-radio.test.tsx`:

```tsx
// @vitest-environment jsdom

/**
 * A segmented control with radio semantics. The assertions that matter are about the
 * ABSENCE of a selection: this control answers mandatory tax questions where a
 * pre-selected option is a statement the customer never made, and a wrong default
 * renders perfectly.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import {
  SegmentedRadio,
  SegmentedRadioItem,
} from "@/components/ui/segmented-radio";

function renderControl(
  value: string | null,
  onValueChange: (value: string) => void = () => {},
) {
  return render(
    <SegmentedRadio
      aria-label="Did this business start after 5 April 2025?"
      value={value}
      onValueChange={onValueChange}
    >
      <SegmentedRadioItem value="no">No</SegmentedRadioItem>
      <SegmentedRadioItem value="yes">Yes</SegmentedRadioItem>
    </SegmentedRadio>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("SegmentedRadio", () => {
  it("is a radiogroup, not a button group", () => {
    renderControl(null);
    expect(
      screen.getByRole("radiogroup", {
        name: /did this business start after 5 april 2025/i,
      }),
    ).toBeTruthy();
  });

  it("offers both options as radios", () => {
    renderControl(null);
    expect(screen.getByRole("radio", { name: "No" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Yes" })).toBeTruthy();
  });

  it("selects NOTHING when the value is null", () => {
    renderControl(null);
    const checked = screen
      .getAllByRole("radio")
      .filter((r) => r.getAttribute("aria-checked") === "true");
    expect(checked).toEqual([]);
  });

  it("marks only the matching option when a value is set", () => {
    renderControl("yes");
    expect(
      screen.getByRole("radio", { name: "Yes" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      screen.getByRole("radio", { name: "No" }).getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("reports the chosen value", () => {
    const onValueChange = vi.fn();
    renderControl(null, onValueChange);
    fireEvent.click(screen.getByRole("radio", { name: "Yes" }));
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange.mock.calls[0][0]).toBe("yes");
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

```bash
npx vitest run components/ui/segmented-radio.test.tsx
```

Expected: FAIL — `Failed to resolve import "@/components/ui/segmented-radio"`.

- [ ] **Step 3: Write the component**

Create `components/ui/segmented-radio.tsx`:

```tsx
"use client";

import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";

import { cn } from "@/lib/utils";

/**
 * A radio group drawn as a segmented control: options sit side by side in one bordered
 * track and the selected one fills with the brand colour.
 *
 * Built on Radio rather than ToggleGroup on purpose. A toggle group announces "pressed"
 * instead of "selected, 1 of 2" and carries no required/invalid semantics — wrong for
 * the mandatory either/or questions on a tax return, where the paper form prints
 * "you must put 'X' in one box".
 *
 * Pass `value={null}` for "nothing chosen yet". There is no default: a pre-selected
 * option would state something the customer never said.
 */
function SegmentedRadio({ className, ...props }: RadioGroupPrimitive.Props) {
  return (
    <RadioGroupPrimitive
      data-slot="segmented-radio"
      className={cn(
        "inline-flex w-full items-stretch gap-1 rounded-lg border border-input bg-muted/40 p-1 transition-colors sm:w-auto",
        "aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20",
        className,
      )}
      {...props}
    />
  );
}

/** One segment. `value` identifies it within the group. */
function SegmentedRadioItem({
  className,
  children,
  ...props
}: RadioPrimitive.Root.Props) {
  return (
    <RadioPrimitive.Root
      data-slot="segmented-radio-item"
      className={cn(
        "flex h-9 flex-1 cursor-default items-center justify-center rounded-[min(var(--radius-md),10px)] px-4 text-sm font-medium text-muted-foreground transition-colors outline-none select-none",
        "hover:text-foreground",
        "focus-visible:ring-3 focus-visible:ring-ring/50",
        "data-checked:bg-primary data-checked:text-primary-foreground data-checked:shadow-sm",
        "data-disabled:pointer-events-none data-disabled:opacity-50",
        "sm:min-w-20 sm:flex-none",
        className,
      )}
      {...props}
    >
      {children}
    </RadioPrimitive.Root>
  );
}

export { SegmentedRadio, SegmentedRadioItem };
```

- [ ] **Step 4: Run the test to verify it passes**

```bash
npx vitest run components/ui/segmented-radio.test.tsx
```

Expected: PASS, 5 tests.

**If the "reports the chosen value" case fails** because jsdom does not deliver the click to Base UI's hidden input, click the input instead of the span — replace that line with:

```tsx
fireEvent.click(
  screen.getByRole("radio", { name: "Yes" }).parentElement?.querySelector(
    "input",
  ) as HTMLInputElement,
);
```

Do not weaken any of the other four assertions to make this one pass.

- [ ] **Step 5: Verify and commit**

```bash
npm run typecheck && npm run lint && npm test
```

```bash
git add components/ui/segmented-radio.tsx components/ui/segmented-radio.test.tsx
git commit -m "feat(ui): add a segmented radio control"
```

---

## Task 7: The `ChoiceRow` field

**Files:**
- Create: `components/file-help/fields/ChoiceRow.tsx`, `components/file-help/fields/ChoiceRow.test.tsx`

**Interfaces:**
- Consumes: `SegmentedRadio`, `SegmentedRadioItem` (Task 6); `FormField`, `FormItem`, `FormControl`, `FormMessage` from `@/components/ui/form` (Tasks 4–5).
- Produces:
  ```tsx
  ChoiceRow<TFieldValues extends FieldValues>(props: {
    control: Control<TFieldValues>;
    name: FieldPath<TFieldValues>;
    question: string;
    options?: readonly { value: string; label: string }[];
  }): React.ReactElement
  ```
  plus `export const CHOICE_UNANSWERED = ""` and `export const YES_NO_OPTIONS`.

**Why no `FormLabel`:** `FormLabel` sets `htmlFor={formItemId}`, and `FormControl` puts that id on the `SegmentedRadio`, which is a `<div role="radiogroup">`. `htmlFor` must reference a labelable element, so the accessible name comes from `aria-label` on the group instead.

- [ ] **Step 1: Write the failing test**

Create `components/file-help/fields/ChoiceRow.test.tsx`:

```tsx
// @vitest-environment jsdom

/**
 * The react-hook-form binding for a segmented question row. The assertion that carries
 * the weight is that an UNANSWERED field selects nothing — see the constraint in
 * PrepareReturnForm about pre-selected answers on a signed return.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../../test/dom-stubs";
import { Form } from "@/components/ui/form";
import {
  CHOICE_UNANSWERED,
  ChoiceRow,
} from "@/components/file-help/fields/ChoiceRow";

const QUESTION = "Did this business cease before 6 April 2026?";

function Harness({ onValues }: { onValues?: (v: string) => void }) {
  const form = useForm<{ ceased: string }>({
    defaultValues: { ceased: CHOICE_UNANSWERED },
  });
  const value = form.watch("ceased");
  onValues?.(value);
  return (
    <Form {...form}>
      <ChoiceRow control={form.control} name="ceased" question={QUESTION} />
    </Form>
  );
}

afterEach(cleanup);

describe("ChoiceRow", () => {
  it("asks the question as the group's accessible name", () => {
    render(<Harness />);
    expect(
      screen.getByRole("radiogroup", { name: QUESTION }),
    ).toBeTruthy();
  });

  it("selects nothing while the field is unanswered", () => {
    render(<Harness />);
    const checked = screen
      .getAllByRole("radio")
      .filter((r) => r.getAttribute("aria-checked") === "true");
    expect(checked).toEqual([]);
  });

  it("offers No before Yes, matching the printed form", () => {
    render(<Harness />);
    const names = screen
      .getAllByRole("radio")
      .map((r) => r.textContent?.trim());
    expect(names).toEqual(["No", "Yes"]);
  });

  it("writes the chosen answer into the form", () => {
    let latest = "";
    render(<Harness onValues={(v) => { latest = v; }} />);
    fireEvent.click(screen.getByRole("radio", { name: "Yes" }));
    expect(latest).toBe("yes");
  });
});
```

- [ ] **Step 2: Run it to make sure it fails**

```bash
npx vitest run components/file-help/fields/ChoiceRow.test.tsx
```

Expected: FAIL — `Failed to resolve import "@/components/file-help/fields/ChoiceRow"`.

- [ ] **Step 3: Write the component**

Create `components/file-help/fields/ChoiceRow.tsx`:

```tsx
"use client";

import type { Control, FieldPath, FieldValues } from "react-hook-form";

import {
  SegmentedRadio,
  SegmentedRadioItem,
} from "@/components/ui/segmented-radio";
import {
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from "@/components/ui/form";

/**
 * The sentinel for "not answered yet". Must stay distinguishable from a real answer:
 * a question defaulted to "no" is a statement the customer never made on a return they
 * sign. Mirrors UNANSWERED in PrepareReturnForm.
 */
export const CHOICE_UNANSWERED = "";

export const YES_NO_OPTIONS = [
  // No first, matching the order the printed form reads and the answer most
  // subcontractors give — but nothing is pre-selected either way.
  { value: "no", label: "No" },
  { value: "yes", label: "Yes" },
] as const;

/**
 * One question rendered as a row: the question on the left, a segmented control on the
 * right, separated from its neighbours by a hairline. Below `sm` the control drops
 * beneath the question and goes full width.
 *
 * There is deliberately no FormLabel. FormLabel sets htmlFor to the id FormControl puts
 * on the control, and the control here is a <div role="radiogroup"> — not a labelable
 * element. The group's aria-label carries the accessible name instead.
 */
function ChoiceRow<TFieldValues extends FieldValues>({
  control,
  name,
  question,
  options = YES_NO_OPTIONS,
}: {
  control: Control<TFieldValues>;
  name: FieldPath<TFieldValues>;
  question: string;
  options?: readonly { value: string; label: string }[];
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        // A `//` comment, NOT a `{/* */}` one: this sits inside the arrow function's
        // parens, outside any JSX element, where JSX-comment syntax is a parse error.
        //
        // `sm:*:w-auto` is load-bearing: Field's default vertical orientation sets
        // `*:w-full` on every child, which would stretch the segmented control across
        // the row and make `justify-between` a no-op. Field also ships a `responsive`
        // orientation, but its breakpoints are container queries scoped to
        // `@container/field-group`, so it only works inside a FieldGroup — a viewport
        // breakpoint matches the rest of this app.
        <FormItem className="gap-3 border-b border-border py-4 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:*:w-auto">
          <div className="flex flex-col gap-1 sm:flex-1">
            <span className="text-sm">{question}</span>
            <FormMessage />
          </div>
          <FormControl>
            <SegmentedRadio
              aria-label={question}
              value={field.value || null}
              // Base UI clears to null; the schema works in strings, so map it back.
              onValueChange={(value) =>
                field.onChange(value ?? CHOICE_UNANSWERED)
              }
            >
              {options.map((option) => (
                <SegmentedRadioItem key={option.value} value={option.value}>
                  {option.label}
                </SegmentedRadioItem>
              ))}
            </SegmentedRadio>
          </FormControl>
        </FormItem>
      )}
    />
  );
}

export { ChoiceRow };
```

- [ ] **Step 4: Run the test to verify it passes**

```bash
npx vitest run components/file-help/fields/ChoiceRow.test.tsx
```

Expected: PASS, 4 tests.

- [ ] **Step 5: Verify and commit**

```bash
npm run typecheck && npm run lint && npm test
```

```bash
git add components/file-help/fields/ChoiceRow.tsx components/file-help/fields/ChoiceRow.test.tsx
git commit -m "feat(file-help): add the ChoiceRow question field"
```

---

## Task 8: Swap the eleven questions onto `ChoiceRow`

**Files:**
- Modify: `components/file-help/PrepareReturnForm.tsx` — delete `YesNoField` (lines 251–289), update the two call sites blocks (around lines 753–778 and 800–809)
- Modify: `components/file-help/PrepareReturnForm.test.tsx`

**Interfaces:**
- Consumes: `ChoiceRow` (Task 7).
- Produces: no new exports. The submitted payload is unchanged.

**Scope note:** eleven questions in total — the nine from `SA100_TR2_QUESTIONS` plus `startedInYear` and `ceasedInYear`. All eleven move; leaving the trading-period pair as dropdowns would put two visual languages on one screen.

- [ ] **Step 1: Update the test's question locator**

In `components/file-help/PrepareReturnForm.test.tsx`, replace the `questionControl` helper and its doc comment:

```tsx
/**
 * The radio group for one TR2 question, found by its accessible name. The label is
 * escaped before it becomes a pattern — "Residence and foreign income (FIG)" is a valid
 * regex that matches something else entirely, so an unescaped query fails on the form's
 * real wording.
 */
const questionControl = (label: string) =>
  screen.getAllByRole("radiogroup", {
    name: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
  })[0];
```

- [ ] **Step 2: Rewrite the "pre-selects NOTHING" assertion**

There is no placeholder any more — the absence of a default is now visible as zero checked radios. Replace that whole `it` block:

```tsx
  it("pre-selects NOTHING — an unanswered question is not a No", () => {
    // The whole point of this rework. A defaulted "No" is a statement the subbie
    // never made on a return they sign, and it renders perfectly if it regresses —
    // the same discipline 5Q/6Q already follows, for the same reason.
    renderForm();
    for (const { label } of SA100_TR2_QUESTIONS) {
      const chosen = Array.from(
        questionControl(label).querySelectorAll('[role="radio"]'),
      ).filter((radio) => radio.getAttribute("aria-checked") === "true");
      expect(chosen).toEqual([]);
    }
  });
```

- [ ] **Step 3: Update the stale scope comment in the test file's header**

The header docblock says *"Driving the Select through its options is also not attempted here: the repo has no `user-event` dependency and adding one to open a listbox would buy less than the route-level coverage already gives."* That is no longer true — there is no listbox to open. Replace that sentence with:

```
 * The control is now a segmented radio group rather than a dropdown, so an option can be
 * chosen with a plain click; `components/file-help/fields/ChoiceRow.test.tsx` covers that
 * binding. What a Yes answer DOES remains the route's business, asserted there.
```

- [ ] **Step 4: Run the tests to verify they fail**

```bash
npx vitest run components/file-help/PrepareReturnForm.test.tsx
```

Expected: FAIL. The first two cases fail because no element has `role="radiogroup"` — the form still renders comboboxes. The third ("refuses to submit") should still pass, since it queries by error text.

- [ ] **Step 5: Delete `YesNoField` and its imports**

In `components/file-help/PrepareReturnForm.tsx`, delete the entire `YesNoField` function (lines 251–289) and add:

```tsx
import { ChoiceRow } from "@/components/file-help/fields/ChoiceRow";
```

Then remove `Select`, `SelectContent`, `SelectItem`, `SelectTrigger`, `SelectValue` from the `@/components/ui/select` import **only if nothing else in the file uses them** — check first with `grep -n "SelectTrigger\|SelectItem" components/file-help/PrepareReturnForm.tsx` after the deletion.

- [ ] **Step 6: Swap the trading-period pair**

In the "When did you trade?" block, replace each `<YesNoField … />` with `<ChoiceRow … />`. The props are identical:

```tsx
            <ChoiceRow
              control={form.control}
              name="startedInYear"
              question="Did this business start after 5 April 2025?"
            />
```

and

```tsx
            <ChoiceRow
              control={form.control}
              name="ceasedInYear"
              question="Did this business cease before 6 April 2026?"
            />
```

Leave the two conditional `<TradingDateField />` blocks and their `form.watch(...) === "yes"` guards exactly as they are.

Change the wrapping `<div className="mt-3 grid gap-3">` to `<div className="mt-3">` — `ChoiceRow` supplies its own row padding and hairlines, so the grid gap would double the spacing.

- [ ] **Step 7: Swap the nine TR2 questions**

```tsx
          <div className="mt-3">
            {SA100_TR2_QUESTIONS.map(({ key, number, label }) => (
              <ChoiceRow
                key={key}
                control={form.control}
                name={key}
                question={`${number}. ${label}`}
              />
            ))}
          </div>
```

- [ ] **Step 8: Run the tests to verify they pass**

```bash
npx vitest run components/file-help/PrepareReturnForm.test.tsx
```

Expected: PASS, 3 tests. In particular the third must still find `SA100_TR2_QUESTIONS.length + 2` copies of "please answer yes or no" — eleven questions, eleven messages.

- [ ] **Step 9: Verify the payload is unchanged**

The whole point is that this is presentational. Confirm the submit path is untouched:

```bash
git diff components/file-help/PrepareReturnForm.tsx | grep -n "^[+-]" | grep -v "^[+-][+-]"
```

Read the output. Every changed line should be in `YesNoField`'s deletion, the imports, or the two question blocks. If any line inside `onSubmit`, the zod schema, or the `defaultValues` object appears, revert that hunk — it is out of scope.

- [ ] **Step 10: Full verification and commit**

```bash
npm run typecheck && npm run lint && npm test
```

```bash
git add components/file-help/PrepareReturnForm.tsx components/file-help/PrepareReturnForm.test.tsx
git commit -m "feat(file-help): answer the Yes/No questions with a segmented control"
```

---

## Task 9: Section rhythm and the answered counter

**Files:**
- Modify: `components/file-help/PrepareReturnForm.tsx` — the "What makes up your return?" block
- Modify: `components/file-help/PrepareReturnForm.test.tsx`

**Interfaces:**
- Consumes: `FieldSet`, `FieldLegend`, `FieldDescription` from `@/components/ui/field` (Task 1); `SA100_TR2_QUESTIONS` and `UNANSWERED` already in scope.
- Produces: no new exports.

**Scope note:** the counter is presentational only. It does **not** gate submission — the existing zod validation stays the sole authority on completeness.

- [ ] **Step 1: Write the failing test**

Append to `components/file-help/PrepareReturnForm.test.tsx`, inside the existing `describe`:

```tsx
  it("shows how many of the nine have been answered", () => {
    // Nine questions on one screen is enough that "have I done them all?" is a real
    // question. The counter answers it; it does not gate anything — validation still
    // does that.
    renderForm();
    expect(screen.getByText(/0 of 9 answered/i)).toBeTruthy();

    const first = questionControl(SA100_TR2_QUESTIONS[0].label);
    fireEvent.click(
      Array.from(first.querySelectorAll('[role="radio"]')).find(
        (radio) => radio.textContent?.trim() === "No",
      ) as HTMLElement,
    );

    expect(screen.getByText(/1 of 9 answered/i)).toBeTruthy();
  });
```

- [ ] **Step 2: Run it to make sure it fails**

```bash
npx vitest run components/file-help/PrepareReturnForm.test.tsx -t "answered"
```

Expected: FAIL — `Unable to find an element with the text: /0 of 9 answered/i`.

- [ ] **Step 3: Compute the count**

In `PrepareReturnForm`, near the other `form.watch` calls, add:

```tsx
  // Presentational only — the zod schema remains the authority on completeness. Watching
  // the canonical key list rather than a hard-coded nine keeps this from drifting if a
  // question is added to SA100_TR2_QUESTIONS.
  const tr2Answered = form
    .watch(SA100_TR2_QUESTIONS.map(({ key }) => key))
    .filter((answer) => answer !== UNANSWERED).length;
```

- [ ] **Step 4: Rebuild the section on `FieldSet`**

Replace the "What makes up your return?" block's wrapper. The heading, the copy and the question list are unchanged in wording — only the containers change.

```tsx
        <FieldSet className="mt-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <FieldLegend>What makes up your return?</FieldLegend>
            <span className="text-muted-foreground text-sm tabular-nums">
              {tr2Answered} of {SA100_TR2_QUESTIONS.length} answered
            </span>
          </div>
          <FieldDescription>
            Page TR 2 of the return asks these nine questions, and HMRC needs an
            answer to every one. Answer them honestly — if any answer other than
            Self-employment is Yes, your return needs extra pages we can&apos;t
            prepare yet, and we&apos;ll tell you who to speak to. Most
            subcontractors answer Yes to Self-employment and No to the rest.
          </FieldDescription>
          <div>
            {SA100_TR2_QUESTIONS.map(({ key, number, label }) => (
              <ChoiceRow
                key={key}
                control={form.control}
                name={key}
                question={`${number}. ${label}`}
              />
            ))}
          </div>
        </FieldSet>
```

Add the import:

```tsx
import {
  FieldDescription,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
```

Note `FieldLegend` renders a `<legend>`, which is only valid inside a `<fieldset>` — that is exactly what `FieldSet` renders, so the pairing is required, not optional.

- [ ] **Step 5: Apply the same rhythm to the trading-period block**

Replace that block's `<div className="mt-6"><h3 …>…</h3><p …>…</p>` with the same `FieldSet` / `FieldLegend` / `FieldDescription` shape, keeping its wording verbatim. It gets no counter — two questions do not need one.

- [ ] **Step 6: Run the tests to verify they pass**

```bash
npx vitest run components/file-help/PrepareReturnForm.test.tsx
```

Expected: PASS, 4 tests.

**If the counter does not advance to "1 of 9"** after the click, the click is not reaching Base UI's hidden input — apply the same fallback as Task 6 Step 4 and click the `input` inside the radio instead.

- [ ] **Step 7: Full verification and commit**

```bash
npm run typecheck && npm run lint && npm test
```

```bash
git add components/file-help/PrepareReturnForm.tsx components/file-help/PrepareReturnForm.test.tsx
git commit -m "feat(file-help): give the TR2 section one rhythm and a progress count"
```

---

## Task 10: Full verification and the PR

**Files:** none modified.

- [ ] **Step 1: Run the complete gauntlet**

```bash
npm test && npm run typecheck && npm run lint && npm run build
```

Expected: all four clean. `npm run build` needs the `npm ci` from Task 1 Step 1 — Turbopack will not resolve from the parent checkout.

**Do not run `npm run cf-typegen`.** Regenerating `cloudflare-env.d.ts` makes `Response.json()` return `unknown` and fails the build inside `PrepareReturnForm.tsx`. If that file has appeared, delete it.

- [ ] **Step 2: Validate the Cloudflare worker bundle**

This PR changes `package.json`, so the bundle is affected.

```bash
npm run preview
```

Expected: the worker builds and serves. Stop it once it is up.

- [ ] **Step 3: Check the size overrides this PR was meant to remove**

```bash
grep -n "h-11" components/file-help/PrepareReturnForm.tsx
```

Any remaining `h-11` on an `Input` in this file should become `size="lg"`. Remaining `h-11` on other files is expected — those screens belong to PRs 2–5.

- [ ] **Step 4: Re-check the two invariants this PR does not touch**

Spec §7 lists four. Two are asserted by the new tests; these two are asserted by
**existing** tests that must still be green, and they are named here so that "the suite
passed" is a specific claim rather than a general one.

```bash
npx vitest run lib/calculator/clamp-step.test.ts lib/calculator/use-step-url.test.tsx
```

Expected: PASS. `clampStep` must still never return `prepare_return` — a restore lands on
the declaration gate and asks again.

```bash
grep -n "confirmed" components/file-help/PrepareReturnForm.tsx | head -20
```

Confirm the four declaration confirmations are still hard-coded `true` and that
`PrepareReturnForm` still has exactly one mount path, through `DeclarationGate`'s
`onConfirmed`. Nothing in this PR should have changed either, and if the grep shows
otherwise, stop.

- [ ] **Step 5: Confirm the diff matches the plan**

```bash
git diff develop --stat
```

Expected files only: the seven added `components/ui/*` primitives, `segmented-radio.tsx` + test, `size-scale.test.tsx`, `form.tsx` + test, `no-radix.test.ts`, `input.tsx`, `textarea.tsx`, `select.tsx`, `button.tsx`, `Calculator.tsx`, `FileHelpIntro.tsx`, `HmrcBoxGuide.tsx`, `ChoiceRow.tsx` + test, `PrepareReturnForm.tsx` + test, `package.json`, `package-lock.json`.

- [ ] **Step 6: Open the PR**

Use the repo's `/commit-push-pr` command, which runs the pre-PR checks and refuses to open the PR if they fail. The PR title **is** the squashed commit message, so it must be a Conventional Commit:

```
feat(ui): replace the Yes/No dropdowns with an accessible segmented control
```

Body should state: the primitives added, that `@radix-ui/react-slot` is gone, that the segmented control is radio-based and why, and that PRs 2–5 carry the remaining screens.

---

## Deferred to later PRs

Recorded so nothing here reads as an omission:

- **The repo-wide `h-11` guard test.** A test asserting no customer-facing file patches control heights cannot pass until every screen has migrated. It belongs in **PR 5**.
- **`Spinner`, `Empty`, `Item`, `InputGroup`, `ButtonGroup` consumers.** Added in Task 1 but unreferenced until PRs 2–5 need them. They are added now so the primitives layer lands in one reviewable commit.
- **Extracting `components/calculator/steps/`.** Spec §6. `Calculator.tsx` is barely touched by this PR (Task 3 only), so the extraction belongs with **PR 3**, where those steps are actually reworked.
- **PrepareReturnForm's remaining sections** — address block, repayment details, declaration — are **PR 2**.
