# Bringing the customer flow up to shadcn Base UI standard

**Date:** 2026-08-10
**Status:** Design approved, ready for an implementation plan
**Scope:** Customer-facing surfaces only

---

## 1. Why this exists

The prompt for this work was the nine SA100 TR2 questions on
[components/file-help/PrepareReturnForm.tsx](../../../components/file-help/PrepareReturnForm.tsx),
which do not read like the shadcn reference at
<https://ui.shadcn.com/docs/components/base/select>. The obvious hypothesis — that
`components/ui/select.tsx` has drifted from the registry — is **wrong**, and it is
worth recording so nobody re-tests it.

`components/ui/select.tsx` was diffed against the live registry item
`https://ui.shadcn.com/r/styles/base-nova/select.json`. The two are identical apart
from Biome's formatting (semicolons, trailing commas) and the registry's
`IconPlaceholder` indirection, which resolves to the same `ChevronDownIcon` this repo
imports directly. The primitive is current.

The gap is in three other places.

**The wrong control is being used.** Eleven mandatory yes/no questions — the nine TR2
questions plus the two SA103S 5Q/6Q trading-period questions — are all rendered by
`YesNoField` (`PrepareReturnForm.tsx:251`) as dropdown `Select`s. A dropdown costs two
interactions per answer and hides the available choices until opened. `Select` is the
registry's answer for a list of many options, not for a binary one.

**The size system is patched per call site rather than decided once.** `base-nova` is
a dense desktop style: `h-8` triggers, `h-8` inputs, `h-8` default buttons. Every
customer-facing site overrides this with `className="h-11 w-full"` — `Calculator.tsx:642`,
`ContactForm.tsx:215`, `PrepareReturnForm.tsx:275`, and the same string on Inputs
throughout. The box grows while padding, font size and icon size stay at the `h-8`
values, so controls read as stretched rather than large. This mismatch is the most
likely cause of the "does not measure up" impression. The same pattern appears on
buttons: `Calculator.tsx:58` defines
`ctaClass = "mt-5 h-auto w-full rounded-full py-3.5 text-base font-bold"`, a string
that overrides the entire Button size system including its `rounded-lg` radius. It and
its companion `linkClass` are not merely repeated at call sites — they are **copy-pasted
into four separate files** (`Calculator.tsx`, `FileHelpIntro.tsx`, `HmrcBoxGuide.tsx`,
`PrepareReturnForm.tsx`) and used at twelve sites between them.

**Current primitives are missing.** `components/ui/` has no `radio-group`, `field`,
`toggle-group`, `input-group`, `button-group`, `item`, `empty`, `spinner` or
`native-select`. Every one of these exists in `base-nova` today (each verified HTTP 200
at `https://ui.shadcn.com/r/styles/base-nova/<name>.json` on 2026-08-10). `field` in
particular is the registry's current answer to form composition, and its absence is why
label, description and error rhythm is restated per screen.

Related: `components/ui/form.tsx:3` imports `@radix-ui/react-slot`. It is the **only**
Radix import anywhere in `components/`, `lib/`, `app/` or `hooks/` — a single remnant of
the pre-Base-UI codebase holding a dependency in `package.json`.

## 2. Decisions taken

| Decision | Choice |
| --- | --- |
| Surfaces in scope | Customer flow only |
| Yes/No presentation | Segmented control, one row per question |
| Yes/No underlying primitive | `RadioGroup` (see §4) |
| Size scale | A real `lg` variant in the primitives |
| Depth | Full screen-level polish |
| Shadcn Studio | Reference only; re-implement on brand tokens |
| Sequencing | Foundation first, then screens |

**In scope.** The multi-step journey in `components/Calculator.tsx` (steps `input`,
`result`, `vat`, `capture`, `upload`, `done`, `file_help`, `box_guide`, `declaration`,
`prepare_return`), plus `app/contact/page.tsx`, `app/upload/[token]/page.tsx`,
`app/connect/[token]/page.tsx` and `app/connect/result/page.tsx`, and the components
they mount: `PrepareReturnForm`, `FileHelpIntro`, `HmrcBoxGuide`, `ContactForm`,
`DeclarationGate`, `CisUploadForm`, `StatementUploadForm`.

**Out of scope.** The admin dashboard (`app/admin/**`, `components/admin/**`) — a
different design target, dense and dark-mode-capable, and pulling the size decision in
two directions at once. Also out: the marketing and pSEO pages (`app/[slug]`,
`app/[slug]/[town]`, `app/page.tsx`, `components/pseo/**`, `components/site/**`) and the
legal pages (`/privacy`, `/terms`, `/cookie-policy`, `/about`).

## 3. Primitives layer

### 3.1 Registry items to add

Added with `npx shadcn add`, which resolves the `base-nova` style from
[components.json](../../../components.json):

`radio-group`, `field`, `item`, `empty`, `spinner`, `input-group`, `button-group`.

Their registry dependencies — `label`, `separator`, `button`, `input`, `textarea` — are
already present in `components/ui/`, so nothing is overwritten unexpectedly. Each added
file is read before it is committed: registry items of type `registry:block` write demo
routes and can import paths that do not exist here (see the design-system rule), and
while all seven of these are `registry:ui`, the check is cheap and the failure mode is a
broken build.

`toggle-group` is **not** added — see §4 for why the segmented control is built on
`radio-group` instead. `native-select` is not added; nothing needs it.

### 3.2 The `lg` size variant

`input`, `select` and `textarea` gain a `lg` size in which **height, horizontal padding,
font size and icon size all scale together**. This is the actual fix for the stretched
look: `h-11` alone changes one of the four.

- `select.tsx` already declares `size?: "sm" | "default"` and drives its height from
  `data-[size=…]` classes on the trigger. Adding `lg` is purely additive and will not
  collide with a future registry re-add.
- `input.tsx` has **no** size variant upstream — it hard-codes `h-8`. Adding a `cva` to
  it is a deliberate divergence from the registry. The file gets a header comment saying
  so, naming this spec, so that a future `shadcn add` diff is read as an intentional
  local addition rather than drift to be reverted.
- `textarea.tsx` needs less than the other two. It is already `text-base` with
  `min-h-16`, and its one customer-flow call site (`ContactForm.tsx:244`) sets
  `min-h-28`, which is a layout choice rather than a size-scale one. Its `lg` therefore
  adjusts **horizontal padding only** (`px-2.5` → the `lg` input's `px-3`), so a text
  field and a textarea stacked in the same form align. Height stays with the call site.

Every `className="h-11 w-full"` at a customer-flow call site is then replaced by
`size="lg"` plus whatever width the layout genuinely needs.

### 3.3 `ctaClass` and `linkClass` become Button variants

Both strings are **copy-pasted into four files** — `Calculator.tsx:58/60`,
`FileHelpIntro.tsx:24/27`, `HmrcBoxGuide.tsx:51` and `PrepareReturnForm.tsx:89/90` —
across twelve call sites in total. `FileHelpIntro.tsx:22` even carries a comment
admitting the duplication. This is what a missing variant looks like.

`ctaClass` is promoted to a `cta` size. The full-width pill shape is retained —
`rounded-full` is a brand decision rather than a mistake, and changing it is not in scope
— but the `mt-5` margin baked into it moves out to the layout, because spacing is not
part of a button's identity.

`linkClass` becomes a `subtle-link` **variant** (muted colour, dotted underline) plus a
`block` **size** (`h-auto w-full p-0 text-sm font-semibold`), one addition per cva axis.
It is deliberately *not* folded into the upstream `link` variant: that one is
`text-primary underline-offset-4 hover:underline` — a different colour, no dotted
decoration, underlined only on hover — so folding would mean redefining a registry
variant rather than adding to it. Every `variant="link"` in the app today is paired with
`linkClass`, so no other consumer is affected either way.

### 3.4 Removing Radix

`FormControl` in `components/ui/form.tsx` is the only consumer of
`@radix-ui/react-slot`. It is rebuilt on Base UI's own `useRender` and `mergeProps`,
both of which are exported from the installed `@base-ui/react` (confirmed in
`node_modules/@base-ui/react/index.d.ts`). `@radix-ui/react-slot` is then removed from
`package.json`, leaving no Radix in the tree.

### 3.5 `form.tsx` rebuilt on `Field`

The react-hook-form bridge is kept — `Form`, `FormField`, `useFormField` keep their
signatures, so no call site changes — but the presentational parts are re-expressed on
the new `field` primitive:

| Today | Becomes |
| --- | --- |
| `FormItem` (`div.grid.gap-2`) | `Field` |
| `FormLabel` | `FieldLabel` |
| `FormDescription` | `FieldDescription` |
| `FormMessage` | `FieldError` |

The exported names do not change. This keeps the diff to `form.tsx` alone while moving
label / description / error rhythm into one place, which is what makes §5 possible
without restating spacing on every screen.

## 4. The Yes/No control

**The appearance is the segmented control chosen during design. The underlying
primitive is `RadioGroup`, not `ToggleGroup`.** This is a deliberate departure from the
literal name of the chosen option, and the reasoning is recorded here because the visual
result is identical and the difference is otherwise invisible.

Base UI's `ToggleGroup` renders `aria-pressed` buttons inside `role="group"`. A screen
reader announces *"No, pressed"*; it never announces *"selected, 1 of 2"*. The group
carries no `required` semantics, no `aria-invalid` propagation, and no arrow-key roving
focus between the two options. For eleven **mandatory** either/or questions, on a form
whose paper original prints *"you must put 'X' in one box"*, that is the wrong control
contract.

`RadioGroup` gives the correct announcement, native required and invalid handling, and
arrow-key navigation. Base UI's `render` prop lets each `Radio.Root` render as a full
segment button rather than a dot, so the segmented appearance is unaffected.

### 4.1 `ChoiceRow`

A new component replacing `YesNoField`, in `components/file-help/fields/ChoiceRow.tsx`:

- Question text on the left, two-segment control on the right, a hairline separator
  between rows.
- Below the `sm` breakpoint the control drops beneath the label and goes full width.
- Bound as `value={field.value || null}`, mapping Base UI's `null` back to the
  `UNANSWERED` sentinel on change, exactly as `YesNoField` does today.
- Generic over its two options, so it is not hard-coded to Yes/No, but every current
  consumer passes No/Yes in that order — matching the printed form.

`ChoiceRow` replaces `YesNoField` for all eleven questions: the nine from
`SA100_TR2_QUESTIONS`, plus `startedInYear` and `ceasedInYear`.

## 5. Screen-level polish

Applied across every in-scope surface:

- **Section rhythm.** The pattern
  `<div className="mt-6"><h3>…</h3><p>…</p><div className="mt-3 grid gap-3">`, repeated
  through `Calculator.tsx` and `PrepareReturnForm.tsx`, is replaced by one
  `FieldSet` / `FieldLegend` / `FieldGroup` composition.
- **Progress.** An "N of 9 answered" counter on the TR2 block, derived from existing
  form state — no new state, no new persistence. It is presentational only and does not
  gate submission; the existing validation remains the authority on completeness.
- **States.** `Spinner` on every pending submit (currently ad-hoc per screen), `Empty`
  for genuinely-empty cases, `Item` for result and summary rows.
- **Errors.** One destructive-token treatment across all screens; it currently varies.
- **Reference material.** Shadcn Studio blocks are pulled through the `shadcn-studio-mcp`
  server for layout reference and re-implemented on the amber token set. No `@ss-blocks`
  item is installed, so no Unsplash host dependency and no build-time `LICENSE_KEY`
  requirement is added.

Styling stays on semantic tokens and `cn()` — no raw hex, no new brand colours, and dark
mode remains admin-only.

## 6. File organisation

`Calculator.tsx` is 1,255 lines and `PrepareReturnForm.tsx` is 934, and both hold their
step and field components inline. Both are edited heavily by this work, so the extraction
is in scope:

- `components/calculator/steps/` — `InputStep`, `ResultStep`, `VatGateStep`,
  `CaptureStep`, `DoneStep`.
- `components/file-help/fields/` — `ChoiceRow`, `TradingDateField`, and the address
  block.

These are **pure moves**. Each is committed separately from any behaviour change within
its PR, so a reviewer can read a move as a move.

## 7. Invariants

Each of these is load-bearing, each is currently protected by something, and each gets an
explicit test as part of this work.

1. **Nothing is pre-selected on the TR2 or 5Q/6Q questions.** `ChoiceRow` holding
   `UNANSWERED` must render with **neither** radio checked. The test asserts zero checked
   radios across all eleven questions on first render. This is the most important
   assertion in the change: CLAUDE.md records that a pre-selected "No" is a false
   declaration that renders correctly and passes every other test.
2. **`clampStep` never returns `prepare_return`.** Untouched by this work; the existing
   tests in `lib/calculator/clamp-step.test.ts` and `lib/calculator/use-step-url.test.tsx`
   must stay green after the step components are extracted.
3. **The four declaration confirmations stay hard-coded `true` and reachable only via
   `DeclarationGate`'s `onConfirmed`.** The extraction of step components must not create
   a second mount path for `PrepareReturnForm`.
4. **Existing component tests break on the control swap and are rewritten, not deleted.**
   `PrepareReturnForm.test.tsx` and `Calculator.test.tsx` query the dropdowns by
   `combobox` role today; they move to querying `radio` role by accessible name. A test
   that is removed rather than rewritten is a silently lost invariant.

## 8. Verification

Per PR: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`. On PR 1
additionally `npm run preview`, because it changes `package.json` and the bundle.

Two environment notes for whoever runs this:

- A fresh worktree needs `npm ci` before `next build` — test, typecheck and lint resolve
  from the parent checkout, but Turbopack will not.
- Do not regenerate `cloudflare-env.d.ts` as part of this work; it makes
  `Response.json()` return `unknown` and breaks the build at `PrepareReturnForm.tsx`.

## 9. Delivery

| PR | Contents |
| --- | --- |
| 1 | Primitives layer (§3) + `ChoiceRow` (§4) + the TR2 screen as the worked example |
| 2 | Rest of `PrepareReturnForm` — address block, trading period, repayment details, declaration |
| 3 | Calculator steps: `input`, `result`, `vat` |
| 4 | Calculator steps: `capture`, `upload`, `done`, `file_help`, `box_guide` |
| 5 | `app/contact`, `app/upload/[token]`, `app/connect/*` |

Each is a branch off `develop` with a Conventional Commit PR title, per the repo's
git workflow.

## 10. Explicitly not doing

- Not restyling the admin dashboard, the marketing/pSEO pages, or the legal pages.
- Not changing any tax figure, box mapping, validation rule or API contract. This work
  is presentational; where it touches `PrepareReturnForm`, the submitted payload shape
  is unchanged.
- Not enabling dark mode outside the admin shell.
- Not installing Shadcn Studio registry items.
- Not changing the `rounded-full` CTA shape or the amber brand hue.
