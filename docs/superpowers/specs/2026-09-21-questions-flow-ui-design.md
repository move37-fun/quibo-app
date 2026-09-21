# Questions / Documents / AI Review flow UI refactor

**Date:** 21 September 2026
**Branch:** `feature/questions-flow-ui`
**Status:** design approved in chat (Gabriel, 21 Sep 2026), pending spec review

## Problem

Five defects on the tokenised journey's Questions step, plus width drift across
the whole stepped flow. Gabriel raised them from staging.

1. The Documents step shows a "Your statement coverage" card; the Questions step
   does not, so a subbie on Questions cannot see how many months we read.
2. The sticky claim banner shows "Waiting on you £0.00" while six questions are
   outstanding, which reads as a broken calculation.
3. Body width differs on every step of the same flow.
4. One category produces several identically-titled cards, one per merchant.
5. Answering a card makes it jump to a different part of the page.
6. The per-line "you can't change one payment here" sentence overflows its cell.

## What the code actually does today

Findings from reading the tree at `b1fc65f`. Several of the reported items are
not what they appear to be, and the differences drive the design.

### Statement coverage is already built and simply unwired

`ParseProgressList` renders the coverage card whenever it receives a `taxYear`
prop (`components/upload/ParseProgressList.tsx:868`, `:953`). The Documents step
passes it (`app/upload/[token]/cis/page.tsx:142`). The Questions step mounts the
same component without it (`app/upload/[token]/questions/page.tsx:408`) despite
already having `taxYear` in scope (`:224`). Nothing new is required.

### The banner figures are correctly bound; the zero is honest

The banner reads `surface.expenseForm.draftTotalPence`, `heldTotalPence` and
`surface.questions.length` (`app/upload/[token]/questions/page.tsx:461-483`).
These are live values, not placeholders, and the label already reads "Ready to
claim".

`heldTotalPence` is the sum of `possiblePence` over held cards, and a held card
whose amount is not yet quantifiable contributes `null` by design: inventing a
figure for an unquantifiable hold is the fabrication the spec forbids (see the
doc comment on `ExpenseForm.heldTotalPence`, `lib/expense-form/types.ts`). So
"£0.00 with six questions outstanding" is arithmetically correct and means
"nothing held is quantifiable yet".

`ExpenseFormPage` already carries wording for exactly this, but it sits inside
the held section (`components/dashboard/ExpenseFormPage.tsx:639-648`), and that
section is **dead in production**: `heldCards` filters on `AWAITING_US`, and the
code records that no caller supplies `reviewReasons` (`:400-403`). The
explanation therefore exists nowhere a subbie can reach it.

This is a legibility defect, not a binding defect.

### The re-sorting is caused by bucketing on status

`ExpenseFormPage` splits `form.cards` into sections by status
(`components/dashboard/ExpenseFormPage.tsx:391-407`):

| Section | Filter | Live in production? |
| --- | --- | --- |
| `openCards` | `ready_for_draft` | yes |
| `yourCards` | `AWAITING_CUSTOMER` (`needs_answer`) | yes |
| `heldCards` | `AWAITING_US` (`needs_review`) | no |
| `excludedCards` | `excluded` | yes |
| `anythingElseCard` | `isAlwaysOpen` | yes |

Saving an answer posts to `/api/dashboard/answers` then calls
`router.refresh()`, which re-runs `buildExpenseForm` server-side and hands down a
fresh `form`. A card that was `needs_answer` becomes `ready_for_draft`, so it
leaves `yourCards` and appears in `openCards`: a different section, higher up the
page. The card does not merely re-sort, it changes parent.

No `key` change, memoisation or animation fixes this. The organising axis is the
cause.

### Which screen each defect is on

`ExpenseFormPage` takes a `presentation` prop (`"cards" | "sweep" |
"interview"`) and returns early for two of the three
(`components/dashboard/ExpenseFormPage.tsx:425`, `:507`):

| Presentation | Renders | Duplicate titles? | Re-sort? |
| --- | --- | --- | --- |
| `sweep` | one card at a time, with a progress bar | no, one card on screen | no, it is a wizard |
| `interview` | the "Anything else?" card only | no | no |
| `cards` | the full status-bucketed page | **yes** | **yes** |

The status bucketing described below therefore governs the `cards` branch alone.
On the token journey that branch renders only once `surface.questions.length ===
0`, as the "Review and change your expenses" screen
(`app/upload/[token]/questions/page.tsx:500-506`); `/dashboard/questions`
renders it by default.

The sticky banner sits on the page, outside `ExpenseFormPage`, so it shows on
all three branches. That is why the banner defect and the card defects were seen
on what looked like one screen but are two separate surfaces.

**Sweep and interview are not touched by this work.**

### One card per merchant, titled at category level

`buildExpenseForm` emits one `ExpenseCard` per merchant group, titled from
`CARD_TITLES[presentation]` (`lib/expense-form/build.ts:1101-1105`), with the
merchant names carried in `card.merchants` and shown only in helper text. A
subbie with Screwfix, Travis Perkins and Toolstation therefore sees three cards
that all say "Tools and materials".

The vehicle card is the one exception: it aggregates several merchant groups into
one card (`:1200-1207`), which is the most complex path in the file.

### The per-line refusal is a server-enforced rule, not a bug

`LedgerRow.notEditableReason` suppresses the "Change this" control, and
`POST /api/dashboard/dispositions` refuses the same lines
(`components/dashboard/TransactionLedger.tsx:659-712`). The rationale is
recorded there: a control writing a row nothing reads would let a subbie click,
watch the row change, and find their refund unmoved with nothing to explain it.
`reconcileGroupLines` exempts `"line"` rows from the group-share cap, and the
comment cites a real over-claim this produced (£400 claimed against the group
path's £360).

Gabriel's decision, 21 Sep 2026: **keep the refusal, make it legible.**
Re-enabling per-line overrides under an apportioned group would be a claim-logic
change requiring Aaron, and is explicitly out of scope here.

The genuine defect is presentational: the sentence renders inside
`<span className="shrink-0">` (`:705`) with no wrapping, so it overflows.

## Approach

Three options were considered for the merchant grouping.

**A. Presentation-layer grouping (chosen).** Bucket cards by
`presentationCategory` in the view. `build.ts` is untouched, so every
`questionId`, answer scope, draft key (`${cardId}:${fieldId}`), status
computation and sweep stays exactly as today.

**B. Data-layer merge** (one `ExpenseCard` per category holding N groups).
Rejected. `fieldsFor` is per-group, each merchant needs its own apportionment
answer under its own `questionId`, and `card.id` is the merchant key that draft
state and stale-scope filtering key off. Mis-scoping an answer writes a figure
against a merchant the subbie never saw, which is a wrong-tax-return defect.

**C. Group by category within each existing status section.** Rejected. Does not
fix the re-sorting, and lets one category appear up to four times on one page,
which is worse duplication than today.

A was chosen because the risk concentration in this area is answer mis-scoping,
and A touches none of it. It also resolves the duplicate titles and the
re-sorting with one structural change rather than two unrelated ones.

### Consequence to accept

Category becomes the page's primary axis, so Rich's §6.1 section ordering
(open, your questions, held, "Anything else?", excluded) stops being the page's
top-level structure. Status survives as a per-card badge and as ordering *within*
a category. This is an information-architecture change to a screen Rich
specified; it is Gabriel's call and he has made it. Flagged here so it is on the
record rather than discovered later.

"Anything else?" and the excluded list are not categories and keep their own
slots, after the category groups.

## Design

### 1. Statement coverage on the Questions step

Pass `taxYear={taxYear}` to the existing `ParseProgressList` mount in
`app/upload/[token]/questions/page.tsx`. The mount already sets
`familiesDefaultOpen={false}`; the coverage card is a sibling section and is not
affected by that prop, so it renders open, which is the intent.

### 2. Banner legibility

Keep all three figures and the "no combined total" invariant. Change only what a
zero held total renders as.

- `heldTotalPence > 0`: unchanged, show the money.
- `heldTotalPence === 0` and questions outstanding: show wording meaning "nothing
  we can put a figure on yet" rather than a bare `£0.00`.
- `heldTotalPence === 0` and nothing outstanding: `£0.00` is a true nil, keep it.

The wording moves into `FORM_COPY` and is reused by both the banner and the held
section, so the two surfaces cannot describe the same state differently. This is
the same rule the codebase already applies to `heldHelp`.

The third figure keeps its own count (`surface.questions.length`) and is
unchanged.

### 3. Width standardisation

Body shells across the stepped flow:

| Page | Today | Target |
| --- | --- | --- |
| `bank` | `max-w-xl` | `max-w-3xl` |
| `review` | `max-w-xl` | `max-w-3xl` |
| `questions` | `max-w-3xl` | unchanged |
| `return` | `max-w-2xl` | `max-w-3xl` |

Heroes already agree at `max-w-3xl` and are left alone. `JourneyRail` goes in the
same slot (directly above the page heading, `mb-2`) on each, which is where
`questions` and `return` already put it.

**Corrected during Task 3 review (fix round 1):** this table originally targeted
`max-w-2xl`, reasoning "the money step already uses it and it is the narrower,
more readable measure". That target was wrong: `questions/page.tsx` renders the
same `GroupLines` five-column row (date, description, amount, category,
"Statement") that forced `/dashboard/questions`'s own `PAGE_SHELL` up to
`max-w-3xl` on 10 Sep 2026 — narrowing it back to `2xl` wraps the description
column character by character into an unreadable ribbon (see that page's own
`PAGE_SHELL` comment). `max-w-3xl` is the actual target, because it is the one
value that both satisfies "all four steps agree" and respects that documented
768px floor; `2xl` never satisfied the second constraint.

### 4. Category grouping

A new client component, `components/dashboard/CategoryCardGroup.tsx`:

- Input: the cards for one `presentationCategory`, plus everything
  `ExpenseCardView` needs passed through.
- Renders one shadcn `Collapsible` per category: trigger shows the category
  title, the merchant count, the category's own summed statement total, and a
  status summary ("2 answered, 1 to go").
- Inside, one nested `Collapsible` per merchant, its trigger showing the merchant
  name, its total and its status badge, wrapping today's `ExpenseCardView`
  **unchanged**.

In its `cards` branch only (the `sweep` and `interview` early returns above are
untouched), `ExpenseFormPage` buckets `form.cards` by `presentationCategory`,
preserving `build.ts`'s emission order within each bucket so ordering is stable
and server-derived, then renders the category groups, then "Anything else?",
then the excluded list.

A category holding exactly one merchant renders the merchant level flattened,
so a single-merchant category does not cost two clicks to reach one card.

Default-open policy: a category containing anything `needs_answer` opens by
default; a fully answered category renders collapsed. This is evaluated on
**first render only** and held in component state, which is what prevents the
next point from regressing.

### 5. No layout shift on answer

Two rules, both required:

- A card's **parent never changes** when its status changes. Guaranteed
  structurally by point 4: `presentationCategory` is fixed at build time and no
  answer alters it.
- Open/closed state is **owned by the component, not derived from status** on
  every render. Seeded once from the default-open policy, then untouched by
  `router.refresh()`. Deriving it per render would re-collapse a category the
  moment its last question was answered, which is the same jump in a new form.

Cards keep `key={card.id}` (the merchant group key), which is already stable
across refreshes.

### 6. Merchant and line-item polish

- Replace the `shrink-0` span holding `NOT_EDITABLE_COPY` with a wrapping block
  (`whitespace-normal break-words`, no `shrink-0`), so the sentence wraps.
- Make the refusal legible rather than a dead sentence: keep the existing wording
  and add a control that scrolls to, and opens, the merchant-level question that
  *does* change this figure. The rule is unchanged and still server-enforced;
  the subbie is simply pointed at the thing that works.
- **"See the N payments" needs no work.** It is already a shadcn `Collapsible`
  with a `CollapsibleTrigger`, in both `components/dashboard/GroupLines.tsx:72-85`
  and `components/dashboard/ExpenseCardView.tsx:162-172`, and it already carries
  a merchant-naming `aria-label` against the visible merchant-agnostic text. The
  brief asked for it to be converted from a custom button; it is not one.
- "Change this" stays a plain `Button`, correctly: it opens an inline editor
  rather than disclosing existing content, so a `CollapsibleTrigger` would be the
  wrong semantic. Left as is.

## Out of scope

- Re-enabling per-line overrides under an apportioned group. Claim logic, needs
  Aaron.
- Box 10 / disposal proceeds. Unrelated open defect, tracked separately.
- Any change to `build.ts` card construction, `fieldsFor`, or answer scoping.
- Installing the `multi-step-form-06` block. Treated as a styling reference only
  (assumption stated in chat and approved).

## Testing

Component tests in the existing suites, one per behaviour:

1. Questions step renders "Your statement coverage" when the lead has a tax year,
   and does not when it has none.
2. Banner shows the explanatory wording, not `£0.00`, when `heldTotalPence` is
   zero with questions outstanding; shows `£0.00` when nothing is outstanding;
   shows the money when non-zero.
3. Banner never renders a combined total (pins the existing invariant).
4. Two merchants in one category render under one category trigger, not two
   sibling cards with the same title.
5. A single-merchant category renders flattened.
6. Answering a card leaves it under the same category trigger, with the category
   still open. This is the regression test for the jump, and it must be written
   so it fails against the current status-bucketed implementation.
7. `NOT_EDITABLE_COPY` renders in a wrapping container (assert the absence of
   `shrink-0` and presence of the wrapping classes on the element that holds it).
8. The refusal's pointer control targets the merchant-level field's id.

9. `presentation="sweep"` and `presentation="interview"` render exactly as
   before the change. These are the regression guards for the two branches this
   work must not touch.

Each assertion must be checked against the plausible wrong implementation before
being trusted, per the repo's "test whose name carries the requirement" trap.

Full gauntlet before the PR: `npm test`, `npm run typecheck`, `npm run build`,
`npm run lint`, `npm run check:american-identifiers`, `npm run check:no-em-dash`.
The last two are separate CI steps that the CLAUDE.md pre-PR list omits.

## Risks

- **Rich's §6.1 ordering is superseded.** Accepted above, on Gabriel's call.
- **The excluded and "Anything else?" slots must not be swept into categories.**
  Both are cross-category and would lose meaning inside one.
- **Two "left" counts can appear on screen at once.** On the sweep beat the
  sticky banner shows `surface.questions.length` ("Left 6") while the sweep's own
  header shows `sweepCards.length` ("6 left"), computed differently. They agreed
  in the state Gabriel screenshotted, but nothing makes them agree. Not fixed
  here; noted so it is not mistaken for a new defect introduced by this work.
- **Draft state is keyed `${cardId}:${fieldId}`** and must keep working across
  the new nesting. It is component-level state in `ExpenseFormPage`, above the
  grouping, so it is unaffected, but a test should cover a save from inside a
  nested merchant.
