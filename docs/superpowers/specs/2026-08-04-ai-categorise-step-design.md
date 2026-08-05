# The AI categorise step — design

**Date:** 2026-08-04
**Status:** approved

## Problem

The self-filing engine parses a subbie's bank statements into reconciled transactions
([lib/statement-parse/](../../../lib/statement-parse/), PR #194) and nothing consumes them. Between
"we have a trustworthy list of transactions" and "we can compute a return" sits the step that decides
what each transaction *is* — and therefore what is claimable.

**This is not a nicety; it gates the filing path.** [config/hmrc-boxes.ts](../../../config/hmrc-boxes.ts)
carries Aaron's overriding rule that the trade-average expense percentage must **never** feed a filing
return — box 20 must be the subbie's real expenses. So when the estimate defaults expenses to a trade
average (`expensesWereDefaulted`), we hold no real figure, and `computeSa103sBoxes` withholds boxes 20,
21, 28 and 31 entirely. A subbie in that state cannot be given a complete return at all. This step is
what replaces the average with an evidenced figure.

The blocker until now was the taxonomy itself, which is regulated content we do not invent. That
blocker is cleared.

## What Aaron actually gave us

Aaron confirmed the nine-category taxonomy on 31 Jul 2026 (Gmail thread "RE: The expense category list
I need from you — for the automatic categoriser", after the 31 Jul call). He added none and removed
none: **motor & fuel, tools & equipment, materials, protective clothing, phone & internet, use of home,
travel & subsistence, professional fees, other.**

Three of his answers shape this design more than the category list does:

1. **Classification is ours; apportionment is the customer's.** Motor and phone need a private-use
   percentage he will not supply on the subbie's behalf, and use of home he refuses to calculate at all
   — "We don't want to get involved in calculating this." So this step must not compute a claimable
   amount for those categories.
2. **Bank-derived categories are always confirmed by the customer.** On clothing, generalising to the
   whole flow: "if ai pulls it from bank statements we should be getting them to confirm anyway."
3. **Mileage vs actual motor costs is not his call.** "We are software not agents so we don't advise on
   this." The customer chooses; HMRC forbids switching methods between years; choosing mileage means
   excluding *all* motor expenses including vehicle capital allowances.

He also confirmed the conservative default explicitly: when the AI cannot tell what a transaction is,
do not claim it, ask the customer. "Agreed."

**Two gaps his reply leaves open**, tracked as their own tasks and not resolved here:

- The use-of-home flat rate he quoted (£6/week) is the **employee** homeworking allowance, not the
  self-employed simplified-expenses rate, which HMRC bands by hours worked per month. Needs confirming
  against gov.uk before anything reads it.
- **No never-allowable list exists.** He drew a blank: "Cant think of any off the top of my head." His
  governing test — wholly and exclusively for business purposes — is enough for a human applying
  judgement and is *not machine-checkable*. A classifier can check "a parking fine is never allowable";
  it cannot check "wholly and exclusively."

## Design

### 1. A pure library, no transport — `lib/expense-categorise/`

Follow the `lib/statement-parse/` precedent exactly: prompt contract, strict response validation, pure
domain logic. **No route, table, feature flag, or transport.** That separation is why parse could land
before Anthropic was cleared as a sub-processor, and it is why this can land now.

Input is `readonly Reconciled<ParsedBankStatement>[]`. The `Reconciled<T>` brand from
[lib/statement-parse/types.ts](../../../lib/statement-parse/types.ts) means handing this library raw
parse output is a **compile error**, not a convention someone has to remember.

Only money-out lines are expense candidates. Money-in is income and is not this step's concern — and
per `ParsedBankTransaction`, in and out are separate unsigned fields precisely so nothing downstream
guesses a sign convention.

### 2. The taxonomy as signed-off config — `config/expense-categories.ts`

The nine categories, Aaron's per-category rules as data, and a deny list, behind
`EXPENSE_TAXONOMY_SIGNED_OFF` defaulting to **false** — the same sign-off-gate pattern as
`RATES_SIGNED_OFF` in [config/trade-rates.ts](../../../config/trade-rates.ts) (now `true`, having been
signed off) and `BANK_FEED_ENABLED` in [config/bank-feed.ts](../../../config/bank-feed.ts) (still
`false`). The pattern is what we are copying, not either current value: a regulated figure sits behind a
named constant that starts closed and is flipped only as a deliberate, reviewable act.

Each category records: its id, display label, Aaron's allowability rule in his own words, whether it
needs customer apportionment, and whether it is calculable by us at all (`use of home` is not).

**This config, rendered, is the reference document owed to Aaron** — promised in the 30 Jul email
("I'll turn it into the configuration and send it back to you as a clean reference document for
sign-off"). There is no separate write-up to keep in sync.

The deny list ships **present but empty**, because Aaron could not name one. A test fails if the deny
list is empty while `EXPENSE_TAXONOMY_SIGNED_OFF` is true: you cannot sign off a backstop that does not
exist. This mirrors how `test/subprocessors-gate.test.ts` forces a `planned` vendor to `active` when a
transport lands — the gate is a mechanism, not a reminder.

### 3. Three stages; one calls a model

**Stage A — normalise and group (pure, no model).** Strip dates, card suffixes, and reference numbers
from each narrative to yield a merchant key; group money-out lines by that key. A year of bank data
hits the same merchants repeatedly, and grouping does three things at once: it cuts model cost, it
guarantees identical narratives receive identical categories (inconsistency here produces
*contradictory questions*, which reads as broken), and it matches Aaron's apportionment model — "Shell
is 80% business" is naturally a per-merchant answer, not a per-transaction one.

Grouping never merges across proposed categories, and every original line is retained with its group so
the backup pack can show the evidence per transaction.

**Stage B — classify (one model call per batch of groups).** Returns a proposed category, a confidence
band, and a short reason per group.

Note the unit changed from the original brief. Master Build Brief §9 and the task note say "batch 20–50
**transactions**"; after Stage A the unit is **merchant groups**, so a batch of 20–50 groups covers far
more than 20–50 transactions. This is the intended consequence of grouping, not a deviation to
reconcile — but it means batch-size figures carried over from the brief describe a different quantity.

**Stage C — assemble proposals.** Per-group proposal plus per-line records, tagged with the source
document.

### 4. Prompt contract — mirroring `protocol.ts`

Provider-neutral and pure: no network, no secrets, no `server-only`, so tests and a future route can
all import it.

**Taxonomy and rules go in the stable prefix; the merchant batch goes after the cache breakpoint.**
Many batches then reuse one cached prefix. Claude Opus 5's minimum cacheable prefix is 512 tokens
(halved from 1024 on Opus 4.8), which the taxonomy plus rules comfortably exceeds.

Two traps carried forward from parse:

- **Money stays integer pence.** Reintroducing float money silently forces a tolerance onto an equality
  check, and a tolerance is what lets a genuinely-missing figure through.
- **Never tell the model what a downstream check verifies.** The reconciliation-leak lesson generalises:
  a model told the rule will satisfy the rule. `RECONCILIATION_LEAK_MARKERS` exists because that failure
  looks exactly like success.

**One deliberate departure from parse: use structured outputs** (`output_config.format` with a
`json_schema`) instead of parse's hand-rolled `extractJsonObject` + zod. The API then enforces the
schema and the model retries on mismatch, which is strictly stronger than tolerating prose and hoping.
Our schema is flat — no recursion, no numeric constraints — so none of the structured-output schema
limitations bite.

**Do not carry `PARSE_TEMPERATURE` forward.** Sampling parameters were removed on current models:
`temperature` returns a **400** on Claude Opus 5, Opus 4.8/4.7 and Fable 5. See "Defect found in the
shipped parse library" below.

### 5. Confidence orders the asking; it never gates claiming

Aaron's position and the existing task note conflicted — the note said "auto-assign confident ones",
his reply says bank-derived categories get confirmed regardless. His reading wins.

So confidence selects **presentation only**:

| Band | Treatment |
| --- | --- |
| High | Grouped into one bulk "these all look right?" sweep |
| Medium / low | Individual plain-language question |
| Deny-list hit, or unplaceable | Never claimable; always asked |

A deny-list hit overrides model confidence entirely.

**Make it structural, not disciplinary.** This library emits `Proposal` values; only the live-questions
step can produce `Confirmed`; recompute accepts only `Confirmed`. Auto-claiming an unconfirmed category
becomes a **compile error** — the same instinct as `Reconciled<T>`, and the same reason: make the unsafe
path unrepresentable rather than merely discouraged. The categoriser is a proposal engine; the customer
is the authority.

There is deliberately no `claimed` state anywhere in this library's output types.

### 6. Error handling

- Unreconciled input — unrepresentable (the brand).
- Model returns a category not in the config — validation failure; the group becomes unplaceable and is
  asked about. Never coerced to `other`, which would be a silent claim.
- A group the model cannot place — asked, not claimed. Aaron's confirmed default.
- Deny-list hit — never claimable regardless of confidence.

### 7. Tests

- Hand-computed unit tests for normalisation and grouping, matching the engine-test convention.
- Prompt tests asserting the leak markers are absent, and that the prompt's taxonomy is generated from
  `config/expense-categories.ts` so drift fails CI rather than diverging quietly.
- The sign-off gate test (deny list non-empty when the flag is true).
- Adversarial fixtures: a parking fine (must never be claimable once the deny list lands), a supermarket
  shop (ambiguous — must be asked), `TFL TRAVEL` (travel, grey area, confirm), and `SHELL 1234` vs
  `SHELL 5678` (must group to one merchant).

## Two risks recorded, not hidden

**Materials can double-count.** `ParsedCisStatement` carries `materialsPence`, and the same materials
also appear as bank spend at a builders' merchant. Categorising both and summing over-claims — the exact
over-claim direction the conservative principle exists to prevent. The guard belongs in recompute, but
the design anticipates it: every proposal is tagged with its source document so recompute can see the
overlap. Not fixed here; must not be forgotten.

**Defect found in the shipped parse library.** [lib/statement-parse/protocol.ts](../../../lib/statement-parse/protocol.ts)
exports `PARSE_TEMPERATURE = 0`. Sampling parameters (`temperature`, `top_p`, `top_k`) are **removed**
on Claude Opus 5, Opus 4.8/4.7 and Fable 5 — a request carrying one returns a 400. So the moment the
parse transport is wired against a current model and passes that constant through, **every parse request
fails**. The doc comment above it is also now moot: it argues carefully that temperature 0 is not
determinism and the gate is the guarantee, which remains true, but the operative fact is that the
parameter is now rejected outright. Fix belongs on the parse task; recorded here because this design
deliberately does not copy the pattern.

Related and reassuring: the ZDR posture recommended on the parse task is compatible with Claude Opus 5.
Fable 5 is the model that requires 30-day retention and 400s under zero data retention.

## Blast radius

Nothing. This is a new pure library plus a new config file, imported by nothing on merge — the same
shape as PR #194. No customer surface changes, no migration, no flag flip. `EXPENSE_TAXONOMY_SIGNED_OFF`
stays false, so even once something does import it, no figure reaches a return until Aaron signs off.

## Out of scope

- **Apportionment arithmetic** — motor and phone private-use percentages, and use of home. Aaron will
  not calculate the last one; the customer supplies the figures. Lives in the live-questions flow.
- **Mileage vs actual motor costs**, and the method lock across tax years. Customer's decision, recorded
  and carried forward; live-questions flow.
- **The box-20 total** and any recompute of tax or Class 4 NIC. Recompute step.
- **The never-allowable list's contents** — blocked on Aaron. The mechanism ships; the list does not.
- **The use-of-home rate** — blocked on Aaron, and on sourcing HMRC's banded monthly figures from gov.uk.
- **Transport, route, table, feature flag** — deliberately absent, as with parse.
- **CIS statement categorisation.** Bank statements only. CIS statements carry income and deductions,
  with materials the one overlap, handled as a double-count guard downstream.
