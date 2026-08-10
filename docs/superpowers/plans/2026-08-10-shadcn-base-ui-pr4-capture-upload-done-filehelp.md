# PR 4 — Calculator steps: `capture`, `upload`, `done`, `file_help`, `box_guide`

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps
> use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the calculator. Extract the last two inline step components out of
`components/Calculator.tsx`, and bring the three components the remaining steps mount —
`StatementUploadForm`, `FileHelpIntro`, `HmrcBoxGuide` — onto the primitives PR 1 built.

**Architecture:** Same shape as PR 3 — the container keeps every piece of state, every
analytics call and every `setStep`; the extracted files are presentational. One shared
component moves house: `TextField` is needed by the capture screen as well as the
prepare-return form, so it leaves `components/file-help/fields/` for a neutral
`components/forms/`.

**Tech Stack:** Next.js 16 (App Router, React 19), TypeScript strict, Tailwind v4,
shadcn/ui `base-nova` on Base UI, react-hook-form 7.80 + zod, Vitest +
`@testing-library/react` (`fireEvent` only), Biome.

---

## Global Constraints

From [the design spec](../specs/2026-08-10-shadcn-base-ui-customer-flow-design.md).

- **Presentational only.** No tax figure, box mapping, validation rule or API contract
  changes. **The JSON body POSTed to `/api/leads` and to
  `/api/bank-statements/submit` must come out of this PR byte-identical.**
- **No analytics change.** `lead_captured` keeps firing from where it fires now, after
  the lead is persisted, in the success branch only. The Meta Pixel `Lead` event keeps
  its `analyticsGranted` gate and its "bare event, no monetary figure" rule.
- **Consent stays deliberate.** The capture form's submit stays disabled until the
  consent box is ticked, nothing is pre-ticked, and `WEB_CONSENT_STATEMENT.text` is
  still rendered from config so the stored version keeps matching what was shown.
- **`HMRC_BOXES_SIGNED_OFF` still gates the box numbers.** `BoxRow` must keep rendering
  "Box number to be confirmed" when the gate is closed.
- **`CopyButton` copies the bare numeric value** — no `£`, no commas — because it pastes
  straight into an HMRC form box. Restyling it must not touch what it writes.
- **British English** in all prose, comments, commit messages and our own identifiers
  (CLAUDE.md, added in #232). External names keep their source spelling.
- Style on semantic tokens and `cn()`. Base UI polymorphism uses `render`, not `asChild`.
- Per-PR verification: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`.
- **A fresh worktree needs `npm ci` before `next build`.** **Do not run `cf-typegen`.**

## A correction to PR 3's write-up

PR 3's description said `Item` "earns its place in PR 4's `done` step, which genuinely
is a list of actions". **That was wrong.** `DoneView` is a confirmation panel with a
tick, two paragraphs and a single link — not a list. The genuine `Item` case in this
PR is `HmrcBoxGuide`'s **box list**: each row has a title, a figure, a description and
a Copy action, which is exactly the composition `Item` exists for.

`Item` accepts a `render` prop (`useRender.ComponentProps<"div">`), so
`<Item render={<li />}>` keeps the real `<li>` inside the existing `<ul>`. That matters:
swapping to a `div` would drop the "list, 6 items" announcement, which is the same
semantic downgrade that kept the result breakdown on `<dl>` in PR 3.

## File Structure

| File | Responsibility |
| --- | --- |
| **Move** `components/file-help/fields/TextField.tsx` → `components/forms/TextField.tsx` | Now used by two features, so it leaves the one it was written for. |
| **Create** `components/calculator/steps/CaptureStep.tsx` | The `capture` step, with `captureSchema` (only this component uses it). |
| **Create** `components/calculator/steps/CaptureStep.test.tsx` | The consent gate, the labels, and that nothing is pre-ticked. |
| **Create** `components/calculator/steps/DoneStep.tsx` | The `done` step. |
| **Modify** `components/Calculator.tsx` | Delete both components; clear the comment banners PR 3 orphaned. |
| **Modify** `components/bank-statements/StatementUploadForm.tsx` | `upload` step: 2 × `h-11`, 4 CTA strings, error + pending states. |
| **Modify** `components/file-help/FileHelpIntro.tsx` | `file_help` step: 1 CTA string. |
| **Modify** `components/file-help/HmrcBoxGuide.tsx` | `box_guide` step: `h-11`, the Copy button, `BoxRow` → `Item`. |
| **Modify** `components/file-help/PrepareReturnForm.tsx`, `.../fields/TradingDateField.tsx` | Two import lines, from the `TextField` move. |

---

### Task 1: Move `TextField` to `components/forms/`

`TextField` was written for the prepare-return form in PR 2. The capture screen has the
same four-field, placeholder-only shape and needs the same component, so it moves to a
home that neither feature owns. Pure move — no behaviour change.

**Files:**
- Move: `components/file-help/fields/TextField.tsx` → `components/forms/TextField.tsx`
- Move: `components/file-help/fields/TextField.test.tsx` → `components/forms/TextField.test.tsx`
- Modify: `components/file-help/PrepareReturnForm.tsx`, `components/file-help/fields/TradingDateField.tsx` (import path only)

- [ ] **Step 1: Move both files with git so history follows**

```bash
mkdir -p components/forms
git mv components/file-help/fields/TextField.tsx components/forms/TextField.tsx
git mv components/file-help/fields/TextField.test.tsx components/forms/TextField.test.tsx
```

- [ ] **Step 2: Fix the three import paths**

`@/components/file-help/fields/TextField` → `@/components/forms/TextField` in
`PrepareReturnForm.tsx` and `TradingDateField.tsx`; in the moved test, the relative
`import "../../../test/dom-stubs"` becomes `"../../test/dom-stubs"` (one directory
shallower).

- [ ] **Step 3: Verify it is only a move**

```bash
npx vitest run components/forms components/file-help
npm run typecheck
```

Expected: PASS, same counts as before the move.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "refactor(forms): move TextField out of file-help, two features need it"
```

---

### Task 2: Extract `CaptureStep`

**Files:**
- Create: `components/calculator/steps/CaptureStep.tsx`
- Create: `components/calculator/steps/CaptureStep.test.tsx`
- Modify: `components/Calculator.tsx`

**Interfaces:**
- Produces: `function CaptureStep(props)` — the same nine props `CaptureForm` takes today
  (`trade`, `town`, `refValue`, `sessionId`, `taxYear`, `assetPurchases`,
  `assetDisposals`, `onBack`, `onCaptured`).
- `captureSchema` / `CaptureValues` move **into** this file: unlike `inputSchema`, the
  container never references them.

- [ ] **Step 1: Write the failing test**

```tsx
// @vitest-environment jsdom

/**
 * The lead-capture screen. The assertion that carries weight is the consent gate: UK
 * GDPR requires a deliberate opt-in, so nothing may be pre-ticked and submit stays
 * disabled until it is. A pre-ticked box renders perfectly and is a consent record that
 * cannot be defended.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../../test/dom-stubs";
import { CaptureStep } from "@/components/calculator/steps/CaptureStep";
import { WEB_CONSENT_STATEMENT } from "@/config/consent-statements";
import { getTradeById, type Trade } from "@/config/trades";
import { CookieConsentProvider } from "@/lib/consent/context";

const found = getTradeById("plumber");
if (!found) throw new Error("the plumber trade is missing from config/trades.ts");
const trade: Trade = found;

function renderStep(over: { trade?: Trade } = {}) {
  return render(
    <CookieConsentProvider>
      <CaptureStep
        trade={over.trade ?? trade}
        sessionId="s-1"
        taxYear="2025/26"
        onBack={() => {}}
        onCaptured={() => {}}
      />
    </CookieConsentProvider>,
  );
}

const submit = () =>
  screen.getByRole("button", { name: /send me my exact figure/i }) as HTMLButtonElement;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CaptureStep", () => {
  it("pre-ticks nothing and keeps submit disabled until consent is given", () => {
    renderStep();
    const box = screen.getByRole("checkbox");
    expect(box.getAttribute("aria-checked")).toBe("false");
    expect(submit().disabled).toBe(true);
    fireEvent.click(box);
    expect(submit().disabled).toBe(false);
  });

  it("renders the consent wording from config, not a retyped copy", () => {
    // The lead row stores WEB_CONSENT_STATEMENT.version; a hard-coded string here
    // would let the shown wording drift from the recorded one.
    renderStep();
    expect(screen.getByText(WEB_CONSENT_STATEMENT.text)).toBeTruthy();
  });

  it("gives every input a visible label", () => {
    renderStep();
    for (const text of ["Full name", "Mobile number", "Email"]) {
      const label = screen.getByText(text, { selector: "label" });
      expect(document.getElementById(label.getAttribute("for") ?? "")?.tagName).toBe(
        "INPUT",
      );
    }
  });

  it("asks the Other calculator for a trade, and no one else", () => {
    const other = getTradeById("other");
    if (!other) throw new Error("the other trade is missing");
    renderStep();
    expect(screen.queryByText(/what.s your trade/i, { selector: "label" })).toBe(null);
    cleanup();
    renderStep({ trade: other });
    expect(screen.getByText(/what.s your trade/i, { selector: "label" })).toBeTruthy();
  });

  it("posts nothing while consent is unticked", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    renderStep();
    fireEvent.submit(submit().closest("form") as HTMLFormElement);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
npx vitest run components/calculator/steps/CaptureStep.test.tsx
```

Expected: FAIL — unresolved import.

- [ ] **Step 3: Create the file**

Move `CaptureForm`'s whole body verbatim (currently `Calculator.tsx:529-784`) plus
`captureSchema` and `type CaptureValues`, rename to `CaptureStep`, then apply the
polish:

**(a) The four inputs become `TextField`s.** Each currently has
`className="h-11"`, a placeholder standing in for a label, and an `aria-label`. Replace
the whole `<div className="mt-4 grid gap-3">` block with a `FieldGroup` of `TextField`s:

```tsx
        <FieldGroup className="mt-4">
          <TextField
            control={form.control}
            name="name"
            label="Full name"
            autoComplete="name"
          />
          <TextField
            control={form.control}
            name="mobile"
            label="Mobile number"
            inputMode="tel"
            autoComplete="tel"
          />
          <TextField
            control={form.control}
            name="email"
            label="Email"
            inputMode="email"
            autoComplete="email"
          />
          {/* Other calculator only: capture what the subbie actually does so we
              know their real trade for follow-up. Optional; never affects the
              calculation. Named trades already know the trade, so it's hidden. */}
          {trade.id === "other" && (
            <TextField
              control={form.control}
              name="selfDescribedTrade"
              label="What's your trade? (optional)"
              autoComplete="off"
              maxLength={80}
            />
          )}
        </FieldGroup>
```

**(b) The consent row** takes the composition `DeclarationGate` uses:

```tsx
        <FormField
          control={form.control}
          name="consent"
          render={({ field }) => (
            <FormItem orientation="horizontal" className="mt-4">
              <FormControl>
                <Checkbox
                  checked={field.value}
                  onCheckedChange={(v) => field.onChange(v === true)}
                />
              </FormControl>
              <FieldContent>
                <FormLabel className="text-muted-foreground font-normal leading-snug">
                  {/* Rendered from config so the exact wording is versioned: the lead row
                      records WEB_CONSENT_STATEMENT.version, so a future rewrite (the copy
                      is still awaiting legal sign-off) can't retroactively change what
                      past consents meant. */}
                  {WEB_CONSENT_STATEMENT.text}
                </FormLabel>
                <FormMessage />
              </FieldContent>
            </FormItem>
          )}
        />
```

**(c) Error and pending states**, exactly as PR 2 did on the other two forms:

```tsx
        {serverError && (
          <FieldError className="mt-3 font-medium">{serverError}</FieldError>
        )}

        <Button
          type="submit"
          disabled={form.formState.isSubmitting || !consentGiven}
          size="cta"
          className="mt-5"
        >
          {form.formState.isSubmitting ? (
            <>
              <Spinner />
              Sending…
            </>
          ) : (
            "Send me my exact figure"
          )}
        </Button>
```

Everything else — `onSubmit`, the fetch body, the `track` call, the Pixel gate — moves
**verbatim**.

- [ ] **Step 4: Rewire and verify**

Delete `Calculator.tsx:529-784` and the now-orphaned `captureSchema`/`CaptureValues`;
rename the element at the `capture` branch to `<CaptureStep`; add the import.

```bash
npx vitest run components/calculator components/Calculator.test.tsx
npm run typecheck
npx biome check .
```

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat(calculator): extract the capture step with labelled fields"
```

---

### Task 3: Extract `DoneStep`, and clear PR 3's debris

`DoneView` is a pure move. While in the file, remove the three comment banners PR 3's
extractions orphaned — a banner for a component that is no longer there reads as a
missing file, not as tidy.

**Files:**
- Create: `components/calculator/steps/DoneStep.tsx`
- Modify: `components/Calculator.tsx`

- [ ] **Step 1: Move `DoneView` → `DoneStep`**

Verbatim, renamed. No `Item` here — see the correction above; this is a confirmation
panel, not a list.

- [ ] **Step 2: Delete the orphaned banners**

Three in `Calculator.tsx`, all left by PR 3:

- `/* VAT gate — out of scope for a self-serve estimate */` — the component moved to
  `VatGateStep.tsx`, which carries the note in its own doc comment.
- `/* Small shared bits */` plus the paragraph describing `MoneyField` ("A labelled money
  input wired to react-hook-form … Used for all four calculator figures") — `MoneyField`
  moved to `components/calculator/fields/`, and that description is now **wrong** as well
  as orphaned: there are six figures, not four.

- [ ] **Step 3: Verify and commit**

```bash
npx vitest run components/calculator components/Calculator.test.tsx
npx biome check .
git add -A
git commit -m "refactor(calculator): extract the done step and clear the orphaned banners"
```

---

### Task 4: `StatementUploadForm` — the `upload` step

Four copy-pasted CTA strings and two `h-11` patches, the largest remaining cluster.

**Files:**
- Modify: `components/bank-statements/StatementUploadForm.tsx`

- [ ] **Step 1: Replace the four CTA strings**

| Line | Today | Becomes |
| --- | --- | --- |
| ~164, ~171 | `className="h-auto rounded-full px-6 py-3 text-base font-bold"` | `size="cta" className="w-auto"` — these two sit side by side on the success panel, so they must not each span the card |
| ~325 | `className="h-auto w-full rounded-full px-6 py-3.5 text-base font-bold"` | `size="cta"` |
| ~333 | `className="h-auto w-full rounded-full px-6 py-2 text-sm font-semibold"` | `variant="subtle-link" size="block"` |

Check each rendered button before and after: the two on the success panel are a pair,
and `cta`'s `w-full` would stack them full-width where they are currently inline.

- [ ] **Step 2: Replace the two `h-11` patches**

`className="h-11"` on the `Input` → `size="lg"`. The file input at ~274 keeps
`cursor-pointer pt-2.5` but takes `size="lg"` for its height — a file input's box needs
the same height as its neighbours.

- [ ] **Step 3: Error and pending states**

Same two patterns: `FieldError` for the server error, `Spinner` in the submitting label.

- [ ] **Step 4: Verify and commit**

```bash
npx vitest run components/bank-statements
npx biome check .
git add -A
git commit -m "feat(bank-statements): put the upload step on the button and size scales"
```

---

### Task 5: `FileHelpIntro` — the `file_help` step

The smallest: one CTA string, and the file already carries a comment admitting the
duplication.

**Files:**
- Modify: `components/file-help/FileHelpIntro.tsx`

- [ ] **Step 1: Replace the CTA and drop the stale comment**

`className="mt-3 h-auto w-full rounded-full py-3.5 text-base font-bold"` →
`size="cta" className="mt-3"`. Delete the comment at ~22 that explains the duplication —
there is no longer any to explain.

- [ ] **Step 2: Verify and commit**

```bash
npx vitest run components/file-help
npx biome check .
git add -A
git commit -m "feat(file-help): put the intro CTA on the button size scale"
```

---

### Task 6: `HmrcBoxGuide` — the `box_guide` step

**Files:**
- Modify: `components/file-help/HmrcBoxGuide.tsx`
- Create: `components/file-help/HmrcBoxGuide.test.tsx`

- [ ] **Step 1: Write the failing test**

The sign-off gate is the thing worth pinning — a box number shown while
`HMRC_BOXES_SIGNED_OFF` is false would be an unconfirmed figure presented as fact.

```tsx
// @vitest-environment jsdom

/**
 * The box guide. `HMRC_BOXES_SIGNED_OFF` is the gate that decides whether a box NUMBER
 * is shown at all; restyling the row must not reach past it. The Copy button is the
 * other invariant: it writes the bare numeric value, because it pastes straight into an
 * HMRC form box, and a "£" or a comma there is a broken return.
 */
```

Assert: each row is an `<li>` (the `Item` swap must keep list semantics); the Copy
button writes a bare number via a stubbed `navigator.clipboard.writeText`; and with the
gate closed no "Box N" label renders.

- [ ] **Step 2: `BoxRow` becomes an `Item`**

```tsx
    <Item render={<li />} variant="outline" className="flex-col items-stretch">
      <ItemHeader>
        {/* Box number, or the "to be confirmed" state while the gate is closed. */}
        {HMRC_BOXES_SIGNED_OFF ? (
          <ItemTitle>Box {entry.box}</ItemTitle>
        ) : (
          <ItemTitle className="text-muted-foreground text-xs uppercase tracking-wide">
            Box number to be confirmed
          </ItemTitle>
        )}
        {rawValue !== null && (
          <span className="text-lg font-bold tabular-nums">{formatGBP(rawValue)}</span>
        )}
      </ItemHeader>
      <ItemContent>
        <ItemTitle>{entry.label}</ItemTitle>
        <ItemDescription>{entry.hint}</ItemDescription>
      </ItemContent>
      …
    </Item>
```

`render={<li />}` is load-bearing: the rows sit in a `<ul>`, and a `div` there drops the
list semantics a screen reader uses. Verify the rendered classes still produce the
existing card look before committing — if `Item`'s own variants fight the layout, keep
the `<li>` markup and record that `Item` did not fit, rather than shipping a worse row.

- [ ] **Step 3: The remaining patches**

`className="mt-3 h-11"` on the inline money `Input` → `size="lg" className="mt-3"`, and
update the comment above it, which currently says the styling matches "Calculator's
MoneyField … h-11" — both halves are now stale. `CopyButton`'s
`className="mt-3 h-auto rounded-full px-4 py-1.5 text-xs font-semibold"` keeps its pill
shape but as an explicit local override with a comment: it is a small inline chip, not
the full-width `cta`.

- [ ] **Step 4: Verify and commit**

```bash
npx vitest run components/file-help
npx biome check .
git add -A
git commit -m "feat(file-help): render the box guide rows as items"
```

---

### Task 7: Whole-branch verification and the PR

- [ ] **Step 1: The payload and analytics checks**

```bash
git diff origin/develop -- components/calculator/steps/CaptureStep.tsx | grep -E "^[-+].*(values\.|track\(|fbq)"
grep -rn "track(\|calculateRefund(" components/calculator/ | grep -v "^\S*: *[*/]"
```

The first shows the capture payload's diff — read it and confirm every changed line is
a move, not an edit. The second must be empty: analytics stay in the container.

- [ ] **Step 2: The size-patch sweep**

```bash
grep -rn "h-11\|rounded-full px-6" components/Calculator.tsx components/calculator components/bank-statements components/file-help
```

Expected: only `h-11 w-11` / `h-14 w-14` decorative brand chips (`tb-mark`), which are
fixed-size circles, not controls.

- [ ] **Step 3: Full gate**

```bash
npm ci
npm test && npm run typecheck && npm run lint && npm run build
```

- [ ] **Step 4: Open the PR**

```
feat(calculator): finish the calculator steps and the file-help screens
```

The description must carry the correction to PR 3's `Item` claim, the note that
`TextField` moved house, and the two visible changes: the capture screen gains labels,
and the box-guide rows become `Item`s.

---

## Self-review notes

- **Spec coverage.** §9's PR 4 row is `capture`, `upload`, `done`, `file_help`,
  `box_guide` — Tasks 2, 4, 3, 5, 6. §6's `components/calculator/steps/` is complete
  after Task 3. §3.3's CTA variants — Tasks 4, 5. §5's `Item` — Task 6, corrected.
- **What is NOT in this PR.** `/contact`, `/upload/[token]`, `/connect/*` and the
  repo-wide `h-11` guard test are PR 5.
- **The capture screen gains visible labels**, which makes it taller. That is the same
  defect PR 2 fixed on the prepare-return form (a placeholder is not a label; it is gone
  the moment you type) and the same fix, so the flow stays consistent. It is a visible
  change on a conversion-critical screen and belongs in the PR description, not buried.
- **`Item` is used once and only where it fits.** If Step 2 of Task 6 shows it fighting
  the row layout, the honest outcome is to keep the existing markup and record that —
  three spec items have already been declined on those grounds across PRs 2–3, and a
  forced fit would be worse than a fourth.
