# Wiring categorise, then recompute — design

**Date:** 2026-08-10
**Project:** Self-filing engine (Quibo)
**Status:** design, approved in outline; awaiting review before a plan is written

Closes the critical-path gap between "the customer has answered questions" and "there is a
corrected figure they can authorise". Covers the two Things tasks *"Build the recompute and auto
second-check step"* and the categorise wiring it depends on.

---

## 1. Why this order

Recompute is the next item on the project's dependency-ordered critical path: parse → categorise
→ live questions → **recompute + auto second-check** → backup pack → wire the journey. Parse,
categorise and live questions are all built. Recompute does not exist — there is no
`lib/recompute/`.

But recompute over an empty input is not recompute. `app/dashboard/questions/page.tsx` calls
`buildQuestions([], answers, lock)` with a literally empty `Proposal[]`, and its own comment says
why: nothing in the app imports `lib/expense-categorise/`, so no pipeline produces a proposal for
any lead. The only question a real customer is asked today is the unconditional
`use_of_home_hours` one.

So building recompute first would produce a step whose only input is a single hours answer, and —
more importantly — would make **Aaron's acceptance criteria untestable**. His 10 Aug 11:43 ruling
requires the customer to see the box 20 total, drill from it to the individual payments, and see
**how each payment was classified**. With no proposals there are no classifications to show, so
the drill-down could only ever be exercised against fixtures. We would be building the compliance
control that makes the authorisation real, and unable to demonstrate it works.

**Decision: wire the categorise transport first, then recompute on top of real proposals.**

## 2. What Aaron actually requires

His answer to "how much detail must a subbie confirm on their expenses?" (10 Aug 2026, 11:43):

> "Each payment should be classified to an expense. Eg Buildbase is materials. BP is fuel,
> vodaphone would be phone etc etc. we should then show the client the total expense figure with
> either all transactions that make up that figure or at the very least it needs to be drillable
> so they can see how each payment has been classified. They need to be able to see how each
> figure is made up and how each payment has been dealt with for them to reliably authorise them."

This is a **correctness requirement, not UX polish.** Box 20 is a declared figure on a signed
return, and a wrong one reconciles perfectly against everything else on the page. His phrase is
"to reliably authorise them" — the drill-down is what makes the authorisation real rather than
decorative. It also underpins the argument made to Plaid that Quibo is not acting as an agent, so
weakening it later carries a second cost.

Three obligations, and only the third needs new code:

1. **The box 20 total must be shown before the customer authorises it.** No such view exists.
2. **They must be able to drill from that total to the individual payments.** `GroupLines`
   ([components/dashboard/GroupLines.tsx](../../../components/dashboard/GroupLines.tsx)) already
   does this *inside a question*.
3. **Each payment must show how it was classified.** This is the one genuine code gap. `GroupLines`
   is `({ group }: { group: MerchantGroup })` — it renders date, narrative and amount, and carries
   no category. Inside a question the category is implicit in the question being asked; on a
   total-level view nothing supplies it.

## 3. Non-goals

- **No submission.** The paper-post route stays: Quibo prepares, the subbie checks, signs and
  posts. Nothing here files.
- **No bank feed.** Intake stays manual upload; `BANK_FEED_ENABLED` is untouched.
- **No new customer-facing figure until its sign-off gate is open.** See §7.
- **Not the backup pack, and not the end-to-end journey.** Both are separate tasks; §6.4 names the
  seams they attach to so this work does not have to be reopened for them.

---

## 4. Phase 1 — the categorise transport

Mirrors the statement-parse transport exactly, because that pattern already survived review and
its reasoning applies unchanged: this also sends a customer's financial data to a third-party
processor, irreversibly.

### 4.1 The gate

`config/expense-categorise.ts` → `EXPENSE_CATEGORISE_ENABLED`, read from env, unset ⇒ `false`,
mirroring `AI_PARSE_ENABLED` in [config/ai-parse.ts](../../../config/ai-parse.ts). While false the
route responds **404** — the endpoint effectively does not exist, so no bank data can be
transmitted however the route is reached.

This gates the **transport only**. `lib/expense-categorise/` stays pure, importable and
independently tested regardless of the flag. It is a separate flag from `AI_PARSE_ENABLED` on
purpose: parsing and categorising are two distinct disclosures with two distinct go-live
decisions, and one flag covering both would mean enabling parse silently enabled a second
transmission.

`EXPENSE_TAXONOMY_SIGNED_OFF` is **not** a substitute. That flag says the taxonomy is signed off;
it says nothing about whether we are permitted to transmit.

### 4.2 The model call

`lib/anthropic/categorise-groups.ts` → `sendGroupsForCategorise({ groups, apiKey })`, returning
`{ ok, text, usage }` like `sendStatementForParse`. Text-only — no document block, because the
model never sees the statement, only the rendered group list.

**It sends exactly what `renderGroupsForPrompt` produces and nothing more:** the merchant key, one
example narrative, and a count. **Never an amount.** Under the cash basis no outcome turns on the
amount, so there is nothing an amount would help it decide — and keeping it amount-blind is what
stops the size of a purchase influencing a classification.

**Do not tell the model what the downstream checks are.** This is the
`RECONCILIATION_LEAK_MARKERS` trap from `lib/statement-parse/`, and it applies with equal force
here: a model that knows the rule will satisfy the rule. The prompt states absolute prohibitions,
never a relationship between figures or a description of what would be rejected.

### 4.3 Persistence

New table `categorise_proposals` — **append-only**, RLS on with **no policies** (service-role
only), append-only trigger rejecting `UPDATE`/`DELETE`, matching `admin_audit_log` and
`parsed_statements`.

One row per attempt per merchant group: `batch_id`, `lead_id`, `tax_year`, `merchant_key`,
`outcome`, `category`, `confidence`, `reason`, `model`, `usage`, `created_at`.

Two traps this table inherits, both already paid for once in this repo:

- **The `Proposal` brand cannot survive jsonb.** Same as `Reconciled<T>`. Reads must re-brand
  through `asProposal`, in **one** place, and must never treat a stored `outcome` as authoritative
  without re-deriving it.
- **Append-only means "latest row per key" is wrong.** A retry that dies partway writes a later,
  worse row; a naive latest-wins read drops a merchant out of the set entirely — neither proposed
  nor unplaceable, silently vanishing from a tax year. This is exactly what
  `summariseParsedFiles` ([lib/bank-statements/parsed-status.ts](../../../lib/bank-statements/parsed-status.ts))
  exists to prevent for files. **Write the equivalent summariser for proposals and share it**
  between the route, the questions page and the admin UI — a second surface with its own copy
  would drift, and what it would drift about is whether to re-send a customer's data.

Migration version must not collide with another unapplied migration's 14-digit prefix
(`test/migrations.test.ts` fails a duplicate at CI time), and only one branch should touch
`quibo-test` at a time.

### 4.4 The route

`POST /api/admin/bank-statements/[batchId]/categorise`

Admin-triggered, matching parse — the customer does not run this. Order of operations:

1. `requireAdminApi()` — dashboard flag → 404, non-admin → 403.
2. `EXPENSE_CATEGORISE_ENABLED` → 404.
3. Strict body validation. Any `force` flag is a **strict boolean**, never coerced — the
   `FilingTradingPeriod` precedent, because a truthy string silently meaning "yes" turns a typo
   into a fresh disclosure.
4. `ANTHROPIC_API_KEY` missing → 503 `not_configured`.
5. **Require the batch to be COMPLETE and every file reconciled.** Read `parsed_statements` and
   summarise; a read *failure* is 503, distinct from "no rows yet". Grouping money-out is only
   meaningful over the whole tax year: categorising a partial set produces a box 20 total that is
   quietly missing months, and it reconciles against nothing that would reveal it. This is the
   batch-level analogue of the chain route's whole-set argument.
6. **Re-derive reconciliation rather than trusting the stored `outcome`,** for the reason in §4.3.
7. `groupMoneyOut` across the reconciled statements → `MerchantGroup[]`.
8. **Audit `categorise_proposed` BEFORE transmitting, and fail closed** — no audit row, no
   transmission, 503 `audit_unavailable`. Same reasoning as parse: the transmission *is* the
   disclosure and cannot be recalled, so a trail that occasionally over-reports an attempt is the
   right trade against a silent irreversible disclosure.
   **Metadata carries the group count and the model. Never a merchant key, never an amount.**
   `categoriseGroups`'s own error strings already refuse to interpolate a merchant key — it is
   transcribed customer narrative — and the audit row must hold that same line.
9. Transmit, validate with `categoriseGroups` (which applies `NEVER_ALLOWABLE` **before** the
   model's answer is honoured), persist.
10. **Refuse to re-send a batch that already has proposals** unless `force: true`, logged with
    `outcome: "denied"` — best-effort, not fail-closed, since a refusal discloses nothing.

**One request per batch, not per file** — the opposite of parse, and for the same underlying
reason. Parse splits per file because twelve sequential Opus calls cannot finish inside
Cloudflare's ~100s origin timeout. Categorise is **one** call over the merged group list for the
whole year, so it both fits comfortably and is the only granularity at which grouping is correct.

## 5. Phase 2 — proposals reach the questions flow

`app/dashboard/questions/page.tsx` stops passing `[]` and loads the lead's proposals for its tax
year through the shared summariser.

**Hard prerequisite: `leads.tax_year` must be non-null.** `POST /api/dashboard/answers` already
returns 400 `lead_missing_tax_year` rather than defaulting, deliberately — the original code
stamped the current year onto both the answer and `expense_method_locks.first_tax_year`, and since
a subbie can claim four years back and the UI never displays the year, a misattribution is
invisible. So any lead without a tax year is **blocked from answering anything today**, which
bites hardest on exactly the First-20 cohort (calculator leads have one; cohort and Meta imports
may not). That is its own Things task and it must land before or with this phase. **Do not "fix"
it by defaulting in the route** — that is the bug the refusal exists to prevent.

Nothing else in the questions flow changes. Every question kind other than `use_of_home_hours` is
already real, tested code waiting for proposals to arrive.

## 6. Phase 3 — recompute and the authorisation view

### 6.1 `lib/recompute/` — pure

Same contract as its siblings: no network, no secrets, no `server-only`, no `Date.now()`,
deterministic. It accepts **`ConfirmedClaim[]`**, so an unconfirmed proposal cannot reach a return
— a compile error, not a convention.

```
expenses = Σ claimablePence over ConfirmedClaim
         + mileage claim        (only when signed off for the tax year)
         + use-of-home flat rate from the declared hours
box 20   = expenses
box 21   = box 9 − box 20      ← via computeSa103sBoxes, never re-derived here
taxDue   = incomeTax(profit − personalAllowance) + class4NIC(profit)
overpaid = cisDeducted − taxDue
```

Rules that are not negotiable:

- **Reuse `computeSa103sBoxes`** from [config/hmrc-boxes.ts](../../../config/hmrc-boxes.ts) for the
  box arithmetic. It is the single source of truth and it now carries the asserted cash-basis
  invariant; a second copy of `box 21 = box 9 − box 20` would drift from the one the PDF filler
  uses.
- **Refuse a tax year we hold no signed figures for.** `config/tax-rates.ts` holds **2025/26
  only**, and a subbie can claim four years back. Producing a figure for 2022/23 from 2025/26
  bands is a wrong number that renders perfectly — the same shape as the wrong-year return the
  paper-post route now 400s on. Recompute refuses; it does not approximate.
- **Withhold rather than guess.** Mileage is gated per tax year
  (`MILEAGE_RATES_SIGNED_OFF_TAX_YEARS` in `config/live-questions.ts`), so for an unsigned year the
  mileage component is withheld and the total says so, rather than silently omitting it.
- **The trade-average expense % must never feed a return** (Aaron's overriding rule). Recompute
  works from confirmed claims only; there is no default-to-average path.

Use-of-home needs **no new gate**: Aaron confirmed the band figures on 7 Aug 2026 ("1. Agreed", in
reply to the 6 Aug email whose item 1 listed £10/£18/£26 and the 25-hour floor). An earlier
concern that recompute would let an unconfirmed figure through the one ungated path is therefore
void.

### 6.2 The authorisation view

The screen that satisfies §2. It shows the box 20 total, and from it the customer can reach every
payment behind that total with **its classification on the line**.

`GroupLines` gains a **required** `category` prop. Required, not optional: an optional one would
let a caller render a category-less line on the very view whose purpose is showing the
classification, and nothing would fail. Inside a question the value is the question's own
category; on the total view it is the claim's `category` — which may differ from the proposed one,
since a customer can override it, so it must come from `ConfirmedClaim.category` and never from
`proposal.outcome.category`. This mirrors `effectiveCategory`'s existing rule that one field, not
two, decides what a claim is filed under.

The view must also show what was **excluded** and why. `AppliedAnswers` already carries
`excluded` with a customer-readable reason for exactly this. A total that silently omits declined
and refused spend invites "why is my figure lower than my receipts", and the reasons are already
written to be readable.

### 6.3 The auto second-check

The brand guard with no accountant in the loop: flag anything aggressive back into the questions.

**"Aggressive" must be a set of named, rule-based checks — not a model's opinion.** Whether a
claim is over-claimed is a regulated judgement, and a model deciding it would be exactly the
"invent an authoritative figure" failure the sign-off gates exist to prevent. Proposal: the checks
are deterministic and live in config behind their own sign-off flag (expense ratio against the
trade average, any single category taking an implausible share of turnover, a single claim over a
threshold), and the model's only job is to **write the explanation** for a check that already
fired. Thresholds are Aaron's to set — see §7.

**The second pass must not be told what the checks are.** Same leak rule as §4.2, and here the
consequence is sharper: a model that knows the tolerance writes an explanation shaped to pass it.

Anything flagged routes **back into the live-questions flow** rather than adjusting a figure
itself. Only the questions step can produce `Confirmed`, and that is what stops an automated
adjustment landing on a return unconfirmed.

### 6.4 Seams for the work that follows

- **Backup pack** — `ConfirmedClaim` already carries `proposal` (the branded proof of
  confirmation), `category`, `claimablePence` and `evidence`, and `CandidateLine` keeps individual
  transactions rather than a sum precisely so the pack can show them. Recompute's output should
  carry the same shape through rather than reducing to totals.
- **The end-to-end journey** — recompute's result is the input to the estimate screen and then the
  declaration gate. Note the existing invariant: `clampStep` in `lib/calculator/resume.ts` must
  **never** restore to `prepare_return`, because `PrepareReturnForm` hard-codes all four
  declaration confirmations to `true` on the strength of only ever being reached through
  `DeclarationGate`'s `onConfirmed`.

---

## 7. Open questions — Aaron's, not ours

1. **Sale proceeds of previously-expensed kit.** Confirmed as in scope (7 Aug: "if a subbie sells
   a piece of kit they previously expensed, the sale proceeds count as trading income"). **Which
   box is not settled** — box 9 (turnover) or box 15/16 (other business income). His wording points
   at box 9, but the form separates them and the wrong one is a wrong return that still reconciles.
   Do not guess; the conservative direction is not obvious, since both feed the same profit figure
   while misstating its composition. This also means recompute needs an **income** adjustment path,
   not only an expense one — a disposal is money *in*, so `groupMoneyOut` never sees it and it can
   only be **asked**, never detected.
2. **The second-check thresholds** (§6.3). What ratio or amount he wants treated as worth
   re-asking. Until he answers, the checks stay behind a closed flag.
3. **The SA100/SA103S rounding rule** — still genuinely open since 23 Jul, and it affects the
   figures recompute produces (up to £1 either way). Tracked separately.

## 8. Traps carried into implementation

Each of these has already cost this repo once, and each is invisible when it breaks:

- A stored brand (`Reconciled`, `Proposal`, `Confirmed`) cannot survive jsonb — re-derive, in one
  place.
- An append-only table's "latest row per key" silently drops records; use a shared summariser.
- Never tell a producing model the verifying rule.
- Audit metadata carries no figures and no merchant narrative.
- `box 28 = box 21` holds only while the cash-basis boxes stay empty — now asserted, and box 25 is
  the one box whose future population breaks it *and* the shortcut in the same change.
- A regulated figure with no gate is more dangerous than one with a closed gate, because nothing
  withholds it.
- Before making any step deep-linkable, check what each screen assumes about how it was reached.

## 9. Success criteria

1. `EXPENSE_CATEGORISE_ENABLED` unset ⇒ the categorise route 404s, proven by test.
2. No audit row ⇒ no transmission, proven by test.
3. A batch with any unreconciled or missing file is refused, proven by test.
4. A retry cannot re-send an already-categorised batch without `force`, proven by test.
5. Proposals reach `buildQuestions`, and a lead with no tax year is refused rather than defaulted.
6. `lib/recompute/` is pure and deterministic, accepts only `ConfirmedClaim`, reuses
   `computeSa103sBoxes`, and **refuses** an unsupported tax year — each proven by test.
7. The authorisation view shows the box 20 total, drills to every payment behind it, and shows the
   classification on each line, with `category` a **required** prop on `GroupLines`.
8. Excluded spend is shown with its reason.
9. Every new guard is mutation-checked — disable it and a test must fail.
