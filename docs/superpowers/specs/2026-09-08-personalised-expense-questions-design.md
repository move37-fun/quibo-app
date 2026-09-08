# Personalised expense questions — one page of cards (Rich's page 6)

**Date:** 8 September 2026
**Status:** design, approved in chat before writing
**Authority:** Rich's v3.3 handover pack, emailed 4 September 2026
(`quibo-gabriel-email-pack.zip` → `quibo-gabriel-handover/`), plus Aaron's rulings already
encoded in `config/capital-allowances.ts` and `config/expense-categories.ts`.

## 1. What this is

Rich's page 6 replaces the one-question-at-a-time live-questions runner with **one page of
cards**: the subbie uploads statements, sees their own spending grouped and totalled, and
confirms the work share of each group. His words, from `quibo-expense-flow-for-gabriel.md`:

> **Upload statements → check the main work costs on one page → confirm.**

The page is titled **"Check your main work costs"** and its subtitle is **"These questions are
based on the payments in your statements."** `quibo-one-page-expenses.png` is the presentation
authority; `quibo-code-for-gabriel.txt` (`ruleVersion: '3.3'`) is the machine contract.

This is not a greenfield build. Most of the machinery exists (§4) and is deliberately reused.
What changes is the **shape** of the surface and the **status model** behind it.

## 2. Scope

**In scope.** The merchant-group cards, on one page, with the amount found, merchant names in
the helper text, conditional reveal inside a card, the optional "Anything else?" card, the
fourth status ("needs review", which shows a held amount separately), and the answer-scope
migration that stops a stale answer covering new spending.

**Out of scope, deliberately.** The case-level questions — `turnover_declared`,
`cis_materials_declared`, `disposal_proceeds`, `disposal_asset_kind` — stay on a following
step. They are not on Rich's page 6 at all, that page is titled "work costs", and they feed
SA103S box 9 and box 10. Moving income-side questions onto an expenses page would restructure
the path that produces the return for no gain Rich asked for.

**Also out of scope:** running Rich's 12 sample bank PDFs through the real parser (§15).

## 3. Rich's pack contradicts itself, and the precedence rule resolves it

The pack contains two generations of design. `START-HERE-GABRIEL.md` states the rule:

> The version 3 simple flow takes precedence over the earlier detailed journey.

and, about the 28KB question library:

> Do not expose that full library as a customer questionnaire.

So the ordering is:

| Document | Role |
| --- | --- |
| `quibo-expense-flow-for-gabriel.md` (v3.3) | **The customer-facing authority.** |
| `quibo-one-page-expenses.png` | The presentation authority. |
| `quibo-code-for-gabriel.txt` (`ruleVersion '3.3'`) | The machine contract for cards and fields. |
| `quibo-question-rules-for-gabriel.md` (34KB) | The AI **analyst's** reference. Not a customer form. |
| `quibo-ai-question-library.json` (v2.0) | Same. Its `customer_form_policy` block is the exception and is binding. |

⚠️ **The specific trap.** The rules doc §4 mandates three always-on checks — homeworking hours,
"any other work costs?", and separate reimbursements — "even when no matching bank transaction
is found". The v3.3 flow doc says *"Remove blanket food, laundry and home-office claim prompts
from the standard flow"*, and the library's `customer_form_policy.standard_sections` lists only
`grouped_main_work_costs`, `vehicle_work_percentage`, `phone_work_percentage` and
`optional_item_and_work_cost`, with `routine_optional_claim_prompts: false`.

Resolution, and it is not uniform across the three:

- **"Any other work costs?"** survives — it *is* `optional_item_and_work_cost`, the
  "Anything else?" card.
- **Homeworking** comes off the page. See §10, which also records why the obvious
  implementation of that decision is circular.
- **Reimbursements** stay. Rich exempts income correctness from the simplification —
  *"Simplify expense hunting, not income reporting or the correctness of amounts actually
  claimed"* — and a missed reimbursement is an **over-claim**, the dangerous direction. This is
  the one place we knowingly keep something §4 mandates and the flow doc's spirit would drop.

## 4. What already exists — do not rebuild it

Verified by reading the code on 8 September 2026.

| Already built | Where |
| --- | --- |
| `/dashboard/questions`, gated on `CUSTOMER_DASHBOARD_ENABLED` then `EXPENSE_TAXONOMY_SIGNED_OFF` | `app/dashboard/questions/page.tsx` |
| `buildQuestions(proposals, answers, locks, knownVehicles) → readonly Question[]`, pure derivation of the **outstanding** set | `lib/live-questions/questions.ts` |
| `applyAnswers(...) → { confirmed, excluded, outstanding }` | `lib/live-questions/apply.ts:174` |
| `Proposal` / `Confirmed` brands; `asConfirmed` is the only producer | `lib/expense-categorise/types.ts:157-198`, `lib/live-questions/types.ts:597` |
| Append-only answer storage | `live_question_answers`, migration `20260810120000` |
| Per-vehicle mileage-vs-actuals lock — **this is Rich's "how was this vehicle claimed last year"** | `expense_method_locks`, `lib/live-questions/method-lock.ts` |
| `VehicleFinanceType = outright \| hire_purchase \| pcp \| lease \| not_sure`, `financeTypeAllowsAllowance` (lease → `"no"`, pcp/not_sure → `"review"`) — **this is Rich's arrangement question and his "no second claim on a leased van"** | `config/capital-allowances.ts` |
| Nine claim categories + `NEVER_ALLOWABLE` (11 substrings) | `config/expense-categories.ts` |
| Per-merchant line expansion, an Aaron sign-off condition (7 Aug 2026) | `components/dashboard/GroupLines.tsx` |
| An audience-neutral review table, built for this and mounted admin-only | `components/categorise-review/CategoriseReviewTable.tsx` |

⚠️ Two stale claims found while reading, both fixed by this branch's doc updates:
`.claude/rules/expense-pipeline.md` says the `Question` union has **eighteen** kinds; it has
**22** (`lib/live-questions/types.ts:193-285`). And `CategoriseReviewTable`'s own docblock says
the customer view is "planned"; it is still not imported anywhere under `app/dashboard/`.

⚠️ Adding a `Question` kind is a four-edit operation and **only three are compiler-enforced** —
`isValidAnswer` in `app/api/dashboard/answers/route.ts` is not. Any new answer kind this design
introduces must be added there by hand, and a test must cover it.

## 5. The card model

New directory `lib/expense-form/`:

| File | Responsibility |
| --- | --- |
| `types.ts` | `ExpenseCard`, `CardField`, `FieldControl`, `CardStatus`, `ExpenseForm`, the percentage brands |
| `build.ts` | `buildExpenseForm(input) → ExpenseForm` |
| `presentation-category.ts` | The presentation categories and their mapping onto the nine claim categories |
| `matchers.ts` | `matchAccountancy`, `matchSubsistenceSuppression` |
| `status.ts` | The four-status derivation |
| `percent.ts` | `privateUsePercentFromWorkUse` — the only door between the two conventions |
| `copy.ts` | Every customer-facing string, in one place |

`buildExpenseForm` **calls `buildQuestions` internally**. There must stay exactly one definition
of "which fact is still missing"; `editableAnswers` already sets that precedent by probing
`buildQuestions` rather than reconstructing question shapes. Taking the outstanding set as a
parameter instead would let a caller supply one inconsistent with the answers.

```ts
export type FieldControl =
  | "choice"
  | "money"
  | "percentage"
  | "short_text"
  | "linked_costs"
  | "item_amount_rows";

export interface ChoiceOption {
  value: string;
  label: string;
}

/** A stored answer, as the card renders it back for editing. */
export type CardAnswerValue =
  | { kind: "choice"; value: string }
  | { kind: "money"; pence: Pence }
  | { kind: "work_use_percent"; percent: WorkUsePercent }
  | { kind: "text"; text: string }
  | { kind: "items"; items: readonly { label: string; pence: Pence }[] }
  | { kind: "linked_costs"; transactionIds: readonly string[] };

export interface CardField {
  /** Stable within the card. Matches Rich's field ids where one exists. */
  id: string;
  /**
   * The live_question_answers question id this field writes to, or null for a
   * display-only field. Null fields are never accepted by the save route.
   */
  questionId: string | null;
  label: string;
  control: FieldControl;
  /**
   * One or two short sentences saying what was found and what the answer means.
   * NON-OPTIONAL on purpose: Rich requires every visible question to carry it
   * ("Every visible question has one or two short sentences"), so the type makes
   * an un-helped field impossible rather than merely discouraged.
   */
  help: string;
  /** Reveal condition, evaluated against this card's answers. */
  when: { field: string; equals: string } | null;
  options?: readonly ChoiceOption[];
  /** money control: inclusive bounds, whole pence. maxMinor is the group total. */
  minMinor?: Pence;
  maxMinor?: Pence;
  /** percentage control: always 0..100. */
  min?: number;
  max?: number;
  /** Prefilled prior answer, rendered as an editable summary. */
  answer: CardAnswerValue | null;
}

export type CardStatus =
  | "needs_answer"
  | "needs_review"
  | "ready_for_draft"
  | "excluded";

export interface ExpenseCard {
  /** A merchant-group key, or a vehicle id for an aggregated vehicle card. */
  id: string;
  presentationCategory: PresentationCategory;
  /** The nine signed-off categories decide the claim. Never derived from presentation. */
  claimCategory: ExpenseCategoryId;
  /** Category-level title, per the screenshot: "Van costs", not "Shell fuel". */
  title: string;
  /** Named in the helper text, not the title. */
  merchants: readonly string[];
  /**
   * A vehicle card aggregates several merchant groups (fuel, garage, insurer,
   * DVLA). Every other card holds exactly one.
   */
  groups: readonly MerchantGroup[];
  /** The amount found. Always displayed, whatever the status. */
  statementTotalPence: Pence;
  /** Rich's constant: "Spending found; not an approved tax deduction." */
  amountMeaning: string;
  status: CardStatus;
  /**
   * What it WOULD claim, shown separately while held. Null when the card is not
   * held — and ALSO null when it is held but not yet quantifiable. Arco with no
   * clothing-type answer has no possible amount at all, only a
   * statementTotalPence; the van, whose percentage is answered, has £1,488.
   */
  possiblePence: Pence | null;
  /** What it does claim. Non-null only when ready_for_draft. */
  claimablePence: Pence | null;
  fields: readonly CardField[];
  /** For GroupLines expansion. */
  lines: readonly CandidateLine[];
}

export interface ExpenseForm {
  taxYear: string;
  ruleVersion: string;
  isSpecimen: boolean;
  cards: readonly ExpenseCard[];
  /** Sum of claimablePence over ready_for_draft cards only. */
  draftTotalPence: Pence;
  /**
   * Sum of possiblePence over held cards. Displayed separately, never added in.
   * Held cards with a null possiblePence contribute nothing — an unquantifiable
   * hold cannot be totalled, and inventing a figure for it would be the exact
   * fabrication Rich forbids.
   */
  heldTotalPence: Pence;
}
```

⚠️ `draftTotalPence` and `heldTotalPence` are **two totals with no combined field**, for the
same reason `CapitalAllowanceComponents` carries two — a combined total is the number someone
would put on a return, and it would be wrong.

## 6. Presentation category is not claim category

Rich wants "Boots & clothing", "Accountant", "Van costs". His analyst taxonomy has 30 codes.
Ours has **nine**, signed off by Aaron behind `EXPENSE_TAXONOMY_SIGNED_OFF`.

So `PresentationCategory` decides **the title and the question shape only**. The nine keep
deciding allowability. Reopening a signed allowability gate to gain presentation specificity
would be the wrong trade, and `EXPENSE_TAXONOMY_SIGNED_OFF` exists precisely to make that
reopening deliberate.

```ts
export type PresentationCategory =
  | "tools_materials"
  | "clothing"
  | "phone"
  | "vehicle"
  | "accountancy"
  | "accommodation"
  | "subsistence"
  | "other";
```

| Presentation | Derived from | Question shape |
| --- | --- | --- |
| `tools_materials` | `tools_and_equipment`, `materials` | all/some/none split |
| `clothing` | `protective_clothing` | the safety/uniform split, with the money field relabelled |
| `phone` | `phone_and_internet` | work-use percentage |
| `vehicle` | `motor_and_fuel` | the vehicle route (§9) |
| `accountancy` | `professional_fees` **and** `matchAccountancy` | business / personal / both |
| `accommodation` | `travel_and_subsistence` **and** an accommodation trigger | overnight trip, then linked costs |
| `subsistence` | `travel_and_subsistence` **and** `matchSubsistenceSuppression` | **suppressed** — no card |
| `other` | everything else — an unmatched `professional_fees`, insurance, training, parking, public transport, and every `other` group | all/some/none split, or a short-text purpose when the group is unplaceable |

⚠️ The rules doc gives parking and travel their own question (*"Which work journey was this
for?"*), and training its own (*"What was the course or registration for?"*). Those are the
**analyst's** reference, not the v3.3 flow, and Rich's instruction is explicit: *"Other clear
business costs found in the records can join the grouped work-cost list; do not make a new
questionnaire for each category."* They deliberately get the generic split. Do not "restore"
them from the rules doc — §3 is the precedence rule.

### Two deterministic matchers, and why each earns its keep

I told Gabriel in chat there would be one matcher. There are two. The second is a suppression
rule, not a specificity gain, and dropping it would produce an over-claim invitation.

**`matchAccountancy`** — an over-claim guard, not cosmetics. Rich and HMRC both single out that
the personal Self Assessment part of an accountant's fee is **not allowable**
([HMRC legal and financial costs](https://www.gov.uk/expenses-if-youre-self-employed/legal-financial)).
Our nine cannot distinguish an accountant from a trade subscription — both are
`professional_fees` — so without a matcher the fee gets a generic "were these for work?" card,
and "All" over-claims the personal portion. Match → the business/personal/both card, whose
"Both" reveals one box for the business-accounts part. **No match → the generic split**, which
is less specific but never wrong. It fails safe.

**`matchSubsistenceSuppression`** — Rich is explicit that food must not get a card unless the
customer raises the claim: his reference code does `if (!g.customerRequestedClaim) continue`,
and §12 says *"Its Tesco/Greggs/Subway spending must not automatically create a meals
questionnaire."* Without a matcher, a supermarket group categorised `travel_and_subsistence`
gets a generic "were these for work?" card — inviting a claim on groceries. Match →
**no card**, and the group is preserved in the review record as *not included* (never as
"legally disallowed", per Rich).

⚠️ These matchers err in **opposite** directions and that is deliberate. `matchAccountancy`
errs toward **not** matching (generic card, correct but coarse). `matchSubsistenceSuppression`
errs toward **matching** (suppress). Genuine travel meals on a confirmed overnight trip are
still reachable — through the accommodation card's `linked_costs`, not through a standalone food
card. Both follow the `NEVER_ALLOWABLE` / `matchCardBillPayment` pattern: deterministic,
substring-based, no model call, and testable against held-out narratives.

⚠️ `NEVER_ALLOWABLE`'s own docblock warns that bare entries hit genuine suppliers. The same
applies here: `matchAccountancy` must not match "ACCOUNTS DEPT", and
`matchSubsistenceSuppression` must not match a builders' merchant that happens to contain a
café's name.

## 7. Conditional visibility, and the suppression asymmetry

Two behaviours that look like one and are not:

- **A structural fact already established → the field is omitted entirely.** Rich's reference
  code emits the vehicle-type question only `if (!g.vehicleType)` and the arrangement question
  only `if (!g.arrangementEstablished)`.
- **An answered value → the field is still rendered, prefilled, editable.** His own generated
  output emits `work_percent` for both the van and the phone *despite* both being answered
  (`answers: { work_percent: 80 }`), because a saved answer must "render as an editable
  summary".

So *"Never show a question whose answer is already reliably established"* refers to the first
kind only. Conflating them either hides answers the subbie must be able to change, or re-asks
facts we hold.

**Reveal within a card** follows Rich's `when: { field, equals }`, evaluated by
`visibleCardFields(card, answers)` — the analogue of his `visibleFields`.

⚠️ **Visibility is authoritative on the server.** The client reveals live for responsiveness,
but the save route recomputes visibility and **refuses** an answer to a field that is not
visible. Otherwise a group answered "None for work" could still carry a `work_amount_minor`,
and the claim would not match the answer the subbie gave.

## 8. Four statuses, and the draft total

Rich's §6 defines four. `applyAnswers` returns three buckets today. The missing one is
**"needs review"**: answered, but the claim is still withheld, with the possible amount shown
*separately* rather than hidden.

| Status | When | In the draft total |
| --- | --- | --- |
| `excluded` | never-allowable, or the subbie answered "None" | no |
| `needs_answer` | `buildQuestions` still returns a question for this group or vehicle | no — `possiblePence` shown if a percentage is known |
| `needs_review` | nothing outstanding from `buildQuestions`, but the claim is still withheld — exactly three causes: a method-lock conflict, `financeTypeAllowsAllowance` → `"review"`, or `not_sure` answered on a field the claim depends on | no — `possiblePence` shown **separately** |
| `ready_for_draft` | `applyAnswers` yields a `ConfirmedClaim` | **yes** |

`not_sure` and blank are **stored as pending**. Never coerced to 0 and never to 100 — Rich's
reference code comments this at the validation boundary: *"Pending, never a fabricated zero."*

⚠️ **Removing a question from the screen must never auto-approve the cost.** A suppressed card
(`subsistence`, or homeworking per §10) is `excluded`-as-not-included, never `ready_for_draft`.

### This reproduces Rich's acceptance figure exactly

From the specimen (`quibo-bank-form-input.json` + `quibo-sample-input/customer-answers.json`),
rules doc §12 requires a draft total of **£10,519.20**:

| Group | Found | Answer held | Status | Claimable |
| --- | --- | --- | --- | --- |
| Travis Perkins + Screwfix | £10,200 | `business_use: "all"` | `ready_for_draft` | **£10,200.00** |
| Vodafone | £456 | `work_percent: 70` | `ready_for_draft` | **£319.20** |
| Shell (van) | £1,860 | `work_percent: 80`, arrangement unknown, previous method `null` | `needs_answer` | — (possible £1,488) |
| Arco | £372 | none | `needs_answer` | — (`possiblePence` null) |
| Accountant | £540 | none | `needs_answer` | — (`possiblePence` null) |
| Tesco / Greggs / Subway | £2,838 | `customerRequestedClaim: false` | suppressed, not included | — |
| Owner drawings, tax, parking fine, CIS receipts | — | — | not expense / excluded | — |

`draftTotalPence` = 1020000 + 31920 = **1051920**. Every intermediate is exact integer pence
(45600 × 0.70 = 31920; 186000 × 0.80 = 148800).

⚠️ **The van is the case that proves the model.** Its work-use percentage **is** answered, and
it is still held, because the previous method is unknown. An implementation that treats "the
percentage is answered" as sufficient produces £12,007.20 and reconciles perfectly.

⚠️ **The food £300 is a single group-level estimate** across three merchants. Rich: *"Do not
assign invented business amounts to individual food transactions or sum it three times."*

## 9. The vehicle route

Rich's requirements are almost entirely already satisfied by `config/capital-allowances.ts` and
`expense_method_locks` (§4). Two things are new.

### (a) A vehicle card aggregates several merchant groups

Rich's van section adds up *"fuel, repairs, servicing, MOT, insurance, vehicle tax and
breakdown cover"*. These all categorise as `motor_and_fuel` but arrive as **different merchant
groups** — Shell, a garage, an insurer, DVLA. So a vehicle card is the only card that is not
1:1 with a group; hence `ExpenseCard.groups` is a list.

**Section trigger.** The card appears when **any** of Rich's seven signals is present: fuel;
garage, repairs, servicing or MOT; insurance, vehicle tax or breakdown cover; rental;
purchase or finance; an existing vehicle record; or a customer-declared vehicle cost.

⚠️ *"Absence of a garage bill alone does not establish absence of vehicle costs."* The trigger
is a disjunction and must be tested as one — a fuel-only subbie still gets the card.

⚠️ **If the vehicle kind is unknown, the title is "Vehicle costs" and we ask car/van.** Never
guess. Rich states this explicitly, and the kind changes the tax treatment: a car's capital
allowance reaches box 24.1 or 25 and never box 20, while a van is ordinary kit.

### (b) ⚠️ The percentage convention is INVERTED against ours, and both readings reconcile

**Rich asks work use. We store private use.**

- Rich: *"What percentage was for work?"* → `80`. The screenshot renders `Work use [80] % 20% private`.
- Us: `vehicle_private_use { vehicleId, privateUsePercent }` and
  `apportionment { privateUsePercent }`, consumed by `afterPrivateUse(pence, privateUsePercent)`.

It is inverted on the **phone** too: Rich's 70% work is our 30% private.

Wire "work use 80" into `privateUsePercent` and the claim becomes **20%** of the spend instead
of 80% — a **four-fold under-claim that produces a perfectly plausible figure**, passes every
existing test, and errors nowhere. This is the same defect shape as the credit-card statement
inversion, so it gets the same structural defence rather than a convention someone must
remember:

```ts
declare const workBrand: unique symbol;
declare const privateBrand: unique symbol;

/** The subbie's answer, as Rich asks it. */
export type WorkUsePercent = number & { readonly [workBrand]: true };
/** What we store and what afterPrivateUse consumes. */
export type PrivateUsePercent = number & { readonly [privateBrand]: true };

/** The ONLY door between the two conventions. */
export function privateUsePercentFromWorkUse(work: WorkUsePercent): PrivateUsePercent;
```

- A bare `number` cannot cross into either, so the wrong assignment is a **type error**.
- The conversion runs **server-side**, in the save route, so a client bug cannot become a wrong
  claim.
- The stored representation stays private-use. Changing it would touch recompute and an
  append-only table with existing rows, for no gain.
- A test names Aaron, the convention and the four-fold consequence, because the "obvious"
  simplification is to delete the conversion.

### What stays exactly as it is

- **Ordinary lease → rental payments and work share only.** `financeTypeAllowsAllowance("lease")`
  already returns `"no"`, and a monthly lease direct debit is already `motor_and_fuel` bank
  spend, relieved as ordinary running cost. **No purchase-price question, no depreciation
  question, and no second capital claim for that vehicle.** Enforced per vehicle.
- **Finance type is asked, never inferred.** *"A payment to a finance company does not by
  itself prove an ordinary lease."* The five-way `VehicleFinanceType` exists because Aaron
  rejected a boolean.
- **HP first in the option order, never preselected.** Rich: *"with HP first for this audience
  but never preselected as a fact"*. The control opens on
  **"Choose, or leave for checking"**.
- **The subbie never calculates depreciation or picks an allowance.** We ask facts — CO2,
  new-and-unused, acquisition year — and compute. Rich: *"Keep this calculation in the
  application, not as a choice of tax rules presented to the worker."*
- **An older, already-relieved van creates no fresh deduction.** CO2, new-and-unused and
  finance type are asked **only** in the acquisition year; otherwise the allowance is withheld
  with `capital-allowance_not_first_year`.

## 10. Homeworking — the decision, and why its obvious implementation is circular

**Decision: homeworking is not a card on page 6.** It becomes reachable through
"Anything else?" — the subbie raises it, and only then are hours asked. Any prior answer is
honoured and rendered as an editable summary.

The route to that decision matters, because two earlier readings were wrong.

`lib/live-questions/questions.ts:375-381` asks the hours question **unconditionally**, with a
comment arguing the case:

> Gating it on a proposal would mean a subbie with a clean or empty statement never gets asked
> and silently loses a legitimate claim — an extra tap to answer "fewer than 25 hours" is
> cheap; an unasked question costs money and looks like nothing is wrong. **Do not "fix" this
> back into a gated question.**

⛔ **And "ask it only when a prior answer exists" is circular.** The only writer of a
`use_of_home_hours` answer is that question. If it is never asked, no answer ever exists, so it
can never be asked — the question would ship as permanently dead code for every customer,
while looking like a working conditional. This was proposed in chat and withdrawn for that
reason; do not reinstate it.

The chosen route is Rich's own sentence — *"additional claims are also available when the
worker chooses to raise them"* — which is reachable: "Anything else?" is a real trigger a new
subbie can pull.

⚠️ **The direction of harm is an under-claim**, and it is accepted knowingly. A subbie who does
paperwork at home and does not think to mention it loses £120–£312 a year
(`USE_OF_HOME_FLAT_RATE_BANDS`: £10/month for 25–50 hours, £18 for 51–100, £26 for 101+). The
flat-rate bands stay signed off and the category stays in `EXPENSE_CATEGORIES`; only the
prompt moves. If this proves to cost real claims, the fix is to put the question back on the
page — not to gate it.

⚠️ **`use_of_home_months` must follow the hours question wherever it goes.** It is asked only
once the hours answer yields a non-null rate; below the 25-hour floor there is no flat-rate
claim, so asking months is pure friction.

## 11. Persistence, and the answer-scope defect this closes

Answers continue to go to append-only `live_question_answers`. Computed claims continue **not**
to be persisted: `applyAnswers` recomputes in-process, and `return_authorisations` snapshots the
final figure at authorisation. Answers stay the single source of truth.

⚠️ **Do not add a claims table.** A persisted claim can drift from the answers that produced
it, and the snapshot at authorisation already gives the durable record Rich asks for ("store
its answer, calculation, source records and the tax-rule version used").

### The defect

Rich warns: *"For a new upload, retain earlier confirmations but ask about newly added or
changed transactions. A previous 'all business' answer must not silently cover new spending."*

Today it would. A second upload that adds lines to an existing merchant group leaves the
`question_id` unchanged, so `answered.has(id)` is true and the old "All for work"
**silently covers the new transactions**.

### The fix — one additive migration

```sql
alter table live_question_answers
  add column if not exists scope_digest text,
  add column if not exists scope_line_count integer,
  add column if not exists rule_version text;
```

- `scope_digest` — sha256 of the group's **sorted** transaction ids. When it no longer matches
  the current group, the question is **fresh**, and the prior answer is offered as a
  *suggestion* rather than applied. That is exactly Rich's *"A saved percentage can be
  suggested where applicable, with its scope clear."*
- `scope_line_count` — so support can say "we had 22 lines, now 24". The digest decides; the
  count explains.
- `rule_version` — Rich's `ruleVersion: '3.3'`. What lets a later rule change be reasoned about.

All three nullable and additive, which is required: the table is append-only via a trigger that
raises on UPDATE and DELETE, so a backfill is impossible by design.

⚠️ **NULL means scope-unknown, and therefore re-ask.** Existing rows predate the column. The
direction is friction, not a wrong claim. (quibo-live has run zero parses, so no real customer
has an answer row at all; quibo-test may have development rows.)

⚠️ **The digest must be computed over sorted ids.** An unsorted digest changes when the
categoriser reorders an unchanged group, re-asking every question on every upload — which
looks exactly like the feature working.

## 12. Copy

Every customer-facing string lives in `lib/expense-form/copy.ts`. Taken from the screenshot and
the demo, which are the authority; British English, per this repo's convention.

- Title: **"Check your main work costs"**
- Subtitle: **"These questions are based on the payments in your statements."**
- Card titles: **"Tools & materials"**, **"Van costs"** / **"Car costs"** / **"Vehicle costs"**,
  **"Phone"**, **"Boots & clothing"**, **"Accountant"**, **"Anything else?"** (with an
  "optional" marker)
- `amountMeaning`: **"Spending found; not an approved tax deduction."**
- Status lines: `none` → **"This group will be left out."**; `not_sure` → **"Saved for
  checking."**; a confirmed group → **"£X confirmed for work."**; otherwise → **"£X recorded
  for checking."**
- Percentage remainder, live: **"20% private"**
- Footer: primary **"Confirm answers"**, then **"Only confirmed work costs will be included."**

Option values are the reference code's (`not_sure`, not the demo's `unknown`); the labels are
the demo's:

| Field | Options (value → label) |
| --- | --- |
| tools `business_use` | `all` → "All for work" · `some` → "Some for work" · `none` → "None for work" · `not_sure` → "Not sure" |
| clothing `qualifying_clothing` | `all` → "All of them" · `some` → "Some of them" · `none` → "None of them" · `not_sure` → "Not sure yet" |
| accountancy `service` | `business_accounts` → "Business accounts / bookkeeping" · `personal_tax_return` → "Personal tax return" · `both` → "Both" · `not_sure` → "Not sure yet" |
| vehicle `vehicle_arrangement` | placeholder "Choose, or leave for checking" · `hp_or_finance` → "Buying it with finance / hire purchase" · `bought_outright` → "I bought it outright" · `ordinary_rental` → "Rent / lease — I return the van" · `other_or_not_sure` → "Another arrangement / not sure" |
| accommodation `overnight_work` | `yes` · `no` · `not_sure` |

⚠️ **"Confirm answers" confirms the form. It does not file a return**, and the copy must not
imply otherwise. ⚠️ Rich's demo is green; **our brand is amber `#F7B135` mapped to `primary`** —
use the semantic tokens, not his palette.

⚠️ The revealed clothing money field is **relabelled** "Cost of safety clothing or uniform
only", not the generic "How much was for work?". Rich does this by mutating `card.fields[1]`;
we do it by passing the label.

## 13. Refusals

Each a 400, never a best-effort save:

| Refusal | Why |
| --- | --- |
| An answer to a field not visible server-side | A group answered "None" must not carry a work amount |
| A money answer outside `[0, group total]`, or not whole pence | Rich's `minMinor`/`maxMinor`; a work part cannot exceed what was spent |
| A percentage outside 0–100, or non-finite | |
| A choice value not in that field's options | |
| An answer for a group absent from the current form | Stale or forged group key |
| An answer contradicting a `MethodLock` | Existing **409** `method_locked`, unchanged |
| Authorising a specimen case | Rich §12: specimen markers must prevent use as a real claim |

**Not** refusals: `not_sure` and blank save as pending, and pending items must not block saving.
Only *authorisation* requires resolution. Rich: *"Unselected optional expenses do not trigger
repeated reminders or prevent saving the main form."*

## 14. Testing

**Unit.** The presentation mapping and both matchers, including each one's fail-safe direction
and held-out negatives (`ACCOUNTS DEPT` must not match accountancy; a builders' merchant must
not match subsistence suppression). All four status derivations. `visibleCardFields` reveal and
the omit-versus-prefill asymmetry. The vehicle trigger as a genuine disjunction — a fuel-only
subbie gets the card. `privateUsePercentFromWorkUse`, with the four-fold under-claim named.

**The golden master.** A fixture at the `Proposal[]` level built from Rich's
`quibo-bank-form-input.json` and `customer-answers.json`, committed under
`test/fixtures/rich-specimen/`, asserting:

- `draftTotalPence === 1051920`
- the van is held with `possiblePence === 148800` **despite** its percentage being answered
- Arco, the accountant and the van are each `needs_answer`; the food group produces **no card**
- the food £300 estimate is never summed per-merchant
- drawings, the tax payment, the parking fine and the CIS receipts produce no cards

**Regression.** A changed transaction set re-asks (the §11 defect). A specimen case is refused
at authorisation. `isValidAnswer` accepts every new answer kind — the one edit the compiler does
not enforce.

**Suite hygiene.** Runs that a conclusion depends on go through `--reporter=json` and assert
`numFailedTestSuites === 0`. A terminal pass count hides a suite that never executed.

**E2E.** The page renders every card, reveal works, and "Confirm answers" saves with pending
items present.

## 15. Risks

1. **The parse prompt has never met a real document.** quibo-live has run zero parses. Rich's
   12 sample PDFs are now the best acceptance corpus we have, with published expected values
   (95 transactions, credits £33,600, debits £31,936, opening £5,400, closing £7,064, CIS gross
   £42,000 / deductions £8,400 / net £33,600). Running them through the real parser is a
   **pre-launch proof, not part of this branch** — it needs a model call and cannot be CI.
2. **The inversion in §9(b) is the highest-consequence detail in this design.** The brands are
   the mitigation; if a later refactor removes them, the defect returns silently.
3. **`matchSubsistenceSuppression` is a keyword rule against open-ended merchant names.** It
   will miss some. A miss shows a card that invites a claim; the subbie can answer "None".
4. **The homeworking under-claim** (§10) is accepted, not solved.
5. **Rich's 30-code taxonomy is not adopted**, so a group the analyst would call
   `marketing_subscriptions` or `premises` lands in `other` and gets the generic split. Correct
   but coarse. Rich's own instruction — *"do not make a new questionnaire for each category"* —
   supports this.

## 16. Follow-ups, named rather than discovered later

- The tokenised `/upload/[token]` page and the signed-in dashboard remain **bank-only** for
  card statements (inherited from PR #491, not changed here).
- `CategoriseReviewTable` stays admin-only. This design does not mount the customer review
  table; the final "what's included and what's left out" review Rich describes is the next page.
- `.claude/rules/expense-pipeline.md` says eighteen `Question` kinds; there are 22.
- Rich's 24 sample PDFs (~1.6MB) **are** committed, under `test/fixtures/rich-specimen/bank/`
  and `.../cis/`, as a parser test corpus (Gabriel, 8 Sep 2026). Exercising them against the
  real parser stays a **pre-launch step, not CI** — it needs a live model call. The expected
  extraction values and the two documented quirks (wrapped date years, the "Sept" spelling) are
  in that directory's README.

## 17. Corrections this spec makes to earlier statements in its own design conversation

- **"Gate homeworking on a prior answer"** was proposed and is circular (§10). Withdrawn.
- **"One matcher"** became two (§6). The second is a suppression rule whose absence would
  invite an over-claim on groceries.
- **The `Question` union was described as having 18 kinds** from a rule doc; it has 22.
- **`CategoriseReviewTable` was described as reusable for the customer view**; it is, but it is
  mounted admin-only and this design does not change that.
