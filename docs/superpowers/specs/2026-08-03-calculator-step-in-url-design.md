# Persist the calculator's current step in the URL

**Date:** 2026-08-03
**Status:** approved

## Problem

[components/Calculator.tsx](../../../components/Calculator.tsx) holds the whole journey in
`useState`: a 10-value `Step` union, the `RefundEstimate`, the react-hook-form figures,
`taxYear`, `showAdvanced`, the capital items and `leadId`. A reload resets every one of them,
so a subbie who refreshes — or whose mobile browser reclaims the tab — is dropped back to an
empty input form having lost the figures they typed.

Two facts in the code shape the whole answer.

**A step token alone cannot resume anything.** `result` renders only under
`step === "result" && estimate` (Calculator.tsx:313); `box_guide`, `declaration` and
`prepare_return` carry the same kind of guard. So a bare `?step=result` on a fresh load
renders an **empty card** — strictly worse than falling back to the input step. Any step in
the URL needs both a reachability rule and the figures behind it.

**The figures must not go in the URL.** [MetaPixel](../../../components/consent/MetaPixel.tsx)
fires PageView on every consented load (MetaPixel.tsx:49) and `fbq` includes the full
document URL in its payload. [app/cookie-policy/page.tsx:108](../../../app/cookie-policy/page.tsx)
states in published copy: *"We do not send Meta any of your financial information through the
Pixel. It never receives your income, your CIS deductions, or any refund estimate."* A
`?total=42000` would make that statement false, silently. The same argument bars `leadId` from
the URL — a forwarded link would let a stranger attach documents to someone else's lead.

A third fact raises the stakes on the deepest step.
[PrepareReturnForm.tsx:389](../../../components/file-help/PrepareReturnForm.tsx) **hard-codes
all four declaration confirmations to `true`**, resting on the invariant its own comment
states: *"the calculator only reaches this form via DeclarationGate's onConfirmed, which
requires all four ticked."* [app/api/prepared-return/route.ts:409-456](../../../app/api/prepared-return/route.ts)
re-validates the declaration's *version and completeness*, but it can only check what the
client sent — it has no way to know a human ticked anything. So a URL that mounted
`PrepareReturnForm` directly would turn a signed declaration into a client-side constant.

## Design

### 1. Behaviour contract

| Situation | Result |
| --- | --- |
| Same-tab refresh mid-flow | Resumes at the same step, figures and tax year intact |
| Back button mid-flow | Walks back one step (result → input) instead of leaving the page |
| Forward button | Walks forward again — no recalculation, no duplicate analytics |
| Link pasted to someone else | Lands on the input step; nothing of the sender's is visible |
| Hand-edited `?step=prepare_return` | Lands on the declaration gate, never inside the PII form |
| Unrecognised token (`?step=banana`) | Lands on the input step and the parameter is stripped |
| Input step | No query param at all — the URL stays clean until the subbie acts |

`?ref=` and any other existing params are preserved on every URL write. Both trade pages
already set a self-referencing canonical ([app/[slug]/page.tsx:32](../../../app/[slug]/page.tsx)),
so a shared `?step=` URL cannot create a duplicate in the search index; omitting the param for
the default step is cleanliness, not necessity.

### 2. The clamp

One pure function decides every restore. Its context is rebuilt from storage before it runs:
`outcome` (what the stored figures support — nothing, the VAT gate at a total ≥
`VAT_REGISTRATION_THRESHOLD`, or a re-derived estimate), plus `captured`, `hasLeadId` and
`paperPostEnabled`.

The context carries the `EstimateOutcome` union itself rather than an
`estimate: RefundEstimate | null` + `vatGated: boolean` pair. The pair permits four states
where only three are legal, and "VAT-gated while holding an estimate" is precisely the state
that would let the clamp hand a refund figure to a subbie the product refuses to estimate for.
Carrying the union makes it unrepresentable. (Amended during implementation, on review.)

```
input                       → input                              (always allowed)
vat                         → vat if vatGated, else input
no estimate (anything else) → vat if vatGated, else input        ← the floor
result                      → result
capture                     → capture if !captured; else NOT re-enterable — same as upload below
upload                      → upload if captured && hasLeadId; else done if captured; else result
done                        → done if captured; else result
file_help | box_guide       → as requested if captured; else result
declaration | prepare_return → declaration if captured && paperPostEnabled && !expensesWereDefaulted;
                                else file_help if captured; else result — and prepare_return NEVER
                                returns prepare_return itself, always resolving the same as declaration
```

The `capture` row is the one addition made after the design was first implemented, on code review: a
captured request for `capture` clamps to whatever `upload` resolves to (`upload` with a lead id, `done`
without one) rather than re-showing the blank form. `onCaptured` (Calculator.tsx) pushes `"upload"`/`"done"`
onto history rather than *replacing* the `"capture"` entry, so the Back button can still land on a
`?step=capture` URL after a successful capture; re-rendering the form there would let a second submit
create a duplicate `leads` row (no dedupe in `app/api/leads/route.ts`), a duplicate `lead_captured` event,
and a duplicate Meta Pixel `Lead` conversion.

`vatGated` needs no special casing beyond its own row: if the total was at or above the
threshold, `onCalculate` never produced an estimate, so `estimate` is `null` by construction
and the floor does the work.

Two properties make this safe rather than merely plausible, and both are tested:

- **Idempotent** — `clampStep(clampStep(s, ctx), ctx) === clampStep(s, ctx)` for every step, so
  the `replaceState` URL correction cannot oscillate.
- **Restore ⊆ reachable** — every step the clamp returns for a context is one the live flow
  could have reached with that same context.

The `prepare_return → declaration` row is load-bearing, for the hard-coded-confirmations
reason above. It is not tidiness: it is the property that keeps that invariant true.

### 3. What is stored, and where

`sessionStorage`, key `qb_calc_v1`. This matches the `qb_sid` philosophy in
[lib/session.ts](../../../lib/session.ts) — it survives reloads within the session, is gone
when the tab closes, and is never transmitted.

```ts
{ v: 1,
  slug: string,               // trade/town page this came from
  figures: { total, cis, materials, expenses, assetPurchases, assetDisposals },
  taxYear: string,
  showAdvanced: boolean,
  captured: boolean,
  leadId?: string }
```

- **No PII.** No name, mobile, email, UTR, NI, address or bank details — ever. A test asserts
  the persisted key set equals this allow-list, so adding `name` later fails CI rather than
  shipping quietly.
- **`slug` scopes it**, so carrying plumber figures into the electrician page is impossible.
- **The money *strings* as submitted, not the estimate object.** The estimate is re-derived by
  the same helper `onCalculate` uses, so a restored result cannot drift from a live one — and a
  rates change between sessions cannot resurrect a stale figure.
- Reads are zod-validated against a strict object; a wrong version, malformed JSON, unknown
  keys, or a throwing `sessionStorage` (Safari private mode) all self-heal to "no stored state".

### 4. Modules

Three new files, keeping the pure part testable without a DOM and not growing the
already-1159-line `Calculator.tsx`:

- **`lib/calculator/steps.ts`** — the `Step` union (moved out of `Calculator.tsx` with its
  explanatory comment), its runtime array `CALC_STEPS`, and `parseStep`.
- **`lib/calculator/resume.ts`** — `ResumeState` + schema, `clampStep`, `estimateFrom`, and the
  `sessionStorage` read/write/clear.
- **`lib/calculator/use-step-url.ts`** — client hook: post-hydration restore, `pushState` on
  forward transitions, one `replaceState` to normalise a clamped URL, and `popstate` →
  re-clamp → `setStep` (never writing the URL back on a pop).

`window.history.pushState` directly, **not** `router.replace` — the latter triggers an RSC
refetch on these dynamically rendered pages and can move scroll.

### 5. The hydration decision, and its cost

The restore runs in an effect, **not** a lazy `useState` initialiser. The server does render
this page and can see `?step=result`, but it cannot see `sessionStorage`, so it cannot know
whether the step is restorable — rendering anything but `input` would risk a hydration
mismatch. The accepted cost is a single frame of the input screen before the restored step
appears. The calculator sits mid-page below the fold, so this is preferred over adding a
server-rendered skeleton branch.

### 6. Invariants

- **A restore fires zero analytics.** Not `calc_done`, `calc_vat_gate`, `file_help_opened`,
  `hmrc_box_guide_opened` or `prepared_return_opened` — and neither does a `popstate`. Events
  record acts, not renders; without this, one refresh inflates the funnel.
- **No monetary value, and no lead id, ever reaches the URL** — the property that keeps
  cookie-policy.tsx:108 true.
- **Restore ⊆ reachable**, and the clamp is idempotent (§2).

### 7. Tests

- Split three ways rather than one file carrying it all: `lib/calculator/steps.test.ts` covers
  `parseStep` over valid tokens and garbage; `lib/calculator/clamp-step.test.ts` is the
  table-driven `clampStep` suite across all 10 requested steps × contexts (no figures /
  VAT-gated / estimate / captured / lead id / paper-post off / defaulted expenses), plus the
  idempotence and reachability properties; `lib/calculator/resume.test.ts` covers
  `readResumeState`/`writeResumeState`/`estimateFrom` — storage read rejecting a bad version,
  malformed JSON, unknown keys and a foreign `taxYear`, and the PII key allow-list. That last
  file runs under `@vitest-environment jsdom` (it exercises real `window.sessionStorage`), while
  `steps.test.ts` and `clamp-step.test.ts` stay DOM-free.
- `components/Calculator.test.tsx` in jsdom (following the
  [AutoRefresh.test.tsx](../../../components/admin/AutoRefresh.test.tsx) precedent — docblock
  environment, `@testing-library/react`, explicit `cleanup()`) covers the regressions that
  matter: `?step=result` with empty storage renders the input screen, a full restore renders
  the result screen with the stored figures, `?step=prepare_return` lands on the declaration
  gate, and `track` is not called on any restore (asserted via `setTracker`, not a fetch mock).

### 8. Companion changes

- **Cookie policy** — one sentence in the strictly-necessary paragraph of
  [app/cookie-policy/page.tsx](../../../app/cookie-policy/page.tsx), scoped to *the stored
  copy*: a copy of the figures you type is kept in your browser's session storage so a refresh
  doesn't lose your progress; that copy never leaves your device and is cleared when the tab
  closes. The policy already makes a strong promise about financial data; this keeps it
  complete.

  The scoping is load-bearing, not stylistic. An earlier draft said "the figures you type …
  stay in your own browser for the session", which reads as an assurance they never leave the
  device — false, because `calc_done` sends `total`, `cisDeducted`, `materials`, `expenses` and
  the low/central/high range to `/api/events`, persisted in the server-only `events` table. The
  claim has to be about the browser-held copy, which genuinely never leaves.

  **Out of scope, surfaced for a separate decision:** that `calc_done` transmission is
  pre-existing and untouched here, but it appears undisclosed to users.
  [app/privacy/page.tsx](../../../app/privacy/page.tsx) scopes lead details to "when you use
  the calculator **and ask us to follow up**" and CIS figures to "if you go on to become a
  customer", while the figures and computed range are in fact persisted on *every* completed
  estimate, keyed by the anonymous `qb_sid`. Worth a look on its own branch.
- **CLAUDE.md ledger** — a Corrections & gotchas entry for the `prepare_return` /
  hard-coded-confirmations trap.

## Blast radius

The live journey is unchanged for a subbie who never reloads: the same steps in the same order,
the same estimate from the same engine call, the same events. What changes is that the URL now
carries a step token after the first action, the browser Back button walks the flow instead of
leaving the page, and a reload resumes. `Calculator.tsx` keeps its structure; only the `Step`
union moves out and the step state comes from a hook.

## Out of scope

Restoring PII form fields (name, mobile, email, UTR, NI, address, bank); cross-device or
cross-tab resume; persisting anything server-side; a server-rendered skeleton for the restore
frame; and any refactor of `Calculator.tsx` beyond moving the `Step` union out.
