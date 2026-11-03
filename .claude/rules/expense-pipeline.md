---
paths:
  - "lib/expense-categorize/**"
  - "lib/live-questions/**"
  - "lib/expense-form/**"
  - "config/expense-categorize.ts"
  - "config/expense-categories.ts"
  - "app/api/dashboard/answers/**"
  # The categorise route lives beside the parse route; document-intake.md also claims this prefix.
  - "app/api/admin/bank-statements/**"
---

# The expense pipeline — categorise the spend, then ask the customer

> Split out of document-intake.md on 7 Sep 2026, which had grown to 77,512 chars — past the size at
> which a single loaded memory file warns. The pipeline is now three files by stage:
> [document-intake.md](document-intake.md) (upload doors, storage, declarations, statement parsing),
> [expense-pipeline.md](expense-pipeline.md) (categorise + ask), and
> [recompute.md](recompute.md) (recompute, capital allowances, second-check).
> The invariants that join them stay in [CLAUDE.md](../../CLAUDE.md): bank inputs need full reconciliation or independently source-verified running balances
> (`UsableBankStatement`); cards still require `Reconciled<T>`, and categorisation emits `Proposal`, never `Confirmed`.

- **Treating an unticked travel merchant as a mileage double claim, or grouping excluded costs by reason labels** — zero selected payments do not mean a cost was claimed elsewhere. Keep that reason distinct, retain the payment controls, and use the same visible cost categories in both counted and excluded sections. Food guidance is “Tick only food expenses that happened while you stayed overnight.” above each food merchant's payment table, below the divider, with no separate overnight-food alert. Incident: [corrections log](../../docs/corrections-log.md).

## Bank evidence without printed endpoints

Bank candidate constructors accept `UsableBankStatement`: either full
`Reconciled<ParsedBankStatement>` or the distinct source-verified running-balance
brand. The default-closed automatic verifier checks actual PDF bytes and exact rows;
no manual source approval is required. Card/CIS brands are unchanged. Current source
IDs bind proposals and return authorization, so stale evidence is excluded.
[Runbook](../../docs/automatic-bank-source-validation.md).

## Expense categorisation — wired behind EXPENSE_CATEGORIZE_ENABLED

[lib/expense-categorize/](../../lib/expense-categorize/) proposes an HMRC trade-expense category for each merchant a subcontractor paid, from the spend lines of a reconciled bank **or credit-card** statement (credit card since 2026-09-08 — see below). The library itself keeps the same posture as statement parsing: **pure**, no network, no secrets. Unlike when this heading said UNWIRED, it is no longer unimported — the transport lives in [lib/anthropic/categorize-groups.ts](../../lib/anthropic/categorize-groups.ts), reached through the admin route `POST /api/admin/bank-statements/[batchId]/categorize`, gated by `EXPENSE_CATEGORIZE_ENABLED` ([config/expense-categorize.ts](../../config/expense-categorize.ts)), which is unset (off) by default and deliberately separate from `AI_PARSE_ENABLED` — enabling parse must never silently enable this second, distinct disclosure. Proposals land in the append-only `categorize_proposals` table via [lib/bank-statements/proposal-store.ts](../../lib/bank-statements/proposal-store.ts). Two things hold unchanged from when this library sent nothing anywhere: `Reconciled<T>` still makes an unreconciled statement a compile error before it can reach `groupCandidates`, and `Proposal` is still never a claim — only the live-questions step (below) can mint a `Confirmed`.

**Where the two families converge.** `candidateLinesFromBank` / `candidateLinesFromCard`
([candidate-lines.ts](../../lib/expense-categorize/candidate-lines.ts)) each take a
`Reconciled<T>` for their own family and normalise it into the shared `CandidateLine`
shape — deliberately **after** both families have cleared their own gate, since before
reconciliation the two arithmetic identities are inverted and cannot be mixed (see the
fifth trap in [CLAUDE.md](../../CLAUDE.md)'s reconciling-return list). Each constructor
states its own rule about which column is a cost — the bank one skips money IN, the card
one skips `paymentOrCreditPence` (a card bill payment can never become an expense, by
construction, no flag to forget) — because after this point `groupCandidates`
(`merchant.ts`, renamed from `groupMoneyOut` when the card family arrived) no longer
knows what a "money out" column is at all. ⚠️ **Card spend is dated at the PURCHASE, not
the payment** (Aaron, 2026-09-04) — `candidateLinesFromCard` uses `transaction.date`,
the printed purchase date, which deliberately departs from the cash basis's usual "when
paid": a purchase settled the following month still belongs to the tax year it was made
in. Moving that date to match a card bill's payment date silently shifts expenses out of
the claim year and shrinks the refund.

### The route's wiring — five things worth knowing before running it

- **Two gates, only one of them currently closed.** `EXPENSE_CATEGORIZE_ENABLED` gates the transport and `EXPENSE_TAXONOMY_SIGNED_OFF` gates the taxonomy it proposes against; either false 404s the route, and neither substitutes for the other — one says "we are permitted to transmit", the other says "the categories we'd transmit against are sound". `EXPENSE_TAXONOMY_SIGNED_OFF` has been `true` since 5 Aug 2026, so in practice `EXPENSE_CATEGORIZE_ENABLED` — unset (off) by default — is the gate actually holding this route closed.
- **Audit BEFORE transmission, fail-closed.** Same posture as the parse route: the transmission is the disclosure and cannot be recalled, so `logAdminAction` is called and checked *before* `sendGroupsForCategorize` runs — a failed audit write returns `503 audit_unavailable` and nothing is sent. The narrower "already categorised, no `force`" refusal at step 9 is the opposite deliberately: that audit write is best-effort, because a refusal discloses nothing and withholding it would protect nothing.
- **The whole batch or nothing, and "whole" means CHAINED as well as complete.** Every file the batch holds must be `reconciled` (re-derived via `summarizeParsedFiles`, never trusted off a stored `outcome`) or the route 409s `batch_incomplete`. That alone is NOT "not a partial year" — an earlier version of this bullet claimed it was, and a batch with a hole is exactly a partial year that passed it. So the verdict comes from `assessBatchForGrouping` ([lib/bank-statements/parsed-status.ts](../../lib/bank-statements/parsed-status.ts)), which additionally runs `reconcileBankBatch` on the bank members and `reconcileCardBatch` on the card members **separately** — the two chains never join each other, since a bank statement's closing balance has no relationship to a card's new balance: April–June plus August–March passes every individual file's gate while understating a year (**under-claim**), and the same statement under two filenames reconciles twice while `groupCandidates` has no dedup (**over-claim**). Both are `409 batch_unchained`. A **lone** statement whose period dates could not be read is refused too — nothing then proves it covers the year — but under its own code, `409 batch_period_unreadable`, because with one statement there is no pair that could fail to join and "these statements don't join up" sent operators hunting a month that was never missing. The verdict carries that distinction as `{ kind: "unchained", reason }`; `period_unreadable` is deliberately limited to a batch of ONE, since with two or more an unreadable period also means an adjacent pair went unchecked, which is the missing-month case again. That one function is shared by all three surfaces that ask the question — this route, `loadCaseProposals` for the customer read, and `categorizeDisabledReason` for the button — rather than re-implemented, for the same reason `summarizeParsedFiles` is shared: what a second copy would drift about is whether a customer's spend figures are complete.
- ⛔ **A SUPERSEDED BATCH IS NO LONGER REFUSED, and `409 batch_superseded` / `503 batches_read_failed` NO LONGER EXIST** (16 Sep 2026). The refusal used to compare the batch id against `listBatchIdsForLead(leadId)[0]`, on the grounds that `loadCaseProposals` read the newest batch only, so categorising an older one disclosed every merchant narrative for proposals no screen would ever read. That premise is gone: `loadCaseProposals` now merges every batch. **And the guard had become the bug** — every batch insert kicks off its own pipeline and categorisation lands long after parsing, so on a multi-account submit the first account always reached this step with the second already newest, and was refused every time. Its spend became groups with no proposals behind them, which the customer could see and could never be asked about. The batch's position in the lead's own list now decides nothing; `categorizeDisabledReason` dropped its matching `isNewest` gate, though `isNewest` itself survives as a fact worth showing an operator. Everything else that refuses a categorise is untouched.
- **A lead with no tax year is REFUSED, not defaulted.** A subbie can claim four years back with no year ever shown on screen, so guessing one would be an invisible misattribution on every proposal row the batch produces. The route returns `409 lead_missing_tax_year` rather than stalling. **The gap that used to make this reachable is closed at the source**: `leads.tax_year` is NOT NULL and mandatory at capture since [20260812120000](../../supabase/migrations/20260812120000_leads_tax_year_not_null.sql), and the historical cohort/Meta-import rows (the plausible First-20 case this warned about) were backfilled. Keep the refusal anyway and don't read it as dead code — the year arrives here via `fetchById`'s untyped `Record<string, unknown>` with nothing in between re-checking it, and a batch whose `leadId` is null still has no year to read, taking the same 409.

| Module | Responsibility |
| --- | --- |
| [types.ts](../../lib/expense-categorize/types.ts) | Domain types; the `Proposal`/`Confirmed` brands |
| [candidate-lines.ts](../../lib/expense-categorize/candidate-lines.ts) | `candidateLinesFromBank` / `candidateLinesFromCard` — per-family normalisation into the shared `CandidateLine` shape, run after each family's own gate |
| [merchant.ts](../../lib/expense-categorize/merchant.ts) | `normalizeNarrative` + `groupCandidates` (renamed from `groupMoneyOut`) — deterministic, model-free grouping, family-blind |
| [protocol.ts](../../lib/expense-categorize/protocol.ts) | Prompt contract (the cacheable-prefix/variable-batch split), leak markers, response JSON schema |
| [categorize.ts](../../lib/expense-categorize/categorize.ts) | Response validation, deny-list enforcement, proposal assembly |
| [card-bill-payment.ts](../../lib/expense-categorize/card-bill-payment.ts) | `matchCardBillPayment` — recognises a bank line settling a credit-card bill; emits `never_allowable` |

**Three stages.** `candidateLinesFromBank`/`candidateLinesFromCard` each take a `Reconciled<T>` for their own family — so an unreconciled statement cannot reach this library, a compile error rather than a convention — before `groupCandidates` deterministically buckets every spend line by normalised merchant key, largest spend first; no model involved, and no longer aware of which column was a cost, since that decision was made per-family upstream (see "Where the two families converge" above). `buildCategorizePrompt`/`renderGroupsForPrompt` then ask a model which of the nine `config/expense-categories.ts` kinds each merchant represents, sending only the merchant key, one example narrative and a transaction count — never an amount, and never Aaron's allowability wording (that lives in each category's `rule` field, explicitly kept out of the prompt; the model sees only `hint`). `categorizeGroups(groups, rawResponse)` then validates the raw model response and applies `matchNeverAllowable` / `matchCardBillPayment` **before** honouring the model's answer. ⚠️ **This does NOT save a model call** — `categorizeGroups` runs at the categorise step of `lib/bank-statements/pipeline.ts`, strictly after every group in the batch has already been sent to the model (`sendGroupsForCategorize` is what transmits, and it runs first); the deny lists are applied to the response that comes back, so what they buy is that no confidence level can **override** the deny list, never that a denied merchant's spend is withheld from the model in the first place.

**A fourth outcome: `personal`.** The classifier can say a merchant is private or
household spending, which is neither a category nor an admission that it could not
tell. It exists because the first real run (14 Aug 2026) returned `NETFLIX.COM DD`
and `PUREGYM LEEDS CITY` as `other` — an allowable category — with reasons arguing
the opposite: the model knew what they were and had nowhere to put them, since
`unknown` means "I cannot tell what this sells" and every other option is a kind of
business cost. `personal` is deliberately **not** an `ExpenseCategoryId`, so
`expenseCategoryById` cannot resolve it and it cannot be filed into box 20. It is a
proposal to EXCLUDE that the customer confirms (the `personal_spend` question,
which defaults to leaving the spend out), never a ruling — contrast
`never_allowable`, which is Aaron's signed-off deny list, is stated rather than
asked, and still runs first. A `low`-confidence personal call degrades to
`unplaceable` so the model's weakest judgements are asked about properly.

**`Proposal`, never a claim.** Mirrors `Reconciled<T>`: `asProposal` is the only function that can produce a `Proposal`, and `Confirmed` — a proposal the customer has approved — is declared in `types.ts` but **unconstructible in this library**; nothing here returns one. Only the live-questions step (below) owns that constructor. That is what makes "no AI-suggested category reaches a return unconfirmed" a compile-time guarantee rather than a rule someone has to remember.

> ⛔ **`NEVER_ALLOWABLE` is filled but deliberately NARROW — know what it does not catch.** Aaron confirmed the list on 5 Aug 2026 ("Never allowable list is correct") and [config/expense-categories.ts](../../config/expense-categories.ts) now carries it, with `EXPENSE_TAXONOMY_SIGNED_OFF` **`true`**. It covers fines and penalties, the trader's own drawings or wages, and their personal tax and NI. Entries are matched with `text.includes`, so they are specific multi-word strings chosen for **precision over coverage** — a bare `"fine"` would deny "Fine Foods", a bare `"drawings"` would deny the draughtsman supplier a subbie genuinely pays, and `"congestion charge"` would deny the base charge, which *is* allowable travel. A false positive here under-claims: the safe direction, but still a wrong return.
>
> ⛔ **A credit-card bill payment is `never_allowable` too — a DEDICATED matcher
> (`matchCardBillPayment`, [card-bill-payment.ts](../../lib/expense-categorize/card-bill-payment.ts)), not more `NEVER_ALLOWABLE` entries.** Aaron, 2026-09-04: "The repayment of the
> credit card is just settling the credit card liability... shouldn't be an allowable
> expense." Card issuer names are open-ended, unlike the fixed, signed-off deny list, so
> a bare issuer name there would create false hits the same way a bare `"fine"` would
> (`categorizeGroups` checks `matchNeverAllowable(group) ?? matchCardBillPayment(group)` —
> both emit the same `never_allowable` outcome, so nothing downstream tells them apart).
> **This exclusion must NEVER ship without card-statement intake.** Excluding the bank-side
> bill payment while not reading the card statement it settles loses every card-bought
> material and fuel purchase — turning a possible over-claim into a CERTAIN under-claim.
> Aaron's position is that either both land or neither does.
> **Three of Aaron's seven items are not reachable this way, and the gap is named rather than papered over.** *Client entertaining* has **no machine-checkable backstop at all** — a restaurant line is entertaining or subsistence depending on who was at the table, and Aaron confirmed on 7 Aug 2026 that it stays a confirmation question ("2. Agreed with it being a confirmation") rather than something the classifier decides. *Ordinary non-protective clothing* and *non-business food* are judgements about what the spend was for, so they rely on the customer-confirmation step instead. *Capital items* are absent for a different reason, and it is no longer that they route elsewhere: Aaron chose the **cash basis for everyone** on 7 Aug 2026, so a tool or item of plant **is** an ordinary allowable expense in the year it is paid — classified as `tools_and_equipment` and confirmed like any other cost. There is nothing to deny and nothing to set aside, which is why the `capital_item` outcome (and its question kind, its answer shape and its screen) was **deleted** rather than left declared-and-unconstructible. The classifier stays amount-blind, and under the cash basis no outcome turns on the amount, so it needs none. The single survivor of capital treatment is a car claimed on actual costs, whose allowances go in SA103S box **24.1 or 25** — built in [config/capital-allowances.ts](../../config/capital-allowances.ts) and [lib/recompute/capital-allowance.ts](../../lib/recompute/capital-allowance.ts). Which of the two is decided by one predicate, `allowanceTreatment`: box 24.1 takes the 100% first-year allowance on a **new, unused zero-emission** car, box 25 the writing-down allowances — including a second-hand electric car, which drops to the main pool at 18% (Aaron, 18 Aug 2026). `computeSa103sBoxes` implements the form's real `box 28 = box 21 − box 24.1 − box 25` sum rather than the old `box 28 = box 21` shortcut, and every other term in the box-28 formula stays structurally empty — see the box-28 trap in [filing.md](filing.md).
>
> **Use-of-home: the method AND the figures are both signed off.** Aaron confirmed the *method* on 5 Aug 2026 (HMRC's hours-banded simplified rate, not the "£6p/w" employee allowance he first quoted, which is the employee working-from-home allowance rather than the sole-trader simplified rate), and the *figures* on 7 Aug 2026 ("1. Agreed") — see the provenance comment on `USE_OF_HOME_FLAT_RATE_BANDS` in [config/expense-categories.ts](../../config/expense-categories.ts), which is the authority here. The bands carry £10/£18/£26 with the gov.uk URL and retrieval date, and a 25-hour monthly minimum below which `useOfHomeMonthlyRate` returns `null` — the bands are not a continuous function, and reading them as one would over-claim for a mostly-on-site subbie.

**Bank statements only.** CIS statements are out of scope for this library — it consumes `ParsedBankStatement`, not `ParsedCisStatement`. This used to be followed by a **possible double-count** warning and an instruction not to build overlap detection until Aaron settled the framing. **He settled it on 2026-08-13, and there is nothing to de-duplicate**, so that instruction is retired rather than left standing as an open question:

> "We shouldn't pull the expense of the materials from the CIS statements. In practice some subbies say there is materials on the cis so tax isn't stopped at source, it doesn't always mean there was materials. Also the client should have proof of any expense claim, the cis voucher isn't proof the builders merchant invoices/payments are. So we shouldn't take this figure as being a cost."

**The point is evidential, not arithmetic.** A materials line on a CIS voucher is not evidence a cost was incurred — a contractor may show materials purely to keep tax off that slice of the payment — so the figure is not a cost *input at all*, whether or not merchant spend also exists. There is therefore no overlap to detect: the subbie's own merchant spend is an ordinary expense, and the CIS materials element is **turnover** (Aaron, same ruling, question 5), which is the framing this rule previously guessed at and correctly declined to build on.

Shipped in PR #283: `separatelyDeductibleMaterials` is gone from `lib/engine/calculator.ts` and `materialsAlreadyClaimed` from `RefundInput`. The figure survives for its two legitimate uses — `labourBase = total − materials` sets the default CIS deduction and the labour-only trade-average expense rate — and `total` stays inclusive of it. Note the direction: removing the deduction **raises** profit and so **lowers** the estimated refund for anyone entering a materials figure, which is the conservative direction and not a regression.

**Still not built, and now a genuinely separate question:** Aaron's second addition — a warning when the materials cost a subbie declares disagrees with the figure on their CIS statements. His wording ("a warning as in part 1 if the materials cost is less than what was stated in part 1") is ambiguous and should be confirmed before it is built; anything part-1-shaped also inherits the second-check gate, which is still closed for want of thresholds. Each `Proposal` retains its group's underlying transaction lines, so a comparison has what it needs when the reading is settled.

## Live questions — the customer-facing screen and its answer route, BUILT

[lib/live-questions/](../../lib/live-questions/) turns a categoriser `Proposal[]` plus whatever the customer has answered so far into three buckets — confirmed claims, excluded groups, and the still-outstanding questions — via a pure, fully-tested pipeline with no rendering and no I/O of its own:

| Module | Responsibility |
| --- | --- |
| [types.ts](../../lib/live-questions/types.ts) | `QuestionKind` (25 members), `Question` (22 kinds — deliberately three short, see below) and `Answer` (25 kinds), `questionId`, and `asConfirmed` — the ONLY producer of `Confirmed` in the whole codebase |
| [questions.ts](../../lib/live-questions/questions.ts) | `buildQuestions` — the outstanding set, a pure function of `(proposals, answers, locks, knownVehicles)` |
| [apply.ts](../../lib/live-questions/apply.ts) | `applyAnswers` — confirmed / excluded / outstanding, the three-bucket split that keeps "declined" distinct from "not asked yet" |
| [cash.ts](../../lib/live-questions/cash.ts) | `isCashWithdrawal` — an amount-blind categoriser can't tell an ATM line from a merchant, so this gets its own question kind |
| [method-lock.ts](../../lib/live-questions/method-lock.ts) | The mileage-vs-actuals choice, keyed on the **VEHICLE** per HMRC's published rule, and never switchable for that vehicle once made |
| [adopt.ts](../../lib/live-questions/adopt.ts) | `findAdoptableCases` — binds a signed-in customer's verified email to their `leads` rows; see its module doc for the enumeration risk every caller must guard against |
| [store.ts](../../lib/live-questions/store.ts) | Append-only persistence for answers and the per-vehicle method locks, plus the (non-append-only, non-deletable) `vehicles` roster |
| [case-proposals.ts](../../lib/live-questions/case-proposals.ts) | `loadCaseProposals` — joins EVERY bank-statement batch a lead has sent (not just the newest, since 16 Sep 2026) to its categorise proposals for the questions page, deduped at line level; `unavailable` on any read failure, never folded into `none` |

**Three separate counts, deliberately not reconciled to one number.** `QuestionKind`
(the string union) carries 25 members. `Question` (the object-type union the runner
renders) covers only 22 of them: `group_work_amount`, `additional_expenses` and
`deny_list_correction` are `QuestionKind` members with **no** `Question` counterpart, on
purpose — `buildQuestions` never returns any of the three, because the one-page
expense-form card ([lib/expense-form/](../../lib/expense-form/), below) asks them
directly rather than through the question runner's per-kind screens. `Answer` (what the
route persists) covers all 25, because every card-asked kind still needs a stored answer
shape. Do not "fix" the 22 vs 25 gap by adding a `Question` member for any of them — that
would give the runner a screen for a question it must never ask.

⚠️ **Those three figures count KINDS, not members, and a raw `grep` gets both wrong.**
`Question` spans 22 kinds across **20** members and `Answer` spans 25 across **24**,
because a single member may carry two kind strings (`kind: "confirm_batch" |
"confirm_group"`, and in `Question` also `kind: "place_unknown" | "cash_withdrawal"`) —
so a member count under-reports. In the other direction, `types.ts`'s doc comments quote
kind names in prose, so counting quoted strings over the raw file over-reports. Strip
comments first, and say which of the two a sentence is claiming.

**The screen and the route.** [components/dashboard/QuestionRunner.tsx](../../components/dashboard/QuestionRunner.tsx) renders the outstanding set one question at a time (every `confirm_batch` question collapsed into a single checklist "sweep" screen; everything else, including the lower-confidence `confirm_group`, gets its own full screen). It also exports `LiveQuestionsFlow`, the thin client bridge that POSTs each answer to `POST /api/dashboard/answers` ([app/api/dashboard/answers/route.ts](../../app/api/dashboard/answers/route.ts)) and lets `QuestionRunner` itself own all progression. [app/dashboard/questions/page.tsx](../../app/dashboard/questions/page.tsx) is the server page that resolves the session, re-derives the case via `findAdoptableCases`, computes the outstanding set, and renders `LiveQuestionsFlow`.

**⚠️ THERE IS A SECOND SERVER PAGE, AND IT HAS NO SESSION:
[app/upload/[token]/questions/page.tsx](../../app/upload/%5Btoken%5D/questions/page.tsx)** (10 Sep
2026). Gabriel: *"I want everything doable with the token."* It resolves the lead from the upload
token via `findLeadForUnexpiredToken` and renders the identical surface — same `ExpenseFormPage`,
same runner remainder, same questions — because both pages derive it from ONE shared call,
`deriveReviewSurface` ([lib/expense-form/review-surface.ts](../../lib/expense-form/review-surface.ts)).
A second hand-kept copy of that pipeline would drift about what a subbie is asked, and the drift
would be invisible: both screens would render and only one would ask the full set.

**Four things differ, and only four:**

- ⛔ **The flag.** `EXPENSE_TAXONOMY_SIGNED_OFF` **alone** — never `CUSTOMER_DASHBOARD_ENABLED`,
  which is the dashboard's go-live gate. `POST /api/dashboard/answers` gates its two branches the
  same way: the dashboard flag applies to the session branch only.
- ⛔ **The owner of the per-person artefacts.** A token proves the CASE, never the PERSON, so
  vehicles begin lead-owned ([lib/live-questions/owner.ts](../../lib/live-questions/owner.ts))
  and their registry ownership moves to the profile the first time a verified session adopts
  the case ([lib/live-questions/promote.ts](../../lib/live-questions/promote.ts)). Method choices
  remain immutable in `question_submissions`; the original lead id still identifies the case.
  Promotion must run BEFORE the roster is read, or the first signed-in answer misses the
  vehicle on screen. The original token retains access to that lead's vehicles after adoption.
- **The attribution.** `question_submissions.profile_id` is NULL for a token-given answer and is
  **never backfilled** — the table is append-only, and stamping a profile on it later would be
  manufacturing attribution after the fact.
- ⛔ **No statement opener.** `StatementOpenerProvider` gets `batchId={null}`, so the "open the
  statement behind this figure" affordance is absent: that route is session-gated, and handing a
  whole bank statement to anyone holding a forwarded link is a materially bigger disclosure than
  the merchant names the cards already show.

⛔ **THE REJECTED SHORTCUT, KEPT BECAUSE IT IS WHAT A FUTURE READER WILL REACH FOR:** resolving a
profile from the lead's email. `leads.email` is typed at capture and never verified, and
`createCustomerAccount` reports success for an account that ALREADY EXISTS — so one mistyped
address would write that subbie's vehicle roster and a **permanent** method lock onto a stranger's
profile, visible to them at their next legitimate sign-in. Lead-scoping reaches the identical
user-visible outcome and cannot do this.

⚠️ **The bounded cost, recorded rather than solved:** a customer who answers and pays by token and
**never signs in** leaves their method lock lead-scoped, so returning next tax year under a new
lead finds no lock and could choose a different method — the inconsistency the lock exists to
prevent. It cannot bite before the next tax year; the fix when it matters is to key the lookup on
the UTR collected at prepare-return. **Do not build that now.**

**This page is also the ending `ParseProgressList` never had.** Once `categorised === "done"` the
progress list offers "Check what we found", linking here — ⛔ **only on the `{token}` credential,
never `{leadId}`** (a bare lead id is not an ownership proof and must never reach a URL), and as a
**plain `<a>`**, because `fbevents.js` has no uninstall API and a soft navigation would carry a
resident pixel onto a page whose URL IS the credential.

**The method lock is keyed on the VEHICLE, not the person** (`method_lock.vehicleId` in `question_submissions`). Aaron ruled on 2026-08-10 that HMRC's published rule governs rather than the broader one previously recorded from him: *"hmrc one is correct, mine was more broad. If it's easy to build the split per hmrc then I think we do that."* From gov.uk: *"Once you use the flat rates for a vehicle, you must continue to do so as long as you use that vehicle for your business"* and *"You do not have to use flat rates for all your vehicles."* Four consequences worth knowing before touching this code:

1. **A slim `vehicles` roster exists**, keyed on the profile — or on the **lead** while the case has only been proved by an upload token (see the second server page above). It stores only server-issued ids and ownership, never a registration number. The customer-supplied label ("White Transit"), kind and method choice are timestamped JSON entries in `question_submissions`. The registry **cannot be deleted from**, because an immutable method choice points at it.
2. **The method question is asked EVERY year, even when locked.** The method is settled; that year's mileage is not, and nothing carries miles forward. The screen states the locked method instead of offering it, and **`POST /api/dashboard/answers` 409s `method_locked`** on a contradicting method — under the per-person key the lock was enforced by silence (never re-asking), which is no longer available.
3. **Claims are decided by this year's `motor_method` ANSWERS, never by the locks.** A van sold two years ago keeps its lock forever (locks are evidence) but must not vote on this year's fuel — `methodsFromAnswers` documents the split.
4. **Mixed methods raise a `vehicle_attribution` question per motor merchant group, and only then.** No bank line says which van a Shell transaction was for, so when one vehicle is on mileage and another on actuals the customer is the only one who can say; `motorDisposition` returns a three-valued `claim | drop | unattributed` so unattributed spend stays outstanding rather than defaulting either way. When every vehicle shares a method the question is never asked — a single-vehicle subbie sees exactly what they saw before.

**One figure here is an assumption, not a sign-off.** `computeExpenseComponents` **totals business miles across vehicles and applies HMRC's tiers once**. Whether the 10,000-mile 45p threshold is per vehicle or per person is settled by nothing Aaron has confirmed — his 2026-08-10 reply covered the rates and the per-vehicle *method* rule and is silent on the threshold. Tiering per vehicle would give each van its own 10,000 miles at 45p and can only produce a **larger** claim, so aggregating is the direction that cannot over-claim. Open with him before anyone "fixes" it.

**Three rules load-bearing enough to name here, all pinned by tests:**
1. **"Fewer than 25 hours" (use-of-home) is a valid ANSWER, not a validation error** — HMRC's flat-rate bands are not a continuous function (`USE_OF_HOME_MIN_HOURS_PER_MONTH`, config/expense-categories.ts), so the screen states this plainly and never renders it as a red/alert state.
2. **The phone (and any apportionment) input is shown guidance, never prefilled** — `PHONE_PRIVATE_USE_GUIDANCE` (config/live-questions.ts) is display-only text; defaulting the percentage input would make the apportionment ours, which is what "we are software, not agents" forbids.
3. **Confirmation is per merchant group, not per transaction — a signed-off condition, not a convenience.** Aaron approved that granularity on 7 Aug 2026 provided the subbie can expand a group to see the individual payments before answering, and provided a single private-use percentage across a whole group (never per payment) stays how apportionment works. [components/dashboard/GroupLines.tsx](../../components/dashboard/GroupLines.tsx) is that condition, rendered on every question where the answer settles a claim for the whole group — remove it and the model this flow implements is no longer signed off.

**The route trusts nothing from its own body.** `lead_id` is re-checked against `findAdoptableCases(profile.email)` — the session's own verified email, never anything read from the request — before any row is written; a claimed id outside that set 404s rather than confirming or denying its existence. The batch sweep writes **one row per merchant group**, never one row for the whole screen, which is what keeps `question_id` derivable per merchant for the backup pack.

**What this does NOT mean.** Categorisation above is now wired, so `app/dashboard/questions/page.tsx` calls `buildQuestions` with the real `Proposal[]` that [lib/live-questions/case-proposals.ts](../../lib/live-questions/case-proposals.ts) `loadCaseProposals` joins from EVERY reconciled batch the case has (not just the newest, since 16 Sep 2026) — a real customer whose categorised batches produced proposals is now asked real per-merchant questions, not only the case-level ones. The limit that survives: `EXPENSE_CATEGORIZE_ENABLED` is off by default, so a lead nobody has run the admin categorise route against is still asked only the **unconditional** questions — `turnover_declared`, `cis_materials_declared`, and since 25 Aug 2026 **`vehicle_roster`**, which was previously gated on the categoriser having produced a `motor_and_fuel` group and so was unreachable for exactly those leads (0 parsed statements on quibo-live, so it had never opened for anyone); an empty roster is the "I didn't use a vehicle" answer, offered only where there is no motor spend to strand — and, separately, a lead with no `tax_year` can never have been categorised at all (the route refuses rather than guessing one — and since 12 Aug 2026 no such lead can be captured either). `loadCaseProposals` also never folds a read failure into "nothing outstanding": it returns `unavailable`, and the page renders a distinct retry card rather than the empty state.

**`app/dashboard/page.tsx` reads the exact same `(proposals, answers, lock)` triple.** The overview's `proposalCount`/`outstanding` are computed by calling `loadCaseProposals` then `buildQuestions` the same way the questions page does — not a second, hand-kept notion of "how many questions" that could drift from what the runner actually shows. Its **"N questions waiting for you" card is the only route into `/dashboard/questions`** (`components/dashboard/CaseOverview.tsx`'s own comment says so), so this wiring is what makes the runner reachable by a real customer at all, not only by typing the URL. It also gates on the same `EXPENSE_TAXONOMY_SIGNED_OFF` flag as the questions page, so the two agree about when the whole flow is reachable rather than one 404ing behind a CTA the other still offers.

**The CTA is keyed on `outstanding.length`, never on `proposalCount`, and that distinction is load-bearing.** `buildQuestions` asks `turnover_declared` (and `cis_materials_declared`, `vehicle_roster`) unconditionally, with ZERO merchant proposals — a subbie with a clean or uncategorised statement still has real questions waiting. ⚠️ `use_of_home_hours` is NO LONGER one of them (8 Sep 2026): it left the unconditional set and is reached only through the "Anything else?" card, so do not cite it as the example here. `CaseOverview` therefore shows its "N questions waiting" card (and CTA) whenever `outstanding.length > 0`, REGARDLESS of `proposalCount`; the "still reading your statements" copy is reserved for the genuine case where BOTH are zero. Gating the card on `proposalCount > 0` instead — the shape it shipped in briefly — hid that one question's only route in behind "nothing to answer right now" for every lead nobody has run the admin categorise route against, which is every lead while `EXPENSE_CATEGORIZE_ENABLED` defaults off.

**`missingMerchantKeys` is rendered, not discarded.** A merchant group `categorizeGroups` proposed but whose stored row `summarizeProposals` could not rebuild (stale category id, unrecognised outcome) is neither proposed nor excluded — see the module doc on [lib/bank-statements/proposal-status.ts](../../lib/bank-statements/proposal-status.ts). Both customer pages mount [components/dashboard/MissingMerchantsNotice.tsx](../../components/dashboard/MissingMerchantsNotice.tsx), which renders nothing when the list is empty and a small card naming the count otherwise — deliberately shown ALONGSIDE "all done"/"nothing outstanding" rather than instead of it, since a batch can have both fully-answered proposals and unresolved ones at once, and the two must never be allowed to look the same.

> **Still not built (and not needed for the First-20 launch):** no handoff/export to Aaron, and **nothing files**. A customer can now authorise their figure and that authorisation is persisted with the figure snapshotted — but nothing acts on it downstream. `applyAnswers` IS called at runtime (the questions page and the authorise route both run it), so `Confirmed` values are minted in-process; they are still never persisted as claims and never reach a return.

## The one-page expense form — `lib/expense-form/`, BUILT and PRIMARY on `/dashboard/questions`

[lib/expense-form/](../../lib/expense-form/) replaces the old one-question-at-a-time screen for
the main work costs with **one page of cards** (Rich's spec), built by `buildExpenseForm`
([build.ts](../../lib/expense-form/build.ts)), which calls `buildQuestions` internally — one
definition of a missing fact, never a second one hand-kept for the card UI. Each `ExpenseCard`
has a `presentationCategory` (`PresentationCategory`, [types.ts](../../lib/expense-form/types.ts))
that decides its title and which fields it shows, and a `claimCategory` (`ExpenseCategoryId`)
that decides allowability — **the two are deliberately different types with different owners.**
`PresentationCategory` is free to extend for a copy or layout reason; adding to
`ExpenseCategoryId` reopens the `EXPENSE_TAXONOMY_SIGNED_OFF` allowability sign-off. Do not
reach for the taxonomy to get a presentation gain.

⚠️ **`LiveQuestionsFlow`/`QuestionRunner` is still mounted, still below the cards, and still
required** — [app/dashboard/questions/page.tsx](../../app/dashboard/questions/page.tsx) imports
`ExpenseFormPage` for the cards **and** `LiveQuestionsFlow` for the remainder, rendering the
second below the first. `buildExpenseForm`'s cards cover the per-merchant and per-vehicle
questions `fields.ts` actually builds fields for, but a good deal of `buildQuestions`' output has
no `CardField` at all: `turnover_declared`, `cis_materials_declared`,
`use_of_home_months`, and every OTHER per-vehicle motor question
(`motor_method`, `vehicle_attribution`, `vehicle_acquisition`, `vehicle_co2`,
`vehicle_new_and_unused`, `vehicle_finance_owner_option`, `missing_vehicle_costs`) — those still
reach the customer only through the runner. **`reachableQuestionIds`
(`app/dashboard/questions/page.tsx`) derives "what the form CAN ask" by WALKING THE CARDS
`buildExpenseForm` actually produced, never from a hand-kept list of kinds** — the runner's
remainder shrinks on its own as `lib/expense-form` grows a new field, instead of silently
double-asking a question once a card can finally answer it too. Removing the runner today would
strand every one of those kinds for every customer; that regression was caught in review on this
branch, not in production.

**Four statuses, two totals, deliberately no combined one.** `CardStatus`
(`types.ts`) is `needs_answer | needs_review | ready_for_draft | excluded`; only
`ready_for_draft` cards contribute to `ExpenseForm.draftTotalPence`. Held cards
(`needs_answer`/`needs_review`) instead contribute their `possiblePence` — when it can be
quantified — to `heldTotalPence`, shown separately. **There is no field that sums the two.** A
combined figure is the number someone would eventually put on a return, and it would be wrong
while any card is still held — the same reasoning behind `CapitalAllowanceComponents` carrying
two totals and no sum (see [recompute.md](recompute.md)).

**Home working is no longer asked unprompted.** It is reached only through the "Anything else?"
card's `works_from_home` toggle (spec §10) — a subbie who does paperwork at home has to raise it,
rather than being asked outright. ⛔ **The tempting alternative — gate the toggle on whether a
`use_of_home_hours` answer already exists — is circular and must not be built:** that question is
the ONLY writer of its own answer, so if it is never asked, no answer can ever exist to gate on,
and the "conditional" would ship as permanently dead code for every customer while looking like a
working check. The direction of harm is an accepted under-claim (a subbie who forgets to raise it
loses £120–£312/year on HMRC's flat-rate bands); the remedy, if that proves too costly, is putting
the question back on the page outright — never resurrecting the circular gate.

**`additional_expenses` counts immediately in the saved tax figure (Gabriel, 25 Sep 2026).**
Gabriel and Rich approved the HTML's four-field added-cost flow and Gabriel explicitly replaced
the earlier record-only ruling. Each item has an id, description, one of the nine visible groups,
paid month within the case tax year, and a positive work amount. The answer route validates the
whole list; `computeExpenseComponents` adds its total once to box 20, and the authorisation
snapshot carries the item detail. The Questions groups and breakdown read the same saved items,
never a browser-only figure. The second check includes these items in the materials comparison
and single-cost threshold, so its warnings agree with box 20. The old accountant-review footer
is removed.

⛔ **A manually added Van costs item is valid only with exactly one known van on actual costs in
this tax year.** The answer route checks the current roster and `methodsFromAnswers`, not the
cross-year method locks. If later answers make a saved van item ineligible, `caseFigureFrom` and
`recompute` refuse `manual_van_cost_needs_correction`; the Questions pages point back to the
added-cost register, where all stale van items can be removed in one save, and authorisation
returns 409. Never silently omit it or claim it under
mileage. Customer-declared amounts remain separate from statement dispositions; a description
match is not proof that two costs are duplicates.

**All three "Anything else?" fields prefill from what is stored** — the items list, the
`works_from_home` toggle and the hours. The toggle's displayed value is DERIVED from the stored
hours (absent ⇒ nothing chosen, `> 0` ⇒ "Yes", `0` ⇒ "No"), which is not the circular gate
forbidden two paragraphs up:
that one would decide whether to ASK at all (permanently dead code, since this field is the only
writer), while this decides only what a returning subbie SEES. Without it the toggle read
"unanswered" on every render and re-hid the hours field through its own `when` gate, so a
recorded figure was invisible and could only be overwritten blind. And `ItemAmountRowsControl`
seeds its rows from the stored items because `commit` posts the whole list rebuilt from those
rows while `listAnswers` is latest-wins — starting empty meant a second visit's save DELETED the
first visit's items, across two ordinary visits, with no error.

**The form renders on BOTH branches of `/dashboard/questions`.** On the outstanding branch it is
the main action; on the ALL-ANSWERED branch it renders below the figure and the authorise control
as a correction path, and is withheld entirely once the case is authorised (the snapshot cannot
be re-cut — the same rule `ChangeAnswerPanel` follows). It used to be absent from that branch
altogether, which closed the accepted optional-claims route exactly where a subbie sits looking
at their figure, and — because `editableAnswers` deliberately no longer offers
`use_of_home_hours` — left a wrong hours figure uncorrectable from every surface at once.

**A group's answers age out TOGETHER, never one member at a time.** `splitByScope`
([answer-scope.ts](../../lib/expense-form/answer-scope.ts)) buckets the group's confirmation
(`confirm_batch` OR `confirm_group` — **both** prefixes, and the first was missing until the
whole-branch review, which made staleness unreachable for the majority high-confidence path),
`group_work_amount`, `apportionment` and `deny_list_correction` answers by merchant key — the
five prefixes in `GROUP_SCOPED_QUESTION_ID_PREFIXES`, which is the ONE list (module-private;
the exported door onto it is `groupScopedMerchantKey`, so the write side that stamps a scope
cannot disagree with the read side that compares it) — and marks
the WHOLE bucket stale
if any one member's recorded scope no longer covers the group's current transaction set. Judged
per-question instead, a mixed state over-claims: the confirmation still in scope with
`group_work_amount` filtered out reads as "accepted, no amount answer" — indistinguishable from
claiming the FULL group total, when the subbie's real declared figure was smaller.
`apportionment` is included in that group-scoped bucket even though the
percentage-vs-transaction-set argument below would exempt it too — a deliberately over-eager
choice in the safe direction, not an oversight.

⚠️ **THE FILTER IS APPLIED BY THE CALLERS, NOT BY `buildExpenseForm`, and that placement is the
correction.** It lived inside `buildExpenseForm`, which the questions page reaches ONLY on the
outstanding-questions branch — so `buildQuestions` (which decides whether that branch is taken)
and `applyAnswers` → `recompute` (which produces the figure) both ran unfiltered, and
`POST /api/dashboard/authorize`, which SNAPSHOTS the figures into `return_authorizations`, never
read the scopes at all. `splitByScope` is therefore called once per surface, where `listAnswers`
feeds a derivation, and `buildExpenseForm` takes an already-filtered list plus the `stale` map
for its "you previously said…" suggestions. **One surface deliberately does not filter:**
`POST /api/dashboard/answers`, which rebuilds the form purely to judge the JUST-POSTED answer's
own visibility — filtering there would bucket that answer with the group's stale ones and refuse
a legitimate save. **`app/dashboard/page.tsx` filters too**, because its "N questions waiting"
count must match the questions page's and that card is the only route into it — counting the raw
list there would say "ready to check" while the questions page re-asked a widened group, with no
link to reach it. And **`listAnswerScopes` returns `null` for a failed read, never an empty
map** (an empty map means "no answer has a scope", i.e. nothing to filter): the page renders its
retry card, the authorise route 503s `answer_scopes_unavailable`.

⚠️ **A vehicle's `vehicle_private_use` answer gets a scope digest stamped on save
(`answerScope` in [route.ts](../../app/api/dashboard/answers/route.ts)) that is deliberately
never consulted for staleness** — `vehicle_private_use:` is absent from
`GROUP_SCOPED_QUESTION_ID_PREFIXES` (in `answer-scope.ts`), unlike `apportionment:` above.
A work-use percentage is a
statement about how the vehicle is USED, not about a particular set of transactions: adding a
garage bill to the batch does not invalidate "80% of my van use is work", so re-asking it on
every new upload would be pure friction with no compliance benefit. This is the mirror image of
the `apportionment` choice two paragraphs up, and both are correct for their own claim — one
because a fixed percentage doesn't need re-litigating per transaction, the other because a
confirmation and a declared amount genuinely do refer to a specific line set.

**`VehicleKind` has three members: `car | van | motorcycle`** ([method-lock.ts](../../lib/live-questions/method-lock.ts)).
A motorcycle's expense-form card takes the generic "Vehicle costs" title rather than being
coerced into the car or van presentation — this codebase already warns elsewhere that
"defaulting is how a motorcycle lands on the 45p car rate silently", and the card layer must not
reintroduce that by picking a title off an assumed kind.

⚠️ **The `works_from_home` toggle has `CardField.questionId: null`**, while the
`use_of_home_hours` field it reveals has a real one. The server therefore cannot use ordinary
field-visibility to gate `use_of_home_hours` — a generic check would refuse it forever, since the
gating field can never itself be posted — so `CASE_LEVEL_ANSWER_KINDS` in `route.ts` allowlists
`use_of_home_hours` (and the other case-level kinds) past the visibility check entirely, rather
than deriving visibility from the toggle. **That allowlist is not a gap:** hours below
`USE_OF_HOME_MIN_HOURS_PER_MONTH` yield no rate, so the answer validates itself and there is no
figure a client could force past the missing gate.

⛔ **BUT THE TOGGLE IS NOT DISPLAY-ONLY, and calling it "advisory" is how the bug got written.**
"No" is a **withdrawal** of the home-working claim, and `choiceAnswerDraft`'s generic
`questionId === null → return null` made it a no-op: the hours field hid, nothing saved, and
`buildExpenseForm` re-derived the toggle from the surviving `use_of_home_hours` answer, so it
snapped back to "Yes" on the next render with the old figure still in the total. The only working
retraction was typing a sub-threshold number into the very field the click had just hidden — an
over-claim, and one where the screen agrees with itself. **Fixed by writing zero hours:** "No"
saves `use_of_home_hours: 0`, which `useOfHomeMonthlyRate` prices at null, so recompute withholds
under `use_of_home_below_minimum` (a reason that already carries customer wording), and
`buildQuestions` stops asking `use_of_home_months` because that question is already gated on the
rate. **So the toggle has THREE display states, not two** — no answer, qualifying hours ("Yes"),
and a recorded zero ("No"); reading it as "is there an answer?" shows "Yes" to someone who has
just said no.

⚠️ **`needs_review` IS UNREACHABLE FROM `buildExpenseForm`, AND THAT IS THE DECIDED STATE** — do
not "finish the wiring" by inventing a `reviewReasons` entry. Both call sites pass `[]`, and
`cardStatusFor`'s doc (status.ts) walks the three causes that used to be named there, each of
which is already told truthfully somewhere else: a method-lock conflict never settles onto a card
(the method is asked every year and a contradicting answer is refused `409 method_locked`, so the
card is `needs_answer` — what the subbie can act on); `financeTypeAllowsAllowance` returning
"review" holds a car's **capital allowance**, box 24.1/25, which a card does not total, and it is
withheld and worded in `lib/recompute/capital-allowance.ts`; and a `not_sure` saves nothing, so
its question stays outstanding. The status stays in `CardStatus` — it is one of Rich's four and
`heldTotalPence` already sums it — so a genuinely card-level hold has somewhere to land. Wiring
one of the three would attribute a hold to the wrong figure.

**Rich's specimen is the acceptance corpus, not CI.** `test/fixtures/rich-specimen/` pins the
draft total at **£10,519.20**, asserted in
[lib/expense-form/golden-master.test.ts](../../lib/expense-form/golden-master.test.ts). The
corpus's 24 PDFs are a **parser** fixture for a pre-launch dry run, not something CI exercises.

## Traps

- **Putting payment-selection guidance above View payments** — the instruction belongs to the expanded table. **Do instead:** render it inside the payment panel, after its top divider and before the table, and keep it hidden while the panel is closed.

- **Moving Payments before Categories and also above the work-payment question** — the merchant's work decision should remain first. **Do instead:** keep “Were these payments for work?” above the View payments disclosure, then show Category below Payments; assert both relationships in the layout regression.

Moved out of CLAUDE.md's running corrections list, then out of document-intake.md, so they load
with the code they concern. Append a new one here when it belongs to this area.

- **Saving a merchant category correction without rebasing its selected payments** — a Van payment that was manually ticked stores `motor_and_fuel` on its disposition, so the merchant can move to Materials while that payment still enters the return as motor spend. **Do instead:** use the same correction rule in `applyAnswers` and `buildLedger`: replace the old proposed category on selected payments, keep `category: null` unticked, and preserve a different per-payment category correction.

- **Leaving a cash withdrawal's category only in the question runner below its merchant card** — the card shows no category dropdown even though the customer needs to classify the withdrawal there, and choosing a category without a work-spend amount would fabricate a claim from the cash taken out. **Do instead:** show a combined shadcn category and currency control on the cash card, save both in one `cash_withdrawal` answer, retain "Not for the business" with zero work spend, and let `reachableQuestionIds` remove the duplicate runner question. Keep the saved category and amount editable on the rescued card.

- **Showing the vehicle payment-arrangement card for a van because `vehicle_finance_type` is absent** — the preceding `VanSetup` step already saves its finance answer as `van_details`, while `buildQuestions` asks `vehicle_finance_type` only for qualifying car purchases. **Do instead:** reserve the card's arrangement question for cars; preserve the van work-use controls and the car arrangement question.

- **Assuming a successful `vehicle_roster` POST makes the no-van radio look saved** — an empty roster creates no vehicle row, so the vehicle card can remain visible with `vehicleKind: null`; without seeding `vehicle_kind` from that roster, the radio resets after every refresh despite a durable answer. **Do instead:** derive the selected `none` choice from the stored empty roster and verify it after a fresh page load. A pre-cutover CIS confirmation can also outlive deleted question answers; check the underlying turnover and materials submissions before blaming the van save for a blocked Form step.

- **Unticking every payment while leaving the merchant confirmed for work** — the claim falls to zero but the retained accepted answer makes the form classify the merchant as `claimed_elsewhere`, hide its work and category controls, and show misleading mileage or home-working copy. **Do instead:** when the last payment is unticked, including through `Untick all`, save the merchant's own `All personal` confirmation through the same answer path as its radio choice. Keep individual exclusions for a partly selected merchant.

- **Testing excluded-payment rescue with hand-built confirmed claims** — a summary can look correct while `applyAnswers` still claims every payment in an AI-excluded merchant, or counts a category whose follow-up is unanswered. **Do instead:** test a real proposal, answer, and disposition through `applyAnswers` before asserting the displayed left-out and put-back totals; check ordinary and payment-selection categories.

- **Rendering merchant-wide decisions with a different payment description cell** — the Questions table falls back to `TransactionLedger` when individual edits are refused, so its detailed category, provenance and "Go to that question" text appeared on every payment while selectable merchants showed only the statement narrative. **Do instead:** keep the compact merchant table's description cell to the narrative for `decided_as_a_whole` rows, and show disabled checked or unchecked shadcn checkboxes reflecting whether the merchant's answer counts them. Keep the detailed explanation on the standalone ledger.
- **Showing a per-payment category picker inside an already categorised Phone & Internet merchant** — the fallback transaction ledger exposes a classification control on every bill even though the Questions decision belongs to the merchant. **Do instead:** use `PaymentInclusion` for phone payments, so a customer can exclude a personal bill without assigning its category again; retain the merchant's phone work-use share.
- **Offering both amount and percentage for a partial-work merchant in the Questions review** — the approved HTML asks for one percentage per merchant, and a linked amount input can become stale after individual payments are unticked. **Do instead:** show only the percentage control in the compact review card; derive the read-only counted summary from the selected payments and merchant share, rounding per payment as the claim path does. The legacy noncompact control still supports an amount entry and converts it back to the merchant's original base before saving.
- **Treating generic merchant decisions as four-option category questions** — the approved HTML uses exactly `All work`, `Some work`, and `All personal` for the generic all/some/none decision; the extra `Not sure` radio and older "for work" labels made the app diverge. **Do instead:** keep those three labels and option values in `CHOICE_OPTIONS.toolsBusinessUse` and `qualifyingClothing`; leave phone, travel, van, and accountant questions on their distinct controls and answer rules.
- **Putting the Questions form inside a merchant's payment disclosure** — the approved HTML keeps work-use, share and category controls visible on the merchant row; the disclosure opens only its individual payments. Hiding `ExpenseCardView` behind `MerchantSection` made a customer open every merchant just to answer it. **Do instead:** keep the card controls mounted in the review row and put only payment controls inside the shadcn `CollapsibleContent`. Whole-merchant category changes currently use the confirmation answer only among the five categories with compatible work-decision rules; do not carry a phone share or travel ticks across as an all-work decision.
- **Making an entire Questions card header the disclosure trigger** — hovering or clicking its label or amounts then opens or closes the card accidentally. **Do instead:** keep text and totals static, use an icon shadcn `CollapsibleTrigger` for each cost group, and place a clearly labeled shadcn payment trigger below each review merchant's visible answer controls. Keep the header and answer insets aligned.
- **Putting a merchant's payment toggle beside its name** — a chevron before the merchant name looks like it hides the whole merchant card, even though the answers remain visible and only the payment list changes. **Do instead:** put a button labeled `View/Hide N payments from MERCHANT` after the answer controls and immediately before the payment list; keep the merchant header static and focusable for the unsorted-item jump.
- **Padding a merchant header differently from its answer area** — `px-4` above `px-3` shifts the inner edges of one card by 4px. **Do instead:** keep both review-mode merchant wrappers at `px-4`; keep each cost-group header and content at their matching `px-3`.
- **Letting the compact Questions card clip a focused input ring** — shadcn `Card` defaults to `overflow-hidden`, and compact `ExpenseCardView` removes its own padding, so the phone amount input meets the card's left edge and its outer ring disappears there. **Do instead:** keep `overflow-visible` on compact expense cards; the surrounding cost-group card still clips its rounded boundary with ample inset around the input.
- **Adding a chart to the Questions cost breakdown when the labeled rows already explain it** — the Recharts stack duplicated three visible amounts and made the summary rail visually crowded. **Do instead:** show the three currency-labeled rows with their detailed shadcn popovers; reserve charts for dashboard surfaces where they add information.
- **Leaving a `Not sure yet` choice on specialised Questions cards** — the accountancy, overnight-work, and phone-use controls still offered that exact option after the generic choices were corrected. **Do instead:** keep their category-specific questions and remaining options, but omit `Not sure yet` from `CHOICE_OPTIONS`; the vehicle-arrangement fallback has different wording and remains available.
- **Letting one work-use radio list render out of sequence** — accountancy's stored values differ from the generic choices, so its `CHOICE_OPTIONS` placed `All personal` before `Some work` even though the other cards used the approved sequence. **Do instead:** order each three-choice list `All work`, `Some work`, `All personal` and check the rendered radio order.
- **Leaving accountancy's partial-work answer as a pound entry in the compact Questions review** — unlike the other merchant cards, its `business_fee_minor` field has no linked total, so `MoneyControl` falls back to an amount input even though the reference asks for one merchant percentage. **Do instead:** link the compact accountancy field to its statement total at render time, show only the percentage, and convert it to the existing `group_work_amount` answer on save.
- **Letting a card and the runner each defer to the other** — the token questions page
  offers an outstanding question through exactly three doors (a sweep card, a batched
  `confirm_batch` screen, the runner remainder), and nothing checked that every question
  reached one of them. `askedBelowFrom` ([build.ts](../../lib/expense-form/build.ts)) used
  to read an EMPTY per-card outstanding set as "asked below", which is right for a
  materials card whose questions `buildQuestions` withheld and **wrong for the card
  holding the withholding question itself**. With motor spend and no vehicle named,
  `buildQuestions` early-returns with `vehicle_roster` alone; the vehicle card carries a
  field for it, so `deriveReviewSurface` dropped it from `runnerQuestions` (a card can ask
  it) while `statementSweepCards` dropped the card (it says it is asked below). Result:
  `/upload/<token>/questions` rendered the lone "Anything else?" card beside a counter
  reading "Left: 1", on a case that had parsed, reconciled and categorised perfectly —
  which is why it read as a broken pipeline and every DB check came back healthy. Fixed
  21 Sep 2026 by giving `askedBelowFrom` the case's own outstanding set. **Do instead:**
  when you add a presentation that renders a SUBSET of the cards, assert the invariant
  rather than the branch — every `surface.questions` entry must be answerable through the
  runner or through a card that presentation actually renders
  ([review-surface.test.ts](../../lib/expense-form/review-surface.test.ts) pins it). And
  remember `askedBelow` is not decoration: it is an input to `statementSweepCards`, so a
  wrong `true` silently removes a card from the screen rather than merely adding a line of
  copy to it.

- **Reading `loadCaseProposals`'s `ready` as "the whole batch was used"** — since 15 Sep 2026 it
  returns a **partial** set, deliberately. `assessBatchForGrouping` now decides usability per
  document family, so a subbie whose bank statements reconciled and whose credit-card statements
  did not gets proposals built from the bank family alone. This file's own comment used to swear
  the opposite ("never a partial set of proposals: showing a customer merchant totals derived from
  it would ask them to confirm spend that is understated ... with nothing on the screen to say
  so"), and that comment was RIGHT about the danger while being wrong about the behaviour. The
  error direction is an **under**-claim, never a fabricated figure, which is exactly why nobody
  notices it: the subbie simply gets less back than they are owed. **Do instead:** treat
  `blockedFamilies` on the `ready` variant as part of the contract, not as decoration. It rides
  the verdict already in hand and must never be re-derived from a count of failed files, because
  the two can disagree about what was actually excluded from a customer's claim. And if you add a
  surface that asks a subbie to confirm figures, mount `BlockedDocumentsNotice`
  ([components/dashboard/BlockedDocumentsNotice.tsx](../../components/dashboard/BlockedDocumentsNotice.tsx))
  on it: that notice is the entire compensating control for the refusal that was removed, and both
  question doors carry it precisely so the signed-in and tokenised journeys cannot drift about what
  a subbie is told about their own evidence.

- **Assuming "one batch" means "this subbie's statements"** — it means ONE ACCOUNT, and has
  since 11 Sep 2026. `StatementUploadForm` posts one batch per account (a batch carries a
  single `accountLabel` and period, and `MAX_STATEMENT_TOTAL_MB` is sized for one request),
  so a subbie naming three accounts creates three batches, each kicking off its own
  pipeline via `saveBatch` -> `kickOffStatementPipeline`. Three places then took **the
  newest batch only** — `loadCaseProposals`, `POST /api/upload/parse-status`, and the
  categorise step's `batch_superseded` refusal — so one account was asked about while the
  others were stored, parsed, disclosed to Anthropic, charged for, and never mentioned
  again. An **under-claim behind three healthy-looking surfaces**, which is the failure
  mode nobody reports because the figure is merely smaller than it should be. Fixed
  16 Sep 2026 by merging every batch. **Do instead:** when you read `listBatchIdsForLead`,
  decide explicitly whether you want the CASE (every batch) or one named UPLOAD, and never
  reach for `[0]` as though it meant the former.

- **Deduping merged batches by anything other than the LINE** — the obvious guard, one
  batch per `account_label`, cannot work: the label is optional in the form, and
  `readBatch` selects `id, lead_id, uploaded_at, files` and does not select it at all. So
  identity is the payment (date + normalised narrative + pence), in `dedupeCandidateLines`.
  ⚠️ **It fails towards UNDER-claiming deliberately, and it leaves one OVER-claim open:**
  a subbie who re-uploads the same period as a DIFFERENTLY FORMATTED export has every
  payment in it counted twice, because the narratives differ so the lines do not collapse.
  The newest-only rule used to make that impossible by construction. Nothing replaces it
  yet, and the per-family "add more" controls will make re-sending common. **Do instead:**
  read that function's own doc before changing the key, and if this needs closing, close it
  with a cross-batch period-overlap check (`period_start`/`period_end` are on the batch
  rows) rather than by widening the key, which would collapse genuinely distinct payments.

- **Concatenating several batches' statuses into one `assessBatchForGrouping` call** — it
  chains every member of a document family as ONE run (each closing balance must equal the
  next opening, and periods must not overlap). Statements from two different accounts are
  all `source: "bank"`, and two accounts over one tax year overlap by construction, so a
  flattened list yields a chain that can NEVER join: zero spend lines and zero merchants
  beside files marked read, no `blockedFamilies` to explain it (a non-`ready` verdict
  carries none), and a `categorised` of `pending` that stops the progress screen polling.
  This shipped for one commit on 16 Sep 2026 and was caught by measurement, not review of
  the reasoning, which read as sound. **Do instead:** assess PER BATCH and merge the
  results, as `loadCaseProposals` and `buildMergedParseProgress` both now do.

- **Describing the deny list (`matchNeverAllowable` / `matchCardBillPayment`) as saving a
  model call, or short-circuiting before one runs** — it does not, and code that reasons
  as though it does will misjudge cost and latency. `categorizeGroups(groups,
  rawResponse)` takes the RAW MODEL RESPONSE as its second argument and runs at the
  categorise step of [lib/bank-statements/pipeline.ts](../../lib/bank-statements/pipeline.ts),
  strictly after `sendGroupsForCategorize` has already transmitted every group in the
  batch. What the deny list actually does is **override** the model's answer once it comes
  back — no confidence level can talk denied spend past it — never withhold a merchant
  from the request in the first place.

- **Assuming `groupCandidates` still knows which column is a cost** — it does not, since
  the rename from `groupMoneyOut`: the two document families disagree about that (a bank
  statement's cost is `moneyOutPence`, a card's is `purchasePence`), so the decision is
  made per-family, upstream, by `candidateLinesFromBank`/`candidateLinesFromCard` — each
  taking a `Reconciled<T>` for its own family — and `groupCandidates` only ever sees the
  already-decided `CandidateLine.moneyOutPence`. Passing anything but the output of those
  two constructors to `groupCandidates` bypasses the point of doing the family split
  before the `Reconciled<T>` boundary.

- **Making `GroupLines`' `category` prop optional, or trying to make it non-nullable** — both look like tidying and each breaks a different thing. Optional (`category?:`) lets a caller silently render a category-less payment list on the authorisation view, i.e. the one screen whose entire purpose is showing how each payment was classified — nothing fails, no test catches it, and Aaron's 10 Aug condition ("they can see how each payment has been dealt with", the thing that makes the authorisation real rather than decorative) is quietly gone. Non-nullable is the opposite error: `place_unknown` and `cash_withdrawal` questions have **no** category, because naming it is what those questions ask, so a non-null type is unsatisfiable at four of the seven `QuestionRunner` call sites and the only ways out are a cast or a fake default — both of which put a wrong classification on screen. Required-and-nullable (`category: ExpenseCategoryId | null`) is the shape that holds: `tsc` forces every caller to decide, and null renders **"Not yet classified"** rather than nothing, because an empty cell reads as "classified as blank", which is a different and wrong claim. Same rule on the authorisation view: the value comes from `ConfirmedClaim.category`, **never** `proposal.outcome.category` — the customer may have overridden it, and one field, not two, decides what a claim is filed under.

- **Assuming a force re-categorise re-asks the merchants it re-categorised** — it does
  not, and that is correct: `questionId` is merchant-keyed
  ([lib/live-questions/types.ts](../../lib/live-questions/types.ts)) precisely so an
  answer survives a re-parse, and `buildQuestions` skips any question already answered.
  So an admin re-running `POST .../categorize` with `force: true` can move a merchant
  from `tools_and_equipment` to `motor_and_fuel`, and the customer who already answered
  that merchant is **never asked again**. While the answer recorded `category: null`
  ("no override"), `effectiveCategory` fell back to the *stored* proposal — so the claim
  was filed under a category the customer never saw, and the append-only
  `question_submissions` answer entry, which is the HMRC-enquiry evidence, could not even say
  which proposal had been accepted. Nothing rendered wrong. Fixed at the producer:
  `QuestionRunner` now sends the **proposed** category explicitly on both the accept and
  the decline path, so the claim matches what was on screen and the row is
  self-describing. `category: null` remains legal on `confirm_*` (older rows carry it,
  and `effectiveCategory`'s fallback is what reads them) — the fix is that no NEW row is
  written that way. If a "pick a different category" control is ever added to a confirm
  screen, it sends a different id through the same field; do not reintroduce `null` as
  "no override".

- **Reading `personal_spend`'s `category: null` as "no override"** — it means
  **"not a business cost"**, the `place_unknown` reading. The `confirm_*` kinds use
  null for the opposite ("no override", falling back to the stored proposal), which
  is why this question is deliberately NOT named `confirm_personal`. Getting the two
  the wrong way round either claims spend the customer asked us to leave out, or
  drops spend they rescued — and both render perfectly.

- **Trusting the compiler to catch a new `QuestionKind` everywhere** — adding one
  is FOUR edits at minimum (the union in [lib/live-questions/types.ts](../../lib/live-questions/types.ts),
  the producer `buildQuestions`, a presenter, and the server
  validator `isValidAnswer` in [app/api/dashboard/answers/route.ts](../../app/api/dashboard/answers/route.ts)),
  and only three of them are compiler-enforced. ⚠️ **Which presenter is not a
  given.** A runner-asked kind needs a `Question` member and a `QuestionRunner`
  case; a CARD-asked kind — `group_work_amount`, `additional_expenses` and
  `deny_list_correction`, the three `QuestionKind`s with no `Question` counterpart
  — deliberately gets neither, and is presented by
  [lib/expense-form/fields.ts](../../lib/expense-form/fields.ts) instead. Adding a
  `Question` member for one of those would give the runner a screen it must never
  show. ⚠️ **And a MERCHANT-KEYED kind is a fifth edit that nothing enforces**: it
  must also join `GROUP_SCOPED_QUESTION_ID_PREFIXES`
  ([lib/expense-form/answer-scope.ts](../../lib/expense-form/answer-scope.ts)), or
  its answers carry no scope, read stale on the very next render, and are re-asked
  for ever. `SingleQuestion`'s `never`
  exhaustiveness check catches a missing renderer case at build time, and the
  `Question`/`Answer` unions catch a missing producer or type at the same time —
  but `isValidAnswer` is a `switch (v.kind)` over an untyped request body
  (`value: unknown`), so a missing case there is silent by construction: it falls
  to `default: return false` and compiles clean. This is exactly what shipped with
  `personal_spend` — every answer the new screen posted 400ed, and because
  `buildSteps` places that sweep before every other question, one `personal`
  merchant on a case made the ENTIRE remaining questionnaire unreachable, with
  `tsc` and every other kind's tests green throughout. Do instead: when adding a
  `QuestionKind`, grep `isValidAnswer` for the new kind's name and write its case
  by hand before calling the union "wired everywhere" — a green `npm run typecheck`
  proves nothing about this one file.

- **Wiring Rich's "what percentage was for WORK?" answer straight into a `privateUsePercent`
  field.** Rich's form asks the work share ("Work use [80] % 20% private" per the screenshot);
  the `apportionment` and `vehicle_private_use` answers both store the PRIVATE share instead — see
  the module doc on [lib/expense-form/percent.ts](../../lib/expense-form/percent.ts) and the
  warning on `vehicle_private_use` in
  [lib/live-questions/types.ts](../../lib/live-questions/types.ts) ("inverting one of them
  silently claims the private share"). Storing 80 (work) where 20 (private) belongs silently
  claims a QUARTER of what was actually declared — a four-fold
  under-claim that produces a perfectly plausible figure and errors nowhere, because both numbers
  are valid percentages and nothing downstream can tell an inverted one from a correct one. **Do
  instead:** never let a client post a work-use percentage as either answer kind directly —
  `isValidAnswer` rejects the `apportionment_work_use`/`vehicle_work_use` draft kinds outright
  (`app/api/dashboard/answers/route.ts`, case ends `return false`) — and go through
  `privateUsePercentFromWorkUse` ([lib/expense-form/percent.ts](../../lib/expense-form/percent.ts))
  server-side. The branded `WorkUsePercent`/`PrivateUsePercent` types
  (`lib/expense-form/percent.ts`) exist so the wrong assignment is a type error at the call site,
  not a runtime figure to notice is wrong.

> The recompute/second-check traps live in [recompute.md](recompute.md).

- **Leaving blank space below merchant names** — Questions merchant headers show a
  muted payment count directly below the name with a 2px gap, including van merchants.
  Count the group’s statement lines and use singular “payment” for one.

## Stage detail

> Moved out of [CLAUDE.md](../../CLAUDE.md) on 7 Sep 2026. CLAUDE.md keeps only the flag-state
> table and the traps that produce a wrong-but-reconciling return.

**Stage state** — status only:

| Stage | State |
| --- | --- |
| Categorisation ([lib/expense-categorize/](lib/expense-categorize/)) | **WIRED and now ENABLED**, behind TWO gates that must both hold: `EXPENSE_CATEGORIZE_ENABLED` ([config/expense-categorize.ts](config/expense-categorize.ts)), unset (off) *in code* but **SET in staging and production** (12 Aug 2026), and `EXPENSE_TAXONOMY_SIGNED_OFF` ([config/expense-categories.ts](config/expense-categories.ts)), `true` since 5 Aug 2026. **No longer admin-triggered only, for the same reason as the parse row above** — it fires automatically behind `AUTO_PIPELINE_ENABLED`, off in code, **SET on staging since 9 Sep 2026** and still unset in production — and inert without the `PIPELINE_TOKEN` secret, since the kickoff returns early when it is missing; the admin route stays as the fallback, bypassed rather than removed. Still a **separate** var from `AI_PARSE_ENABLED` — a distinct disclosure, so enabling one never implies the other. Transmitted via `POST /api/admin/bank-statements/[batchId]/categorize`, which writes the append-only `categorize_proposals` table. Aaron's **cash basis for everyone** (7 Aug 2026) deleted the `capital_item` outcome — tools and plant are ordinary expenses in the year paid, so the £3,000 digger is treated like the £30 drill. |
| Live questions ([lib/live-questions/](lib/live-questions/)) | **BUILT and WIRED** — `QuestionRunner` + `POST /api/dashboard/answers`, now fed real proposals from EVERY reconciled batch the case has via `loadCaseProposals` (the newest alone until 16 Sep 2026). Gated the same way as the categorise route: `EXPENSE_TAXONOMY_SIGNED_OFF` false 404s this page too. Two limits stay true regardless: `EXPENSE_CATEGORIZE_ENABLED` defaults off, so a lead nobody has run the admin categorise route against is asked nothing beyond the **unconditional** questions — `turnover_declared`, `cis_materials_declared` and, since 25 Aug 2026, **`vehicle_roster`** (`use_of_home_hours` left this set on 8 Sep 2026 — it is reached through the "Anything else?" card instead) (which used to hang on the categoriser having produced a `motor_and_fuel` group, so a subbie who runs a vehicle in cash was never asked and silently lost both the mileage claim and any capital allowance — an empty roster is now the "no vehicle" answer, offered only when there is no motor spend to strand); and a lead with no `tax_year` is **refused, not defaulted**, by the categorise route, so such a lead can never have been categorised at all — that refusal is now belt-and-braces, since `leads.tax_year` is **NOT NULL and mandatory at capture** (12 Aug 2026) with the historical import rows backfilled. |
| Export to Aaron | **Not built.** |
