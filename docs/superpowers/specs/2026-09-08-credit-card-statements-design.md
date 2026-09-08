# Credit-card statements — a third document family

**Date:** 2026-09-08
**Status:** approved by Gabriel 2026-09-08 (design approved section by section).
**Sources:**
- Rich Allen, email of 2026-09-04, thread "Fwd:" — the page-5 requirement.
- Aaron (ABLM), email of 2026-09-04, thread "Two quick ones — monthly pay, and credit cards" — the tax ruling.
- Things: "Page 5 — Bank statements, and a credit card if they use one, April 25 to April 26"
  and "Treat credit-card spending on Aaron's ruling" (`Qnqpr92ukKJWqaxCUTW1ew`).

**Supersedes:** the deferral of credit-card statements in
`docs/superpowers/specs/2026-09-03-campaign-3-full-build-design.md` §5.

---

## 1. The decision

Build credit-card statement intake as a **third document family** alongside bank and
CIS statements, complete through parse, reconciliation, categorisation and recompute,
for the 14 September 2026 campaign-3 launch.

Rich, 2026-09-04, defining page 5 verbatim:

> Next page bank statements, and c card if they use also/instead, April 25 to April 26 -
> we just need what ever has most of their work expenses from the last tax yr

Aaron, 2026-09-04, ruling on treatment:

> Card purchase date. The repayment of the credit card is just settling the credit card
> liability. Paying a credit card off shouldn't be an allowable expense, we need to take
> them from the transactions on the credit card statement.

He also confirmed a personal card carrying business purchases is acceptable, so **no
business-card requirement follows** from this.

### Why this reverses a non-goal

The campaign-3 spec deferred card statements on 2026-09-03, reasoning that the first one
or two cases could be handled without them. Rich asked for them **the next day**, in
writing, and Aaron ruled on them the same day. The newer instruction wins. The old
non-goal must not be restored from that spec or from the project note it was copied into
(both now carry a correction).

### Why the two halves cannot be split

Aaron's ruling has two limbs and shipping one alone is worse than shipping neither:

- Exclude the card bill payment **without** ingesting the card statement, and every
  card-bought material and fuel purchase appears nowhere at all. A possible over-claim
  becomes a **certain under-claim**.
- Ingest the card statement **without** excluding the bill payment, and the same money is
  counted twice — once as the purchases, once as the payment settling them.

## 2. Non-goals

- **The estimate.** Unchanged and single-pass. Card statements feed the recompute, never
  the calculator.
- **New HMRC box logic.** Under Aaron's cash basis (7 Aug 2026) a card-bought tool or
  material is an ordinary allowable expense in the year it is paid. Capital treatment
  stays owned by category, and the car rules in `lib/recompute/capital-allowance.ts` are
  untouched.
- **The automatic parse trigger.** `AUTO_PIPELINE_ENABLED` is unset in both environments,
  so card parsing rides the existing operator click exactly as bank parsing does today.
  Wiring the trigger is `84Y8hTyd8D4EZuK7G7gW4X`, a separate task.
- **Plaid / the bank feed.** Stays dark. `BANK_FEED_ENABLED` unchanged.
- **Multi-account bank chaining.** See §8 — a pre-existing limitation, stated and
  deliberately not expanded.
- **Turnover.** Box 9 stays customer-declared (`turnover_declared`) and is never derived
  from statements of any kind.

## 3. Architecture — the third family, and *late* normalisation

`lib/statement-parse/types.ts` already opens by naming the pattern this extends:

> Two document families, two gates, one shared vocabulary:
>   - a BANK statement reconciles on its running balance;
>   - a CIS payment-and-deduction statement has no running balance, so it
>     reconciles on the two arithmetic identities printed on its face.

A credit-card statement is a third: it reconciles on the identity printed on its face,

```
previous balance + purchases and charges − payments and credits = new balance
```

The load-bearing decision is **where the families converge**:

```
bank ─ parse ─→ ParsedBankStatement ─ reconcileBankStatement ─┐
                                                              ├─→ CandidateLine[] ─→ group ─→ categorise
card ─ parse ─→ ParsedCardStatement ─ reconcileCardStatement ─┘
                                       ▲
                         the identities differ HERE and must never be shared
```

A `CandidateLine` is producible **only** from a `Reconciled<T>`. That is the existing brand
doing new work: an unreconciled card statement cannot yield a candidate line, exactly as it
cannot today for a bank statement.

### ⛔ The rejected approach, and why it is the dangerous one

**Do not normalise a card statement into `ParsedBankStatement` at the parser boundary.**
It is the obvious shortcut — everything downstream then works unchanged — and it is a
defect generator.

The bank identity is `opening + moneyIn − moneyOut = closing`. The card identity is
`previous + purchases − payments = new`. Map a card's two printed columns onto
`moneyInPence` / `moneyOutPence` and the arithmetic **closes perfectly** while recording
every purchase as money IN and every card bill payment as money OUT — that is, every
material purchase becomes income and the bill payment becomes the expense. It would pass
`reconcileBankStatement`, earn the `Reconciled<T>` brand, and hand categorisation a set
that is exactly inverted.

The brand that exists to stop bad figures reaching a return would be the thing vouching
for them. This repo already documents four traps that "produce a wrong tax return that
reconciles perfectly"; this would be the fifth, and the most convincing of them.

The mitigation is structural, not a comment — see §4.

### The other rejected approach

Keeping card statements outside the reconciliation gate and feeding purchases in as
"unverified" lines for the customer to confirm. Rejected: it requires a deliberate hole in
the one control that stops transcription errors reaching a return, punched for the newest
and least-proven document family. `Reconciled<T>` exists precisely so unreconciled figures
*cannot* reach categorise.

## 4. Data model

### 4.1 The card statement, with deliberately different field names

```ts
export interface ParsedCardTransaction {
  /**
   * The PURCHASE date as printed — Aaron's ruling, 2026-09-04. Never the posting
   * date, and never inferred: a line printing only a posting date yields an
   * UnreadableNote instead.
   */
  date: string;
  /** Narrative exactly as printed. */
  description: string;
  /** A purchase or charge. Increases what is owed. Unsigned, or null. */
  purchasePence: Pence | null;
  /** A payment or refund. Reduces what is owed. Unsigned, or null. NOT an expense. */
  paymentOrCreditPence: Pence | null;
}

export interface ParsedCardStatement {
  /** Card label as printed, e.g. "Barclaycard Platinum". */
  cardLabel: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  previousBalancePence: Pence | null;
  newBalancePence: Pence | null;
  transactions: readonly ParsedCardTransaction[];
  unreadable: readonly UnreadableNote[];
}
```

⚠️ **`purchasePence` / `paymentOrCreditPence` rather than reusing `moneyInPence` /
`moneyOutPence` is the mitigation for §3's inversion trap, and it is not cosmetic.**
Distinct names make the wrong reading a **type error**: a `ParsedCardStatement` cannot be
passed to `reconcileBankStatement`, and its lines cannot flow through the bank money-out
skip in `groupMoneyOut`. Renaming these fields to match the bank shape would re-open the
trap silently — the code would compile and the sums would close.

Exactly one of the two money fields is non-null per line; the validator rejects a line
with both or neither, mirroring `ParsedBankTransaction`.

### 4.2 The convergence point — extend `CandidateLine`, do not invent a parallel type

The convergence type **already exists**. `CandidateLine`
(`lib/expense-categorise/types.ts`) carries exactly what a normalised spend line needs:

```ts
export interface CandidateLine {
  date: string;              // ISO date as printed on the statement
  description: string;       // narrative exactly as printed
  moneyOutPence: Pence;      // money out, unsigned, exact pence
  sourceFileIndex: number | null;  // index into the batch's file list
}
```

⛔ **CORRECTED 2026-09-08, while writing the implementation plan: `CandidateLine`
gains NOTHING. Do not add a `source` field.** This section originally added one.
Reading the field's own docblock disproved the need:

- `sourceFileIndex` already identifies the document a line came from, and that
  file's row carries its `source_type` (§4.3) — so the family is **derivable**
  rather than new information.
- The docblock states the field is deliberately **not stored** and deliberately
  **not part of what reaches the model**, and writes out "keep it that way". A
  second provenance field is free to drift from the first.
- Nothing downstream branches on the family after normalisation: grouping,
  categorisation, the live questions and the recompute all treat a spend line as a
  spend line.

The two constructors below already encode the family, which is where that
knowledge belongs. If a surface later genuinely needs to say "on your card",
derive it from the file row then.

⚠️ **A separate `SpendLine` type was considered and rejected during spec review.** It
would have duplicated `date`, `description` and the amount, differing only in the amount's
name — precisely the "two similar types someone later tidies into one" shape that §11
risk 2 warns re-opens the inversion. One type, one grouping path, one place a reader looks.

`moneyOutPence` is kept for a card purchase rather than renamed: under Aaron's cash basis
the purchase *is* the cost, and `source` disambiguates the document it came from. Renaming
it would touch every existing reader for no gain.

Two constructors, each taking a branded statement so an unreconciled figure cannot reach
the expense set:

```ts
export function candidateLinesFromBank(s: Reconciled<ParsedBankStatement>): readonly CandidateLine[];
export function candidateLinesFromCard(s: Reconciled<ParsedCardStatement>): readonly CandidateLine[];
```

The first skips money-in lines, as `groupMoneyOut` does today. The second skips payments
and credits — see §6, step 4.

### 4.2.1 What happens to `groupMoneyOut`, and its two callers

`groupMoneyOut(statements, resolveSourceIndex?)` currently takes
`readonly Reconciled<ParsedBankStatement>[]` and does the money-out skip **inside** the
grouping loop. That skip moves out into `candidateLinesFromBank`, and grouping takes
already-normalised lines.

Its callers are exactly two, and both must move together:

- `lib/bank-statements/pipeline.ts:696`
- `lib/categorise-review/load.ts:112` (the one that passes a `resolveSourceIndex`)

`resolveSourceIndex` is a **resolver rather than a field** because `ParsedBankStatement`
carries transcribed content and no file identity — see its docblock. That reasoning holds
unchanged for cards, so the resolver stays a parameter of the normalising step and is not
pushed onto the statement types.

⚠️ `lib/admin/lead-detail.ts` reasons about `groupMoneyOut`'s result in two comments
(lines 132 and 229) without calling it. Those comments describe behaviour that is moving;
they need re-reading, not just leaving.

### 4.3 Storage — sharing `parsed_statements`

Card statements share `public.parsed_statements` rather than getting their own table as
CIS did (`parsed_cis_statements`). The reason the CIS precedent does **not** apply: CIS
statements feed deductions, a different figure on a different form line, whereas card
purchases feed the **same expense set** as bank lines. Splitting them across two tables
would mean two queries and two chances for a later reader to forget one — the failure that
`statements_received_at` has already caused once on `cis_documents`.

One additive migration:

```sql
alter table public.parsed_statements
  add column if not exists source_type text not null default 'bank'
    check (source_type in ('bank', 'credit_card'));
```

⚠️ `parsed_statements` is **append-only**, enforced by
`tg_parsed_statements_append_only` (a `before update or delete` trigger that raises).
The `not null default 'bank'` is what keeps existing rows valid without an update, which
the trigger would reject anyway.

### 4.4 Upload — two labelled drop zones, not per-file tagging

Page 5 presents **two** file inputs: "Bank statements" and "Credit card statements". The
zone a file arrives in is its source type.

Chosen over per-file tagging UI because it is one decision instead of N, matches Rich's own
phrasing, and avoids a mixed batch under a single `accountLabel` — which today's form
cannot describe, since it carries one optional label and one optional period for the whole
submission (`components/bank-statements/StatementUploadForm.tsx`).

## 5. Customer-facing copy

The bank form today asks the subbie to type an optional period. Rich's page states the
window instead:

- The period is **6 April 2025 – 5 April 2026**, stated, matching the page-4 CIS step.
- Rich's framing is kept: *whatever has most of their work expenses from the last tax
  year*. A subbie with one useful account must not think they have to send all of them.
- The card zone is explicitly optional and explicitly an alternative: "also or instead".

⚠️ The blanked FAQ row Rich still owes an answer on (page 1) is "Is my bank data safe?" —
the row that reassured people immediately before this page asks for statements. Page 5
landing without it is a known gap, tracked on the Page 1 task.

## 6. Data flow

1. **Upload** — page 5, two zones, period stated, consent as today.
2. **Parse** — a new prompt for the card family. The purchase date is requested
   explicitly; a line printing only a posting date yields an `UnreadableNote` rather than a
   substituted date, consistent with the existing "flag, never invent" contract.
3. **Reconcile** — `reconcileCardStatement`, on the printed identity. No slack: the 1p
   allowance on the CIS deduction identity is specific to a rate computation and has no
   analogue here.
4. **Normalise** — purchases become `CandidateLine`s; **payments and credits produce
   nothing.** This is Aaron's second limb enforced by construction rather than by rule: a
   card bill payment cannot become an expense because settling a card never generates a
   candidate line in the first place.
5. **Group and categorise** — one path, unchanged in behaviour, now fed from both sources.
6. **Bank side, Aaron's first limb** — a payment *to* a card issuer appearing on a bank
   statement is excluded. See §7.
7. **Live questions** — unchanged. Categorisation still emits `Proposal` and never a
   claim; only the questions step produces `Confirmed`.
8. **Recompute** — unchanged.

### ⚠️ The dating trap, which will read as a bug

Materials bought on a card on **20 March 2026** and paid off in **April 2026** belong to
**2025/26** — the year of the purchase, per Aaron.

Under the cash basis an expense normally falls in the year it is *paid*, so this looks
wrong to anyone who knows the cash basis and does not know the ruling. A reader has every
reason to "correct" it to the bill-payment date, which would silently move expenses out of
the claim year and shrink the refund. §9 pins this with a test that names Aaron and the
date.

## 7. Aaron's first limb — excluding the bill payment on the bank side

A card bill payment on the bank statement emits **`never_allowable`**, not `personal`.

- `never_allowable` is Aaron's signed-off deny list and is **stated** to the customer
  rather than asked.
- `personal` is a *proposal to exclude* that the customer confirms, defaulting to leaving
  it out but with a route back in. Using it here would ask a subbie whether a payment
  Aaron has already ruled on was a business expense, and invite a "yes".

**The detector is a dedicated matcher, not new `NEVER_ALLOWABLE` strings.** That list is
substring-matched over the merchant key and every line description
(`matchNeverAllowable`), and its own documentation explains why entries are "specific
multi-word strings and the list is deliberately narrow": a bare entry hits genuine
suppliers. Card issuers are open-ended — Barclaycard, MBNA, Amex, Capital One, Vanquis,
Aqua, Halifax, Tesco Bank — and a growing list of bare issuer names in a
tax-correctness constant signed off by Aaron is the wrong mechanism. The matcher emits the
same `never_allowable` outcome, so the customer-facing behaviour is identical.

⚠️ **`lib/expense-categorise/merchant.ts` already strips the prefixes "card payment to"
and "card payment" when normalising a narrative. That is DEBIT-card narrative cleanup and
is NOT an existing guard for this ruling** — do not mistake it for one. It is also not an
obstacle: `matchNeverAllowable` searches the raw line descriptions as well as the
normalised key, so the issuer name survives the strip.

## 8. The card-only case, and coverage

Rich allows a card statement **instead of** a bank statement. That fails closed today.

`assessBatchForGrouping` (`lib/bank-statements/parsed-status.ts`) chains **every**
reconciled statement in the batch into one continuous run, and returns `empty_batch` when
there are none. So a card-only submission reaches categorisation with nothing, and a mixed
submission — bank for some months, card for others — reads as a `period_gap` even though
the year is covered.

### 8.1 Chains split by source type

Bank and card statements must **never share a chain**. Joining a card's new balance to a
current account's opening balance is meaningless arithmetic that could coincidentally
pass, which is the §3 trap arriving at batch level.

The gate becomes: **at least one chain, and every chain internally continuous.**
`empty_batch` stops firing when there are zero bank statements but a card chain exists.

⚠️ `assessBatchForGrouping` is deliberately a **single copy** shared by three surfaces —
the admin categorise route, `loadCaseProposals` (which shows a customer their totals) and
`categoriseDisabledReason` (which decides whether to offer the button). Its own comment
says what a second copy would drift about: "whether a customer's spend figures are
complete". **It stays one copy.** Every per-chain change lands there, not in a caller.

Each chain keeps today's full rigour: `chain_break`, `period_gap` and `period_overlap`
all still apply *within* a chain. The card chain therefore inherits `period_overlap` for
free, which is what stops the same card statement being counted twice under two filenames.

⚠️ **The "batch of one" reasoning becomes per-chain, and this is easy to miss.**
`assessBatchForGrouping` today distinguishes `period_unreadable` from `broken` with

```ts
reconciled.length === 1 && outcome.issues.every((i) => i.code === "missing_period")
```

on the argument that "a batch of one has no join to fail". That argument is about a
**chain** of one, not a batch of one: a submission of one bank statement and one card
statement is a batch of two and two chains of one, where neither has a neighbour to gap
against. Left as a batch-level count, such a submission would report `broken` — telling an
operator to go looking for a missing month that does not exist. The count must move inside
the per-chain assessment.

### 8.2 What is deliberately not fixed

Today's gate also fails a subbie who uploads **two different bank accounts**, because all
bank statements are chained as one run. That is pre-existing, unrelated to Rich's ask, and
fixing it would mean grouping on `accountLabel` — a hand-typed, nullable field. Grouping a
correctness gate on a free-text box the customer may leave blank is worse than the
limitation. Stated here, unchanged, not expanded.

### 8.3 Coverage is information, not a new refusal

A card-only submission covers only card spend; anything paid from the bank is missing.
That direction matters: statements drive **expenses only** — turnover is customer-declared
— so a coverage gap shrinks the refund rather than overstating it.

Rich explicitly accepted that trade ("we just need what ever has most of their work
expenses"), so page 5 and the questions step **state plainly what was covered** rather
than refusing. No completeness judgement is invented here; that would be Aaron's to give.

## 9. Refusals

`CardReconCode`, a third union alongside `BankReconCode` and `CisReconCode`:

| Code | Fires when | Note |
|---|---|---|
| `balance_mismatch` | the identity does not close | carries the signed discrepancy, as the bank gate does — very often the exact value of the missing line |
| `declared_unreadable` | the model declared a gap | fails **even if the sums close**: if the arithmetic balances anyway it absorbed that line somewhere, a silent self-consistent error, worse than an open mismatch |
| `missing_balances` | previous or new balance not printed | "cannot reconcile", not "failed" — a photo of a middle page is a user-side problem with a different remedy |

**One new refusal at the parse step rather than the gate: `source_mismatch`.** The drop
zone tells us which family to parse as; the prompt requires the model to state what kind of
document it actually read. Disagreement is a refusal that asks the customer to re-file —
**never a silent re-route**, because a card statement parsed as a bank statement is exactly
how the wrong identity gets applied. There is no representation for "wrong document kind"
in the parser today, so this is new surface.

## 10. Testing

Fixtures are **hand-built**. Reconciliation is zero-tolerance and AI-generated specimen
statements land `unreconciled` with no visible error. A card generator alongside
`scripts/gen-statements.mjs` is needed for staging by hand, and is cheap once the identity
is settled.

**The inversion test is the highest-value test in this change.** Build a card statement
whose figures close only under the *bank* identity (`previous + payments − purchases =
new`) and assert `reconcileCardStatement` returns `unreconciled`. That is the guard
against §3, and it is the case a well-meaning refactor would reintroduce.

Then:

| Test | Asserts |
|---|---|
| Aaron's date rule | a purchase on 2026-03-20, on a statement running into April, yields a `CandidateLine` dated 2026-03-20, inside 2025/26. Names Aaron and 2026-09-04 so the next reader sees a ruling, not an oddity. |
| A payment yields nothing | a card statement carrying a £500 payment produces zero candidate lines from that line. |
| Bank-side exclusion | `BARCLAYCARD PAYMENT` on a bank statement returns `never_allowable`. |
| **The double-count case, end to end** | bank shows a £500 card payment, card shows £500 of purchases → total expenses **£500, not £1,000**. This is the test proving the two limbs work *together*, which is why neither ships alone. |
| Card-only batch | groupable, not `empty_batch`. |
| No cross-source chaining | a bank and a card statement whose balances would coincidentally join are not treated as continuous. |
| `missing_balances` | a card statement without a previous or new balance. |
| `declared_unreadable` | fails even when the card identity closes. |
| `source_mismatch` | a card statement filed in the bank zone is refused, not re-routed. |

## 11. Risks

1. **Scope against the date.** This is the largest of Rich's remaining pages, pages 6–8
   are unbuilt, and build-complete is Friday 11 September. The spec's pre-agreed slip
   order (11, then 10, then 7) does not cover page 5 slipping. **The fallback, if Friday
   gets tight:** ship intake plus both of Aaron's limbs and let the operator read card
   lines by hand for the first case or two. The claim stays correct and Rich's page stays
   complete, because the pipeline is attended anyway while `AUTO_PIPELINE_ENABLED` is
   unset. Decide it deliberately, not on Friday.
2. **The inversion returns by refactor.** Someone tidying two similar types into one, or
   renaming the card money fields to match the bank ones, re-opens §3. Mitigated by the
   distinct field names, the type-level impossibility, and the inversion test — in that
   order of strength.
3. **An unverified surface.** `lib/categorise-review/build.ts` adds the money-**in**
   lines, and a card-only batch has none. Whether that surface renders an empty income set
   correctly is **unverified** and must be checked during the build, not assumed.
4. **First real proof is production.** No card statement has ever been parsed by this
   system. `ANTHROPIC_API_KEY` is proven non-empty in both environments, which proves
   length rather than validity, and quibo-live has run zero parses of any kind.
5. **A new prompt is a new failure surface.** The card family's prompt has never faced a
   real photographed statement, and UK card statements vary more in layout than current
   accounts — some print a single amount column with credits marked "CR" rather than two
   columns. The parse contract must handle that without inferring a sign.

## 12. Decisions taken here without escalation

Recorded so the reasoning is reviewable rather than implicit. Per the standing rule,
Rich is asked only when something changes what we build or means charging on a promise we
are not keeping, and Aaron only for a tax judgement.

- **`never_allowable` over `personal`** for a card bill payment. Aaron ruled; that outcome
  kind is stated rather than asked. Not a new tax judgement — an application of his.
- **A dedicated matcher over deny-list entries.** A mechanism choice, invisible to the
  customer.
- **Sharing `parsed_statements`.** A storage choice with no customer-facing or tax effect.
- **Two drop zones over per-file tagging.** A UI choice.
- **Coverage stated, not refused.** Rich's own words license it, and the direction of
  error is a smaller refund rather than an overstated one.

**Left for Aaron if it ever becomes a question:** what constitutes adequate coverage of a
year's expenses. Nothing here answers that, and nothing here needs to.

## 13. Corrections to beliefs held before this design

1. **"It hard-refuses any document without opening and closing balances" is true but was
   the wrong reason to defer.** The campaign-3 spec framed the card problem as the parser
   being current-account shaped. It is — but a card statement *does* print two balances,
   so the refusal is not the obstacle. **The real obstacle is that the identity is
   inverted**, which the deferral note never named, and which is far more dangerous than a
   refusal: a refusal is visible, an inversion reconciles.
2. **"Prevent double counting where both statements are held for the same period" is
   mostly already solved.** `period_overlap` exists at batch level and the card chain
   inherits it. The genuinely new double-count is cross-source — the bill payment against
   the purchases it settled — and that is Aaron's first limb, not a new mechanism.
3. **A card statement is not reachable through the bank gate at all**, so "extend the bank
   parser" was never the small option it appeared to be. The third-family shape is the
   *smaller* change, because it adds surface instead of altering a gate three customer-
   facing surfaces already depend on.

## 14. Corrections discovered during implementation

Recorded so this spec does not silently read as though it was right all along.

1. **This plan omitted the parse-dispatch task entirely.** Tasks 3 and 8 built the card
   parse contract (`parseCardStatementResponse`, `reconcileCardStatement`) and the card
   upload zone, but no task in this plan connected them to `runParseFile`
   ([lib/bank-statements/pipeline.ts](../../../lib/bank-statements/pipeline.ts)), which
   hardcoded the bank transport, parser, gate and recorded `sourceType` on every call.
   A controller review (Ruling 4, 2026-09-08) caught the gap before ship and added
   **Task 10**, outside the numbered plan, to wire the dispatch. Until that task landed,
   any card file — including one uploaded through the Task 8 zone — would have been sent
   to the bank prompt and reconciled on the bank identity: the exact inversion §3 exists
   to prevent, reached not by a code defect but by a **missing task**. The lesson is
   structural, not a one-off miss: a plan that adds a third value to a discriminated
   union across N call sites needs a task that greps every existing branch on the first
   two values, not only tasks that add the third value's own code.

2. **Three implementation-time corrections to how this design should be read**, each
   guarding against the tempting-but-wrong edit to prose about this feature:
   - **Do not increment the upload-door count.** A "door" is a route with its own
     authorisation path and ownership proof; the card zone is the *existing*
     bank-statement session door accepting a second document family, not a new one.
     CLAUDE.md's door count stays at four.
   - **The `never_allowable` deny list (`matchNeverAllowable` / `matchCardBillPayment`)
     does not save a model call.** `categoriseGroups(groups, rawResponse)` runs at the
     categorise step of `lib/bank-statements/pipeline.ts`, strictly *after* every group
     has already been transmitted (`sendGroupsForCategorise` runs first). The deny lists
     **override** the model's answer on the way back; they never withhold a merchant
     from the request.
   - **`PARSE_FAMILY` (the one-literal-per-family dispatch table added in Task 10) is a
     LOCALITY improvement, not a type-safety one.** Only the parser↔gate pairing is a
     compile error, via `parseAndReconcile`'s generic constraint. A mismatched transport
     door or a mismatched recorded `sourceType` compiles clean — proven by mutation
     testing swapping either independently — and is caught only by
     `pipeline.test.ts`'s "family dispatch" suite. Never describe those two axes as
     "compile-enforced".
