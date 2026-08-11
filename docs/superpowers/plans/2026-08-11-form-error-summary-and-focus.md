# Submit-time error summary and focus management

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace the ~19 simultaneous assertive alerts a failed submit currently fires
with one summary that says what is wrong, takes focus, and lets the customer jump to any
of it — and make a radio question focusable by react-hook-form so focus can actually
move.

**Architecture:** Three changes that only work together. `FormMessage` stops being a live
region; a new `FormErrorSummary` becomes the single live region, grouped by message so
eleven identical "Please answer Yes or No." errors are one row with a count; and
`ChoiceRow` forwards `field.ref` so `setFocus` has something to focus.

**Tech Stack:** Next.js 16, React 19, TypeScript strict, Tailwind v4, shadcn/ui
`base-nova` on Base UI, react-hook-form 7.80 + zod, Vitest + `@testing-library/react`
(`fireEvent` only), Biome.

---

## Global Constraints

- **Presentational and assistive only.** No validation rule, schema, payload or API
  contract changes. Every message string stays exactly as it is — the summary reuses
  them rather than rewording.
- **Nothing may become pre-selected or pre-filled.** The TR2 and 5Q/6Q questions still
  render with nothing chosen; a summary that lists them must not touch their values.
- **British English** in prose, comments and our own identifiers (CLAUDE.md #232).
- Semantic tokens and `cn()`; Base UI polymorphism via `render`.
- Verification: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`.
- **A fresh worktree needs `npm ci` before `next build`.** **Do not run `cf-typegen`.**

## Two findings that shaped this, both checked rather than assumed

**`FormMessage` has zero admin consumers.** All ten files importing it are customer-flow
(`components/ui/form.*`, `contact`, `forms/TextField`, `file-help/fields/ChoiceRow`,
`calculator/steps/CaptureStep`, `calculator/fields/MoneyField`, `bank-statements`,
`cis-documents`, `declaration`). The admin surfaces hand-roll their own
`<p role="alert">`. So demoting `FormMessage` cannot regress admin — which was the one
thing that could have made this change unsafe.

**`ChoiceRow` really does not forward `field.ref`.** It binds `value` and
`onValueChange` only. `TextField` and `MoneyField` spread `{...field}` onto `Input`, so
those already carry a ref and RHF can focus them; a radio question cannot be focused at
all today.

## The shape: GOV.UK's error summary

This is a UK self-assessment form, so the canonical pattern for the domain is the GOV.UK
Design System error summary: on a failed submit, render a summary at the top of the form,
**move focus to the summary itself**, and let each entry take you to the field. That is
what this builds, with one deviation — entries are **grouped by message**, because
eleven separate "Please answer Yes or No." links would be a list nobody can navigate.
The grouped row carries the count and focuses the first field in its group.

Because the summary owns focus, the forms that mount it set `shouldFocusError: false`.
Leaving RHF's default on would race the summary's own focus effect, and which won would
depend on effect ordering — the kind of thing that works in a test and flickers in a
browser.

## File Structure

| File | Responsibility |
| --- | --- |
| **Create** `components/forms/FormErrorSummary.tsx` | The one live region. Reads `formState` from context; renders only after a failed submit. |
| **Create** `components/forms/FormErrorSummary.test.tsx` | Grouping, the count, exactly one alert, focus on submit, and that it stays absent before a submit. |
| **Modify** `components/ui/form.tsx` | `FormMessage` renders passive text instead of `FieldError`'s `role="alert"`. |
| **Modify** `components/ui/segmented-radio.tsx` | Accept and forward a `ref` to the radio group. |
| **Modify** `components/file-help/fields/ChoiceRow.tsx` | Forward `field.ref`. |
| **Modify** 5 forms | Mount the summary; `shouldFocusError: false`. |
| **Modify** `components/file-help/PrepareReturnForm.test.tsx` | The headline assertion: a blank submit produces ONE alert, not nineteen. |

**Not mounted on two forms, deliberately.** `DeclarationGate`'s submit is disabled until
all four statements are ticked, so a failed submit is unreachable through the UI — a
summary there would be dead code. The calculator's input step can produce at most two
errors and its form is owned by the container, so a summary is noise rather than help.
Both are recorded in the summary component's own doc comment.

---

### Task 1: `FormMessage` stops being a live region

**Files:** `components/ui/form.tsx`

- [ ] **Step 1: Replace `FieldError` with passive text**

`FormMessage` currently delegates to `FieldError`, which renders `role="alert"`. Render
the same styling without the role — the message stays wired to its control through
`aria-describedby` (`FormControl` already points at `formMessageId`), which is what
satisfies WCAG 3.3.1. A field's own error is announced when focus reaches the field; it
does not need to interrupt.

```tsx
/**
 * One field's validation message. Deliberately NOT a live region: `FieldError` renders
 * `role="alert"`, and with one per field a blank submit on the prepare-to-post form
 * fired roughly nineteen assertive announcements at once, which a screen reader either
 * interrupts itself over or mostly drops. The single live region is now
 * `FormErrorSummary`; this stays passive text, wired to its control through
 * `aria-describedby` (see FormControl), which is what makes it discoverable when focus
 * reaches the field.
 */
function FormMessage({
  className,
  ...props
}: React.ComponentProps<"p">) {
  const { error, formMessageId } = useFormField();
  const body = error ? String(error?.message ?? "") : props.children;

  if (!body) {
    return null;
  }

  return (
    // The id is load-bearing: FormControl's aria-describedby points at it.
    <p
      data-slot="form-message"
      id={formMessageId}
      className={cn("text-sm font-normal text-destructive", className)}
      {...props}
    >
      {body}
    </p>
  );
}
```

Delete the long "inherited behaviour change, recorded rather than fixed" comment above
it — it describes a decision this task reverses, and leaving it would contradict the new
one. Remove the `FieldError` import if nothing else in the file uses it.

- [ ] **Step 2: Verify**

```bash
npx vitest run components/ui/form.test.tsx components
npm run typecheck
```

Expected: PASS. Nothing asserts `role="alert"` on `FormMessage` today (checked), so this
should be green without test changes; Task 5 adds the assertion that pins it.

- [ ] **Step 3: Commit**

```bash
git add components/ui/form.tsx
git commit -m "fix(a11y): stop every field message being an assertive live region"
```

---

### Task 2: Make a radio question focusable

**Files:** `components/ui/segmented-radio.tsx`, `components/file-help/fields/ChoiceRow.tsx`

- [ ] **Step 1: Write the failing test**

Add to `components/file-help/fields/ChoiceRow.test.tsx`:

```tsx
  it("can be focused by react-hook-form, so a failed submit can reach it", () => {
    // Without a forwarded ref RHF's setFocus/shouldFocusError silently does nothing on
    // this control, and an unanswered tax question is exactly what a failed submit
    // needs to take the customer to.
    let focusFirst: (() => void) | undefined;
    function FocusHarness() {
      const form = useForm<{ ceased: string }>({
        defaultValues: { ceased: CHOICE_UNANSWERED },
      });
      focusFirst = () => form.setFocus("ceased");
      return (
        <Form {...form}>
          <ChoiceRow control={form.control} name="ceased" question={QUESTION} />
        </Form>
      );
    }
    render(<FocusHarness />);
    focusFirst?.();
    const group = screen.getByRole("radiogroup", { name: QUESTION });
    expect(group.contains(document.activeElement)).toBe(true);
  });
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run components/file-help/fields/ChoiceRow.test.tsx
```

Expected: FAIL — focus stays on `document.body`, because nothing registered a ref.

- [ ] **Step 3: Accept a ref on `SegmentedRadio` and forward it**

`SegmentedRadio` takes `RadioGroupPrimitive.Props`. In React 19 `ref` is an ordinary
prop on function components, so it needs only to be passed through:

```tsx
function SegmentedRadio({ className, ...props }: RadioGroupPrimitive.Props) {
  return (
    <RadioGroupPrimitive
      data-slot="segmented-radio"
      className={cn(…)}
      {...props}
    />
  );
}
```

`{...props}` already carries `ref` through, so confirm with the test rather than
changing the signature speculatively. If Base UI's `RadioGroup` does not forward it to a
focusable node, fall back to giving `ChoiceRow` its own `useRef` on a wrapper and
registering that with RHF via `field.ref` — and say so in a comment, because a reader
will otherwise wonder why the indirection exists.

In `ChoiceRow`, pass the ref through:

```tsx
            <SegmentedRadio
              aria-label={question}
              aria-required="true"
              ref={field.ref}
              value={field.value || null}
              onValueChange={(value) => field.onChange(value ?? CHOICE_UNANSWERED)}
            >
```

- [ ] **Step 4: Run it and watch it pass, then commit**

```bash
npx vitest run components/file-help components/ui
git add components/ui/segmented-radio.tsx components/file-help/fields/ChoiceRow.tsx components/file-help/fields/ChoiceRow.test.tsx
git commit -m "fix(a11y): let react-hook-form focus an unanswered question"
```

---

### Task 3: `FormErrorSummary`

**Files:** Create `components/forms/FormErrorSummary.tsx` + its test.

**Interfaces:**
- Consumes: `useFormContext`, `useFormState` from react-hook-form.
- Produces: `function FormErrorSummary(props: { className?: string; heading?: string })`.

- [ ] **Step 1: Write the failing test**

```tsx
// @vitest-environment jsdom

/**
 * The single live region for a failed submit. What it replaces: one `role="alert"` per
 * field, which on the prepare-to-post form meant ~19 assertive announcements at once.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import { FormErrorSummary } from "@/components/forms/FormErrorSummary";
import { TextField } from "@/components/forms/TextField";
import { Form } from "@/components/ui/form";

type Values = { a: string; b: string; c: string };

function Harness() {
  const form = useForm<Values>({
    shouldFocusError: false,
    defaultValues: { a: "", b: "", c: "" },
    resolver: (values) => ({
      values,
      errors: {
        ...(values.a ? {} : { a: { type: "required", message: "Answer this." } }),
        ...(values.b ? {} : { b: { type: "required", message: "Answer this." } }),
        ...(values.c
          ? {}
          : { c: { type: "required", message: "Enter your name." } }),
      },
    }),
  });
  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(() => {})}>
        <FormErrorSummary />
        <TextField control={form.control} name="a" label="A" />
        <TextField control={form.control} name="b" label="B" />
        <TextField control={form.control} name="c" label="C" />
        <button type="submit">Send</button>
      </form>
    </Form>
  );
}

afterEach(cleanup);

const submit = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByRole("alert");
};

describe("FormErrorSummary", () => {
  it("shows nothing before a submit is attempted", () => {
    render(<Harness />);
    expect(screen.queryByRole("alert")).toBe(null);
  });

  it("is the only live region on the form", async () => {
    render(<Harness />);
    await submit();
    expect(screen.getAllByRole("alert").length).toBe(1);
  });

  it("groups identical messages and counts them", async () => {
    // Eleven "Please answer Yes or No." rows would be a list nobody can navigate.
    render(<Harness />);
    await submit();
    expect(screen.getByText(/Answer this\./)).toBeTruthy();
    expect(screen.getByText(/2/)).toBeTruthy();
    expect(screen.getByText(/Enter your name\./)).toBeTruthy();
  });

  it("takes focus so the customer is told a submit failed", async () => {
    render(<Harness />);
    await submit();
    expect(document.activeElement).toBe(screen.getByRole("alert"));
  });

  it("sends focus to the first field behind a grouped message", async () => {
    render(<Harness />);
    await submit();
    fireEvent.click(screen.getByRole("button", { name: /Answer this\./ }));
    expect((document.activeElement as HTMLInputElement).id).toBe(
      (screen.getByText("A", { selector: "label" }).getAttribute("for") ?? ""),
    );
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Expected: unresolved import.

- [ ] **Step 3: Write the component**

```tsx
"use client";

import { useEffect, useRef } from "react";
import { type FieldErrors, useFormContext, useFormState } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The single live region for a failed submit.
 *
 * Replaces one `role="alert"` per field: a blank submit on the prepare-to-post form
 * used to insert roughly nineteen assertive announcements at once, which a screen
 * reader either interrupts itself over or mostly drops. `FormMessage` is now passive
 * text; this is the only thing that speaks.
 *
 * Shape follows the GOV.UK Design System error summary — the canonical pattern for a
 * UK self-assessment form: summarise at the top, take focus, offer a way into each
 * problem. One deviation: entries are GROUPED BY MESSAGE, because eleven separate
 * "Please answer Yes or No." links are a list nobody can navigate. Each row carries its
 * count and focuses the first field behind it.
 *
 * Mount it inside a `<Form>`, above the fields, on any form where a failed submit is
 * reachable and can produce more than one error. Deliberately NOT mounted on
 * `DeclarationGate` (its submit is disabled until all four statements are ticked, so a
 * failed submit cannot happen) or the calculator's input step (at most two errors, and
 * its form belongs to the container).
 *
 * The host form must set `shouldFocusError: false`. RHF's default would move focus to
 * the first invalid field at the same moment this moves focus to itself, and which won
 * would come down to effect ordering.
 */
function FormErrorSummary({
  className,
  heading = "There is a problem",
}: {
  className?: string;
  heading?: string;
}) {
  const { setFocus } = useFormContext();
  const { errors, submitCount } = useFormState();
  const ref = useRef<HTMLDivElement>(null);

  // Group by message: the field NAMES differ but the message is what the customer
  // reads, and eleven identical rows help nobody. Insertion order follows the schema,
  // so the first field in a group is the first one on screen.
  const groups = new Map<string, string[]>();
  for (const [name, error] of Object.entries(errors as FieldErrors)) {
    const message = typeof error?.message === "string" ? error.message : null;
    if (!message) continue;
    groups.set(message, [...(groups.get(message) ?? []), name]);
  }

  const total = [...groups.values()].reduce((n, names) => n + names.length, 0);

  // Re-focus on EVERY failed submit, not only the first: a customer who fixes one
  // answer and submits again needs telling again. submitCount is the trigger.
  // biome-ignore lint/correctness/useExhaustiveDependencies: submitCount is the signal.
  useEffect(() => {
    if (total > 0) ref.current?.focus();
  }, [submitCount, total]);

  if (submitCount === 0 || total === 0) {
    return null;
  }

  return (
    <div
      ref={ref}
      role="alert"
      // tabIndex -1 makes it programmatically focusable without adding it to the tab
      // order — the customer should not have to tab past it on the way back down.
      tabIndex={-1}
      data-slot="form-error-summary"
      className={cn(
        "rounded-2xl border border-destructive/40 bg-destructive/5 p-4",
        "outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
        className,
      )}
    >
      <p className="text-sm font-bold text-destructive">
        {heading} — {total} {total === 1 ? "answer needs" : "answers need"} your
        attention
      </p>
      <ul className="mt-2 grid gap-1">
        {[...groups.entries()].map(([message, names]) => (
          <li key={message}>
            <Button
              type="button"
              variant="subtle-link"
              size="block"
              className="w-auto text-destructive"
              onClick={() => setFocus(names[0])}
            >
              {message}
              {names.length > 1 ? ` (${names.length})` : ""}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export { FormErrorSummary };
```

- [ ] **Step 4: Run, then commit**

```bash
npx vitest run components/forms
git add components/forms/FormErrorSummary.tsx components/forms/FormErrorSummary.test.tsx
git commit -m "feat(forms): add a submit-time error summary that owns focus"
```

---

### Task 4: Mount it on the five forms

**Files:** `PrepareReturnForm.tsx`, `CisUploadForm.tsx`, `ContactForm.tsx`,
`CaptureStep.tsx`, `StatementUploadForm.tsx`

- [ ] **Step 1: For each form**

Add `shouldFocusError: false` to its `useForm` options, with a one-line comment saying
the summary owns focus, and mount `<FormErrorSummary className="mb-4" />` as the first
child inside `<form>`, above the fields.

- [ ] **Step 2: Verify and commit**

```bash
npx vitest run components
npx biome check .
git add -A
git commit -m "feat(forms): mount the error summary across the customer flow"
```

---

### Task 5: Pin the headline behaviour

**Files:** `components/file-help/PrepareReturnForm.test.tsx`

- [ ] **Step 1: Replace the count assertion**

The existing test asserts `SA100_TR2_QUESTIONS.length + 2` messages appear on a blank
submit. That still holds — the per-field messages are unchanged, only their role is —
so keep it and **add** the assertion this whole task exists for:

```tsx
  it("announces a failed submit once, not once per field", async () => {
    // The defect: every FormMessage was a live region, so a blank submit fired ~19
    // assertive announcements simultaneously. A screen reader either interrupts itself
    // repeatedly or drops most of them, and the subbie learns nothing actionable about
    // a form they must complete correctly for a legal filing.
    renderForm();
    fireEvent.submit(
      screen.getByRole("button", { name: /prepare/i }).closest("form") as HTMLFormElement,
    );
    const summary = await screen.findByRole("alert");
    expect(screen.getAllByRole("alert").length).toBe(1);
    // And it says how much is outstanding, rather than leaving them to count.
    expect(summary.textContent).toMatch(/\d+ answers need/);
  });
```

- [ ] **Step 2: Verify and commit**

```bash
npx vitest run components/file-help
git add components/file-help/PrepareReturnForm.test.tsx
git commit -m "test: pin the single announcement on a failed submit"
```

---

### Task 6: Verification and the PR

- [ ] **Step 1: Confirm no message text changed**

```bash
git diff origin/develop -- components lib | grep -E "^[-+].*message:" 
```

Expected: **empty**. The summary reuses the existing strings; rewording any of them is
out of scope.

- [ ] **Step 2: Confirm exactly one live region per customer form**

```bash
grep -rn 'role="alert"' components/ui components/forms
```

Expected: `FormErrorSummary` only. `field.tsx`'s `FieldError` keeps its role — it is
still used directly for server errors, which are a single announcement and correct as
one.

- [ ] **Step 3: Full gate**

```bash
npm ci
npm test && npm run typecheck && npm run lint && npm run build
```

- [ ] **Step 4: Open the PR**

```
feat(a11y): replace per-field alerts with one focused error summary
```

---

## Self-review notes

- **`FieldError` keeps `role="alert"` and that is deliberate.** It is still used directly
  for server errors in five forms — one message, one announcement, correct as a live
  region. Only `FormMessage`, the per-field case, is demoted.
- **The grouping key is the message, not the field.** That is what makes the TR2 case
  readable, and it is also the one thing that would surprise someone reading the
  component cold — hence the comment on the Map.
- **`submitCount` drives the focus effect, not `isSubmitted`.** `isSubmitted` stays true
  after the first attempt, so a second failed submit would not re-fire; `submitCount`
  increments each time.
- **Not verified by this work: how any of it actually sounds.** The PR 1 review
  recommended listening to the TR2 screen through VoiceOver or NVDA and nothing has. A
  jsdom test proves one element carries `role="alert"` and takes focus; it cannot prove
  the result is comprehensible. That remains open and should be said plainly in the PR.
