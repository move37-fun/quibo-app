# Design: corrections to `/dashboard/questions`

**Date:** 2026-09-10
**Status:** approved (Gabriel, 10 Sep 2026), ready for an implementation plan
**Surface:** `app/dashboard/questions/page.tsx` → `ExpenseFormPage` → `ExpenseCardView`, and the
`lib/expense-form` + `lib/live-questions` libraries behind them
**Observed on:** `https://staging.quibo.co.uk/dashboard/questions?case=83b3bd44-873e-485d-9bf1-feaa65056dbf`

Eight defects reported from a live staging case. Five root causes; two of them each
account for a pair of symptoms, which is why fixing them in isolation would have left
the other half of each pair standing.

---

## 1. Root causes

| Reported | Cause |
| --- | --- |
| No way to revert "None for work"; no way to revert an AI exclusion; excluded section has no cards; no way to change an AI category | `buildExpenseForm` (`lib/expense-form/build.ts:328`) fabricates a **fieldless** card for every non-`proposed` outcome — `fields: []`, `claimCategory: "other"`, `presentationCategory: "other"` — and `ExpenseFormPage` renders that bucket as a plain `<ul>` of title + amount. For a customer-declined group the fields *do* exist and are simply never rendered. |
| "Some for work" collapses and resets to "All for work"; the "still to answer" message flashes and vanishes | `router.refresh()` returns a **new `form` object**, and `ExpenseFormPage`'s `seededFor !== form` identity check then resets both the local draft map and `pressedWithOutstanding`. For the dropdown this compounds with storage: `priorAnswersForGroup` can only tell SOME from ALL by whether a `group_work_amount` answer exists, and at that moment it does not. |
| "Anything else?" appears above the questions | `additional_expenses` is included in `openCards`, which renders first. |
| Overnight stay asks about travel and meals with no input | `trip_costs` carries `questionId: null` and `control: "linked_costs"`, which renders **only** an explanatory sentence. No `Answer` kind exists for it. |

### 1.1 The reset is not caused by the dropdown

Worth stating because it is the intuitive reading and it is wrong. A native `<select>`
fires no event when it is dismissed without a selection, so "clicking away" is not the
trigger. The sequence is: selecting SOME fires `onChange` → saves
`confirm{accepted: true}` → `router.refresh()` → a fresh `form` prop reseeds the drafts →
`priorAnswersForGroup` reads the group back as ALL. The refresh resolving a moment later
is what the customer experiences as "it reset when I clicked away". §5 fixes the cause;
§7's control change does **not** fix it and must not be described as if it does.

---

## 2. Principles this design holds to

Constraints already carried by the code, restated because several of them are the reason
an obvious-looking implementation would be wrong.

1. **One door.** `buildExpenseForm` is documented as *THE ONE DOOR*, and
   `reachableQuestionIds` derives the runner's remainder by **walking the cards**. A
   second card builder would be exactly the hand-kept parallel definition both docs warn
   against. Every new card shape goes through `buildExpenseForm` and `fieldsFor`.
2. **Presentation category is not claim category.** `PresentationCategory` decides
   titling and question shape; the nine `ExpenseCategoryId` values decide allowability
   behind `EXPENSE_TAXONOMY_SIGNED_OFF`. Nothing here adds to the latter.
3. **Regulated copy lives in `copy.ts`.** No customer-facing string is authored inline in
   a component. `copy.test.ts` scans `Object.values(FORM_COPY)`, so every new string must
   be a plain string value, never a function.
4. **A card falling off the screen must never read as an approved cost.**
5. **`use_of_home` is never pickable in a category control.** Its claim is HMRC's
   hours-banded flat rate on declared hours, never a share of a transaction; picking it
   claims a household bill in full *and* stacks on the flat rate. Aaron refused that
   method outright. Drive the exclusion off `needsCustomerHours`, never a hardcoded id.
6. **The deny list is regulated content.** `NEVER_ALLOWABLE` changes need Aaron's
   sign-off, not a code edit. This design does not alter the list (see §11).

---

## 3. Card model for excluded groups (items 1, 4, 5)

### 3.1 The change

`buildExpenseForm`'s non-`proposed` branch stops fabricating. Each such proposal becomes a
**real card**: real title, real `statementTotalPence`, and `groups: [p.group]` so
`GroupLines` renders its individual payments exactly as every other card does. The
"Not counted as expenses" section then renders `ExpenseCardView` like every other section,
which is what item 4 asks for.

### 3.2 Three exclusion reasons, three field sets — one dispatch

The reason a group is excluded decides which control it carries. There are three, and they
are **not interchangeable**:

| Reason | Where it comes from | Control | Reverting |
| --- | --- | --- | --- |
| Customer declined | a stored `confirm_*` with `accepted: false` | the card's existing all/some/none control, reading back NONE | change the control — no new plumbing |
| `personal` | the classifier read it as private spending | category picker + "leave it out", writing the **existing** `personal_spend` answer | already supported by `apply.ts`; only the control is missing |
| `never_allowable` | a `NEVER_ALLOWABLE` substring or `matchCardBillPayment` hit | matched phrase + warning + correction control (§4) | needs the new `deny_list_correction` answer |

A single `PresentationCategory` addition — `"excluded"` — is **not** enough to express
this, because the three need different fields. Add the reason to the card as its own
field, `exclusionReason: "declined" | "personal" | "never_allowable" | null` (null for
every non-excluded card), and dispatch on it in `fieldsFor`. Do **not** overload
`presentationCategory`: it drives titling, and two of these three keep the merchant's own
description as the title.

### 3.3 The runner's remainder shrinks by itself

`personal_spend:<key>` currently has no `CardField`, so `reachableQuestionIds` does not
contain it and the question is handed to `LiveQuestionsFlow` below the cards. **The same
merchant therefore appears twice today** — once as a fieldless row in the collapsed
excluded list, once as a question further down the page. Giving the card a field with that
`questionId` removes it from the runner automatically. This is the mechanism working as
designed; no change to `reachableQuestionIds`.

⚠️ Verify this in the implementation with an assertion, not by eye: a card field whose
`questionId` is `personal_spend:<key>` must make `runnerQuestions` shrink by one.

### 3.4 Re-categorising a proposed group (item 5)

`presentationCategoryFor` and `claimCategory` read the **effective** category
(`lib/live-questions/effective-category.ts`), not `p.outcome.category`. Title, question
wording and claim then all follow the customer's choice, which is the approved behaviour
("card re-derives from their choice").

Two things make this safer than it looks, and both should be pinned by test:

- `priorAnswersForGroup` resolves the amount field through `spec.amountFieldId`, so a
  stored `group_work_amount` follows a reshape (`work_amount_minor` ↔ `business_fee_minor`)
  rather than orphaning — the answer is keyed on the merchant, not the field id.
- `choiceAnswerDraft` already sends `category: card.claimCategory`. Once `claimCategory`
  *is* the effective category, that write stays self-consistent with no change.

⚠️ The mileage guard is unaffected and must stay so: `questions.ts` and `apply.ts` both
resolve category through `effectiveCategory`, so an override to `motor_and_fuel` meets the
same method lock as any other motor claim. `effective-category.ts`'s module doc records
what happened the last time two fields decided this one question — do not reintroduce a
second path.

---

## 4. The deny-list correction (items 1, 4 — regulated path)

### 4.1 Why an override is right here

The deny list is 14 lowercase substrings matched with `text.includes()` against the
normalised merchant key **and** each line's description
(`config/expense-categories.ts:320`). Its own doc is candid that `includes` is blunt, and
names false positives it deliberately dodged ("fine" would hit *Fine Foods*; "drawings"
would hit *Technical Drawings Ltd*).

Two different things were being conflated:

- **The rule** — "a parking fine is never deductible" — is not the customer's to
  overrule. Aaron confirmed the list on 5 Aug 2026 and struck nothing.
- **The match** — "this payment mentions *payment on account*, so it is personal tax" —
  is a text guess, and the customer is the only person who knows what it was.

Allowing a correction to the **match** does not touch the rule. Aaron set this precedent
himself: on client entertaining, where no narrative can distinguish entertaining from
subsistence, he agreed it should be "a confirmation rather than a hard block" (7 Aug 2026).

### 4.2 The new answer kind

`deny_list_correction`, shaped **symmetrically to `personal_spend`**:

```ts
| { questionId: string; kind: "deny_list_correction"; category: ExpenseCategoryId | null }
```

`null` = "agreed, leave it out". A category = "that is not what this was, it was for work",
and from there it is an ordinary claim taking the same guards as a rescued `personal`
group. Approved behaviour: the corrected cost goes **straight into the total** like any
other customer-confirmed answer, not into a holding bucket — "Export to Aaron" is not
built, so a parked correction would sit unclaimed indefinitely.

Four touch points, each mirroring the `personal` branch beside it:

| File | Change |
| --- | --- |
| `lib/live-questions/types.ts` | add the member to the **`Answer`** union only |
| `lib/live-questions/effective-category.ts` | `decidingAnswer` looks the id up for a `never_allowable` outcome; `effectiveCategory` returns `answer.category` (same semantics as `personal_spend`: null excludes, a category rescues) |
| `lib/live-questions/apply.ts` | the unconditional `continue` at `:269` becomes answer-aware, following the `personal` branch immediately below it |
| `app/api/dashboard/answers/route.ts` | accept the kind in `isValidAnswer`; it is group-scoped, so add its prefix to `GROUP_SCOPED_QUESTION_ID_PREFIXES` in `lib/expense-form/answer-scope.ts` |

⚠️ **That last row creates an asymmetry worth naming rather than discovering later.**
`personal_spend` is **not** in `GROUP_SCOPED_QUESTION_ID_PREFIXES` today, so its answers
never go stale when a later statement upload widens the merchant group — while
`deny_list_correction`, added to the list, would. Both directions are defensible (a
category correction is arguably a fact about the merchant, not about a line set), but
they should not differ by accident. **Recommendation:** add `deny_list_correction:` to the
list as specified, and leave `personal_spend` alone in this piece of work — widening the
staleness net over an existing answer kind changes what already-stored answers mean, which
is a separate decision with its own migration question. Record it as a known asymmetry.

### 4.3 ⚠️ Answerable, never asked — and what that does NOT mean

**Do not add a `Question` member for `deny_list_correction`.** If it entered the outstanding
set, every subbie would be asked to confirm their own parking fines, the "things to check"
count would grow, and Aaron's "stated, not negotiable" ruling would be inverted into an
interrogation.

A card field whose `questionId` is never outstanding is an established pattern here:
`works_from_home` and `additional_expenses` both work that way, and `answerScope` in the
save route judges answerability from **field visibility**, never from outstandingness.

⚠️ **NARROWED 10 Sep 2026, because as first written this constraint caused a Critical
defect.** It said only that `buildQuestions` keeps skipping `never_allowable`
(`questions.ts:251`), and that was read — reasonably — as "never touch that branch". The
consequence: a rescued group reached `claimFrom` with no `apportionment:<key>` answer able to
exist, because `questions.ts` `continue`s on the outcome *before* the `pushApportionment`
that the `personal` rescue reaches. So a rescued `motor_and_fuel` or `phone_and_internet`
group claimed its **full** total on box 20, private share never asked and never deducted —
while the identical correction routed through `personal_spend` was apportioned. Two doors,
one customer fact, two different tax outcomes, and every figure real enough to reconcile.

The line runs between two different questions:

- **Forbidden — "is this deny-listed cost claimable?"** An *unanswered* deny-list group must
  produce **zero** questions. That is the whole of Aaron's ruling and it is unchanged.
- **Required — "how much of this already-rescued cost was private?"** A group the customer
  has affirmatively rescued with a non-null category gets exactly the same follow-ups —
  attribution first, then apportionment — that every other rescued group gets. Withholding
  them is not caution; it is an over-claim.

So `buildQuestions`' `never_allowable` branch **does** fall through to the shared post-answer
path once a correction with a non-null category exists. The `Question` union still gains
nothing.

### 4.4 Informed, not a bigger-refund button

The card states which phrase matched — `matched` is carried on the outcome and survives the
store round-trip (`proposal-status.ts:132`) — and what the list assumed. Showing the trigger
is what makes the override a correction of a text match rather than a dispute with tax law.

### 4.5 Status while corrected

A `never_allowable` card with no correction stays `excluded`. Once corrected with a
category it becomes an ordinary card and leaves the excluded section. `cardStatusFor` needs
no new status: `applied.excluded` stops containing the group once `apply.ts` honours the
answer, so the existing derivation follows.

---

## 5. "Some for work" (item 2)

Selecting SOME reveals the amount box and **saves nothing**. When an amount is entered, the
confirmation and the amount are posted **together, in one request, in order**.

They cannot be two sequential POSTs, and both orderings fail differently:

- **confirm → amount:** if the second request fails, storage holds
  `confirm{accepted: true}` with no `group_work_amount`, which `priorAnswersForGroup` reads
  back as **ALL** — the group's full total, claimed, from a customer who said only part of
  it was for work. An over-claim that reconciles perfectly.
- **amount → confirm:** `answerScope` judges visibility from a rebuild in which no
  confirmation exists, so `work_amount_minor` is invisible and the amount 400s.

So `POST /api/dashboard/answers` gains an **optional `answers: [...]` array**. Every member
is validated — shape, then `answerScope` — **before any insert happens**; if any member
fails, none are inserted and the route 400s naming the failing member. The pair therefore
cannot half-land, which is the whole point: a half-landed pair is the over-claim above. The
single-answer body stays supported and unchanged — every other control still uses it.

⚠️ **Order within the array matters for VALIDATION, not for storage.** The two answers
carry different question ids (`confirm_*:<key>` and `group_work_amount:<key>`), and
`listAnswers` is latest-wins **per id**, so insert order cannot change which value wins.
What order decides is the visibility check: the amount is only answerable in a rebuild
where the confirmation is present, so the array must be validated **as a whole, with
every member folded in** — not member-by-member against the pre-request state, which
would refuse the amount exactly as the sequential amount-first POST does.

⚠️ `answerScope`'s existing behaviour is load-bearing and must be preserved: the route
rebuilds the form with the just-posted answers **already folded in**, which is what makes
this pair resolvable at all. Its own doc explains why filtering by scope is deliberately
skipped there.

Consequence to state on screen: SOME with no amount yet records nothing, so the card reads
`FORM_COPY.savedForChecking`. That is truthful — a share with no figure is not an answer —
and it is the approved behaviour.

---

## 6. Ordering, highlighting, and the confirm button (items 3, 8)

### 6.1 Section order

Confirmed/open → your questions → held → **"Anything else?"** → "Not counted as expenses".
`additional_expenses` splits out of `openCards` into its own slot.

⚠️ `isAlwaysOpen` must keep returning true for it. Resolution 2 in `ExpenseFormPage`
records why: if that card can ever fall into a collapsed bucket, an hours answer given
through it becomes write-once, costing roughly £216 a year with nothing on screen to say
so. Moving the card is a reorder, **not** a change to whether it is always open.

### 6.2 Highlighting cards that need an answer

`needs_answer` cards carry a tinted border and a `Badge`. One derivation, used by every
section that renders a card — not a class string repeated per call site.

Amber `primary` is the single brand hue; no new colour token, and nothing added to
`config/theme.ts` or `app/globals.css`.

### 6.3 The persistent message

`pressedWithOutstanding` stops being cleared by the `seededFor !== form` identity check —
that check exists to reseed **drafts** after a save, and clearing this flag with it is what
makes the message flash and vanish. It clears when the outstanding count actually reaches
zero.

### 6.4 The button stays enabled

`FORM_COPY.confirm` keeps calling `router.refresh()` — that is how a completed form reaches
the all-answered branch that owns authorisation, and the button files nothing. It
additionally moves focus to the first outstanding card.

A disabled button tells the customer they are stuck without telling them why; the six
reasons are the point, and they are off-screen. Enabled + a persistent count + highlighted
cards + focus moved to the first one converts the same information into an action. If this
proves wrong against real use, disabling it is a one-line change on top of this design.

---

## 7. Components and reuse (DRY)

### 7.1 Extractions — the DRY work this design depends on

| What | From → to | Why |
| --- | --- | --- |
| `TRANSACTION_CATEGORIES`, `NOT_BUSINESS`, `CategoryOptions` | module-private in `components/dashboard/QuestionRunner.tsx` → a shared module | The cards' category picker (§3.2, §4) and the runner's `PlaceUnknownQuestion`/`CashWithdrawalQuestion` must offer **one** list. Two copies drift, and the drift that matters is `use_of_home` reappearing in one of them (principle 5). Keep the `notBusinessLabel` prop — the call sites word it differently on purpose. |
| The three exclusion field sets | one `fieldsFor` dispatch on `exclusionReason` | Not three components with their own copy. |
| Card highlight tone + badge | one helper consumed by all card-rendering sections | §6.2. |
| `FieldRow`'s hand-rolled label + help markup | shadcn `Field` primitives | §7.2. |

### 7.2 shadcn components to use

Already installed under `components/ui/`, so no registry additions are needed:

| Component | Use |
| --- | --- |
| `Field`, `FieldLabel`, `FieldDescription`, `FieldError` | replaces `FieldRow`'s hand-rolled `<div className="flex flex-col gap-1.5"> / <label> / <p className="text-sm text-muted-foreground">`. One primitive for every field's label, help sentence and validation message. |
| `Badge` | the "needs your answer" marker (§6.2) |
| `Item`, `ItemGroup`, `ItemContent`, `ItemTitle`, `ItemDescription`, `ItemActions` | the deny-list warning row, and the trip-cost tick list (§8) |
| `Checkbox` | trip-cost line selection (§8) |
| `Separator` | between the reordered sections (§6.1) |
| `Card`, `Button`, `Input`, `Collapsible` | unchanged, as today |

### 7.3 ⚠️ Controls: radio, not dropdown — with one deliberate exception

`SegmentedRadio` / `SegmentedRadioItem` (`components/ui/segmented-radio.tsx`) is built on
Base UI **Radio**, not **Select**, so the Floating-UI layout measurement that jsdom cannot
provide — the documented reason `ExpenseCardView` and `QuestionRunner` both hand-roll a
native `<select>` — **does not apply to it**. It also already implements the rule this form
needs: `value={null}` for "nothing chosen yet", and no default, because a pre-selected
option states something the customer never said.

- **2–3 short options** (`overnightWork`, `works_from_home`) → `SegmentedRadio`.
- **4 options, or long labels** (`toolsBusinessUse`, `qualifyingClothing`,
  `accountancyService`, and the excluded cards' none-state control) → vertical
  `RadioGroup` (`components/ui/radio-group.tsx`). Four segments of "All for work" /
  "Some for work" / "None for work" / "Not sure" do not fit a 400px-wide segmented track,
  and the labels are Rich's copy — not ours to shorten.
- **The 9-option category picker** → keeps a **native `<select>`**, styled to match
  `Input` via the existing `nativeSelectClass`. This is the one place shadcn `Select` is
  declined, and the reason is the existing one: Base UI `Select` positions through
  Floating UI, making it the flakiest thing to test on this page.

⚠️ Do not describe the control change as the fix for item 2 — see §1.1. It is a
usability and consistency improvement that happens to remove a whole class of
dismiss-related state loss; the reset itself is fixed in §5.

---

## 8. Overnight-stay trip costs (item 6)

Decided without escalation, as instructed.

**Not** a free-text box, and not deletion of the field. `CardAnswerValue` already carries
`{ kind: "linked_costs"; transactionIds }`, and `presentation-category.ts` states that
accommodation is matched **before** suppression because "suppressing it would lose the only
route by which travel meals can legitimately be claimed". The field was designed to be the
link between an overnight stay and the trip's own costs; today those costs are parsed,
suppressed into no card at all, and the accommodation card carries a dead field implying we
handled them.

So: a **tick-list of the trip's already-parsed food and travel lines**, drawn from the
suppressed subsistence groups within a date window around the accommodation lines, and
confirmed by the customer under the already-signed `travel_and_subsistence` category. One
new `Answer` kind carrying the chosen transaction ids. No new allowability question, and
"Anything else?" stays the route for costs genuinely missing from the statements.

**This is the natural second PR.** It is the only item needing a new answer kind beyond
§4's, and the other seven items are independently shippable. If it is deferred, the interim
state must not stay as it is: remove the dead field and say in the accommodation card's
help text that trip travel and meals go in "Anything else?" — a form that asks a question
with no way to answer it is the defect that prompted the report.

---

## 9. Data flow

```
proposals (categorise_proposals + live parse)
  │
  ├─ splitByScope ─────────────► inScope / stale
  │
  └─ buildExpenseForm
       ├─ buildQuestions ──────► outstanding  (never_allowable asked only AFTER a
       │                                       rescue, and never about the rule — §4.3)
       ├─ applyAnswers ────────► confirmed / excluded  (deny-list correction honoured — §4.2)
       ├─ effectiveCategory ───► presentation + claimCategory  (§3.4)
       └─ fieldsFor
            ├─ proposed        → today's field sets
            └─ exclusionReason → declined | personal | never_allowable  (§3.2)
                                   │
ExpenseFormPage ◄──────────────────┘
  order: confirmed → yours → held → anything else → not counted   (§6.1)
  save:  POST /api/dashboard/answers  { leadId, answer }           (unchanged)
                                      { leadId, answers: [...] }   (new, §5)
         → answerScope visibility check → insert → router.refresh()
```

---

## 10. Testing

TDD per item; a test that reproduces the defect before the fix.

**Library (`lib/expense-form`, `lib/live-questions`)**

- a `personal` proposal produces a card with a `personal_spend` field, and `runnerQuestions`
  shrinks by one (§3.3)
- a `never_allowable` proposal produces a card carrying its `matched` phrase
- `buildQuestions` emits **no** question for a `never_allowable` proposal, corrected or not (§4.3)
- a `deny_list_correction` with a category reaches `applyAnswers` as a claim; with `null` it
  stays excluded with a customer-attributed reason
- a corrected group's card re-derives title and `claimCategory` from the effective category,
  and keeps its stored `group_work_amount` (§3.4)
- the `use_of_home` exclusion holds for **every** category control, driven off
  `needsCustomerHours`
- `golden-master.test.ts` and `specimen-fixture.ts` updated deliberately, with the diff
  reviewed rather than regenerated blind

**Route**

- `{ answers: [confirm, amount] }` inserts both; a rejected member inserts neither
- an amount posted alone still 400s (`not_answerable`) — the guard is unchanged
- `deny_list_correction` accepted, and scope-stamped

**Component**

- SOME survives a `router.refresh()` with its box open and its value intact (§5)
- the outstanding message persists across a refresh and clears at zero (§6.3)
- section order, including "Anything else?" immediately before "Not counted as expenses"
- `needs_answer` cards carry the badge; excluded cards render `GroupLines`

⚠️ Run the suite with `--reporter=json` and assert `numFailedTestSuites === 0`. The printed
pass count hides a suite that crashed on import and registered zero tests.

⚠️ `vitest.config.ts`'s `exclude` must keep spreading `configDefaults.exclude` — this work
happens in a worktree under `.claude/worktrees/`, and Vite's glob descends into
dot-directories.

Pre-PR: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`. `npm run preview`
is not required — nothing here is Cloudflare-runtime-specific.

---

## 11. Out of scope

- **`NEVER_ALLOWABLE` is DELIBERATELY UNCHANGED — decided 10 Sep 2026, not deferred.**
  `"payment on account"` is the sharpest false positive found: it is standard
  builders'-merchant wording, so a subbie paying down a Travis Perkins or Jewson account is
  denied as personal tax. `"national insurance"` has the same shape against an insurance
  broker with "National" in its name.

  An earlier draft of this spec proposed narrowing the entry to
  `"hmrc payment on account"`. **That is the wrong fix, and the reasoning is worth keeping
  so it is not re-proposed.** The current entry fails as a FALSE POSITIVE, which
  under-claims — a real cost denied, recoverable, and now visible with a correction control
  (§4). Narrowing it swaps that for a FALSE NEGATIVE: a genuine HMRC self-assessment
  payment on account whose narrative does not contain "hmrc" would pass the deny list and
  be proposed as a claimable expense. That is an OVER-claim on a real tax return, and
  `config/expense-categories.ts`'s own doc names the asymmetry — "A false positive here
  UNDER-claims: the safe direction, but still a wrong return". Trading a safe error for an
  unsafe one to save the customer one click is the wrong trade.

  So the deny list keeps its deliberate bias, and §4 puts the judgement where the
  information actually is: the customer knows whether that £820 went to a builders'
  merchant or to HMRC, and the list cannot. **Aaron is to be TOLD what we found and what we
  built, not asked to loosen his list.**
- Any change to the nine `ExpenseCategoryId` values, `EXPENSE_TAXONOMY_SIGNED_OFF`, or
  `SECOND_CHECK_SIGNED_OFF`.
- Reintroducing a route-choice fork, or any change to the paper-post flow.
- Making `needs_review` reachable. `status.ts` records why every apparent candidate is
  already told truthfully elsewhere; nothing here supplies a `reviewReasons` entry.
- Removing `QuestionRunner`/`LiveQuestionsFlow`. It still asks turnover, CIS materials,
  disposal and the vehicle-detail kinds no card covers; §3.3 shrinks its remainder by two
  kinds and no more.
