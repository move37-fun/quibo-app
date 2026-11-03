# Bank statements without printed endpoint balances

Status: builder-reviewed design, awaiting Gabriel's approval. Independent fresh
builder review on 3 November 2026 reported "nothing important left".

## Intent and decisions

Accept usable bank documents that have transaction-level running balances but no
printed opening or closing statement balance. Preserve the difference between
full statement reconciliation and checking the supplied transaction sequence.
Do not invent endpoint balances, label a partial check as full reconciliation, or
make a customer replace a document merely because its format omits endpoints.

Gabriel selected the separate running-balance validation approach on 3 November
2026 ("Go ahead"). Implementation, PRs, staging validation and production rollout
remain authorised subject to the design/review and release gates already agreed.
This document specifies the new evidence policy; it does not request those
operational permissions again.

**New policy proposed for approval:** running-balance arithmetic alone produces
a review candidate. Before its transactions enter categorisation, an admin must
verify the source document's completeness, the earliest transaction, and the
printed balance evidence. This is a builder recommendation, not an approval
already given by Gabriel. Customer expense confirmation still happens separately.

## Evidence and current behaviour

- Production bank prompt v5 is already published. The two relevant saved parses
  contain 191 and 70 transactions, each with a running balance. Reading each list
  in reverse order gives 190/190 and 69/69 matching adjacent movements. These are
  observations about saved model output, not independent checks against the PDFs.
- Gabriel confirms the documents have neither printed endpoint. The saved parses
  nevertheless contain a closing balance. That field cannot be cited as proof
  of a printed statement endpoint without source verification.
- `reconcileBankStatement` requires opening and closing balances, checks exact
  integer-pence movement and any printed running anchors, and alone constructs
  `Reconciled<ParsedBankStatement>`. Keep that contract intact.
- `summarizeFiles` re-derives validation from stored attempts; it does not trust
  stored `outcome`. `getParsedStatementsForBatch` currently discards canonical
  document/attempt IDs in its adapter. The new review must retain those identities.
- `assessBatchForGrouping` feeds parsing, admin review, categorisation, customer
  proposals and automatic scheduling. Bank date gaps are already allowed with
  partial-coverage disclosure; overlap and inconsistent adjacent balances fail.
- Current Questions readiness also requires usable CIS evidence. Bank validation
  does not remove that separate requirement. No CIS evidence is currently present
  for the customer whose recovery prompted this change.

## Approaches considered

1. Continue requiring endpoint-bearing replacements. Lowest implementation cost,
   but excludes legitimate documents and does not meet the chosen outcome.
2. Derive endpoints and call the existing reconciliation gate. Smaller change,
   but an opening derived from the first transaction cannot independently verify
   that transaction. Relabelling derived values as printed evidence is rejected.
3. **Selected: distinct running-balance validation with source review.** Exact
   arithmetic checks the internal sequence; source review addresses its unverified
   boundary and document coverage. More work across status consumers, but preserves
   honest evidence and allows the supplied documents to be used.

No bank-name special cases, balance tolerance, automatic retries, real customer
fixtures, external bank feeds or new tax assumptions are in scope.

## Validation contract

Add a pure bank-specific assessment alongside, not inside, the full reconciliation
function. It returns `fully_reconciled`, `running_balance_candidate`, or `rejected`.
The full reconciler runs first and retains all current rules. A failed full
reconciliation may become a candidate only when at least one printed endpoint is
unavailable and there is no contradictory evidence or declared unreadable row.
Both endpoints present with a mismatch is never rescued by this path.

A candidate requires:

- A canonical bank parse, exact safe integer-pence amounts, valid dates and exactly
  one payment direction per row. Revalidate stored JSON at the boundary; do not
  cast arbitrary JSON into an eligible statement. Explicit non-GBP evidence is
  ineligible. The old normaliser did not persist its currency result: older saved
  numeric evidence may be assessed as a candidate, but cannot become usable until
  source review explicitly verifies GBP. New parses retain the validated currency
  without changing the model response schema. Unknown currency never defaults to GBP.
- At least two posted transactions and a running balance on every transaction.
  Sparse anchors, zero/one-row documents and unreadable rows remain rejected.
- Exactly one supported chronological interpretation: printed order or its whole
  reversal, with dates nondecreasing in chronological order. Do not sort arbitrary
  rows, search same-day permutations or change the saved order to manufacture a
  match. If both distinct orders satisfy the rules, require a corrected parse.
- In chronological order, for every row after the first:
  `previousRunningBalance + moneyIn - moneyOut === runningBalance`.
  No tolerance and no omission of an inconvenient row.
- Any available endpoint must be consistent with the sequence. A present opening
  must check the first movement; a present closing must equal the final running
  balance. Such agreement does not prove the model transcribed a genuine endpoint.
- Readable period dates containing all transaction dates. This path does not infer
  statement coverage from first/last transaction dates: zero-transaction days exist.

Candidate evidence records validator version, order, row/checked-edge counts,
earliest row index and whether that row has independent arithmetic evidence. The
computed result never fills missing `openingBalancePence`/`closingBalancePence`.

### Evidence the arithmetic cannot supply

The earliest transaction has no previous running balance when the opening is
absent. A cropped first/last page, or omitted transactions with net-zero movement,
can also escape arithmetic checks. Therefore a candidate is not yet usable for
categorisation or a claim. A second AI extraction is not a substitute for the
source review described below.

## Source review and persistence

Use the existing authenticated bank batch review and audited source-file viewer.
Expose the running-balance candidate even while ordinary categorisation is blocked.
Show the saved transactions with printed indices, canonical document identity,
the proposed chronological order, first/last rows and the exact unresolved checks.

An admin reviews the source and explicitly records for each candidate:

1. The supplied file is a complete statement/export for its displayed period;
   all supplied pages, continuation rows and page/table row counts agree with the
   extraction. Page numbers alone are not sufficient. If completeness cannot be
   established, leave it blocked and describe the missing evidence.
2. The earliest transaction's date, narrative, direction, amount and post-transaction
   balance match the source. A matching sequence cannot certify this row by itself.
3. Running balances are actually printed per transaction and their chronology
   matches the source. Identify the provenance of any claimed endpoint. A latest
   transaction balance must not be presented as a separately printed endpoint.
4. GBP is the currency of every payment and balance column; the account identity
   and period agree with the upload's existing account group.
   A last-four collision alone is not a proof of account ownership or continuity.

A required note summarises the evidence checked. No control lets an admin override
arithmetic, currency, unreadable rows, overlaps or an inconsistent boundary. No
balance editing or synthetic balance entry is introduced.

Persist an append-only `bank_running_balance_reviews` record and
`bank_running_balance_reviewed` admin audit event atomically through a private
service-role RPC. Store the exact batch manifest, canonical IDs/SHA-256 hashes,
latest attempt IDs, parse-content digest, bank recovery generation, validator
version, per-document order/period/confirmation evidence, actor and time.
The confirmation body supplies the reviewed snapshot and confirmations, not a
client-chosen actor, successful verdict or replacement financial values.

The route re-reads/recomputes candidate eligibility on the server. The RPC locks
and compares the immutable attempt and current document manifest against that
snapshot, verifies the admin profile and audit insert, and fails atomically if
anything changed. Use the established admission, batch and fingerprint lock
protocol with nonblocking contention handling. Refuse active execution/claims,
uncertain requests, unresolved holds/unused permits, superseded batches, and
authorised or paid returns. A request must have a terminal durable result before
review can authorise its use. Double clicks are idempotent, not duplicate approvals.

A new attempt (even a parsed-null failure), replacement/removal, changed manifest,
changed recovery generation or validator version makes the old review inapplicable.
Do not delete it. Reads recompute arithmetic and match the snapshot before minting
the usable type. Read failures fail closed. Existing customer reads remain compatible
before the additive migration; the feature flag stays closed until it is deployed.

Previously saved endpoint mistakes are not silently edited. The review records
whether a present saved endpoint is genuinely printed or only agrees with a row.
The running-balance result remains a separate result even when that saved field
is numerically equal to the last row. A contradictory saved endpoint is rejected
and requires corrected parse evidence, not an approval checkbox.

## Types, grouping and downstream use

Keep `Reconciled<T>` reserved for current full reconciliation. Introduce a distinct
branded `ReviewedRunningBalanceStatement`, minted only after the pure assessment
and current durable source review both pass. Bank candidate construction accepts
the explicit union of these two usable types; raw/candidate parses remain compile
errors. Card and CIS signatures and algorithms stay unchanged.

Use one shared bank status projection for all readers:

- Full reconciliation: existing ready status.
- Running checks passed, review missing/stale: `needs_source_review`, terminal
  waiting state, not a parse failure eligible for automatic re-upload.
- Running checks plus current source review: `running_balances_reviewed`, usable
  for categorisation, explicitly not full reconciliation.
- Arithmetic or other evidence failure: existing rejection behaviour with a
  precise reason. Unavailable evidence reads never become an empty success.

Update `getParsedStatementsForBatch`, bank `summarizeParsedFiles`, grouping,
`candidateLinesFromBank`, pipeline decisions, admin summaries, corpus results,
customer progress, case proposals, recompute and Questions readiness together.
Do not widen the generic CIS/card summariser just to accommodate the bank path.
Keep existing holds and family isolation intact.

The parse ledger's old `failed/missing_balances` attempt stays immutable. Store
the new reviewed validation separately and show the current assessment alongside
the historical result. No fake reconciled parse attempt or model call is written.
Already-saved eligible parses can reach review without re-parsing or re-pinning.

### Multiple statements and partial coverage

Create a bank-only grouping assessment over the usable union. Preserve existing
period ordering, overlap/duplicate safeguards and account separation. For two
touching periods, check the join against the actual available evidence:

- Use the existing printed endpoint equality for two full statements.
- Where the next document has no opening endpoint, check the previous document's
  last verified balance plus the next earliest movement against the next earliest
  running balance. This is a cross-document movement check, not a printed opening.
- A prior running statement contributes its final printed transaction balance
  only after source review establishes its complete displayed period. Prefer a
  genuine closing endpoint when available and require agreement if both exist.
- Fail on a contradictory or uncheckable touching boundary. For a genuine date
  gap, retain current partial-coverage disclosure and do not invent a bridge.

Retain conservative overlap handling; do not add a heuristic transaction deduper.
Source review cannot authorise overlap. Every applicable consumer receives the
validation mode and coverage information, not only a generic success boolean.

After review, normal categorisation creates proposals, and ordinary customer
questions determine allowed claims. If review becomes stale, affected proposals
must not feed Questions/recompute even if their stored rows still exist. Ensure
proposal reuse, task completion, payment readiness and frozen return behaviour
all use the same current evidence assessment. A held file is excluded, not reviewed.

## UI and processing behaviour

Use existing admin components and source-viewing actions. Text distinguishes
"Running balances checked; source review needed" from "Running balances checked
and source reviewed". Never display these documents as fully reconciled.
The customer sees a clear pending-review state, then normal document readiness
with the validation/coverage distinction available. They are not told to upload
missing endpoint pages when their complete document intentionally has none.

No automatic model re-send, remove/re-upload or retry allowance is triggered by
`needs_source_review`. Review itself sends no model request and no customer message.
After successful review the existing pipeline may be resumed explicitly through
the UI; its normal claims/admission limits still apply. Prompt recovery must
refuse a batch with currently usable reviewed evidence, just as it refuses full
reconciliation, so it cannot invalidate evidence underneath categorisation.

Questions remains gated on all other required evidence, including CIS. Do not
record a customer journey visit while performing admin verification.

## Fixtures and validation

Retain the 22 current 2026/27 bank PDFs and their existing full-reconciliation
expectations. Add a permanent `12-running-balance-statements` group. Every page
uses fictional identity/account/merchant details and the conspicuous exact
`SYNTHETIC TEST DOCUMENT / NOT A REAL BANK STATEMENT` marking. No customer PDFs,
transcriptions or financial amounts become fixtures.

Positive coverage: ascending and descending multi-page statements without either
endpoint; same-day rows whose printed order is unambiguous; negative balances;
one available endpoint; a touching pair checked across documents; a genuine date
gap with visible partial coverage. Include both income and categorisable/non-allowable
spending. Review evidence is a distinct scenario step, not an implicit success.

Negative coverage: wrong interior amount or balance; missing running anchor;
ambiguous order; one-row document; unreadable row; non-GBP; invalid/out-of-period
dates; overlap/duplicate documents; contradictory endpoint; bad touching boundary;
missing page/row; corrupted earliest movement; absent/stale review; audit failure.
The last two document errors may pass internal arithmetic and must remain blocked
by the source-review requirement. Tests explicitly demonstrate that limitation.

Extend the existing corpus engine to report `needs_source_review`,
`running_balances_reviewed` and full reconciliation separately. It must exercise
the same validation and grouping functions and record the exact review evidence.
Synthetic test-only review input is scoped to an explicitly test run and cannot
authorise a live document or be accepted through a customer API. A successful
extraction is never counted as successful categorisation.

Run the complete 22 current fixtures plus every new scenario live in staging;
inspect per-document actuals, PDF hashes, counts and proposals. Separately exercise
the actual source-review UI on a wholly synthetic staging non-test case, including
normal categorisation and review invalidation. The test harness cannot replace
that live authorisation-path check.

Use regression tests for currency/identity persistence, orientation, boundary
errors, anti-retry behaviour, stale proposal use and all status consumers. Execute
real PostgreSQL races against concurrent parse attempts, admission/recovery,
replacement/removal and payment/authorisation. Verify no successful stale approval
or stale candidate use can cross those boundaries. Run full tests, lint, typecheck,
build and Worker preview; visually inspect new PDFs and Edge desktop/mobile states.

## Rollout and recovery

Add a default-closed `BANK_RUNNING_BALANCE_REVIEW_ENABLED` runtime flag governing
candidate acceptance and review controls. With it off, old behaviour remains and
no reviewed-only transactions can enter new claims. Flag rollback after a claim
is frozen preserves the frozen paid/authorised artefact; editable cases fail closed.

Apply the additive migration, deploy code closed, then enable in staging after
schema/compatibility checks. Complete corpus, UI and concurrency gates before a
reviewed production deployment through GitHub Actions and its environment gate.
Do not alter production SQL through the read-only connector.

No parser prompt change is required merely to assess existing running balances.
If source checks or fixtures reveal an endpoint-provenance transcription defect,
address it in the same governed prompt-testing workflow: validate against the full
corpus and publish only through production AI Testing. Never repin or re-send a
customer document as an incidental effect of validation.

For the authorised customer, review the existing latest attempts through the
governed UI only after rollout. Verify actual source evidence before attesting;
if it cannot be established, report the specific outstanding check. When both
documents are eligible and reviewed, categorise through the normal UI and inspect
durable results. Report bank readiness and the separate CIS/Questions state
honestly. No WhatsApp/SMS, automatic uploads or invented CIS evidence.

## Builder discretion and acceptance

Builder chooses internal module splitting and exact component composition within
existing conventions. Evidence semantics, review requirements, immutable snapshot
binding, no invented endpoints, no retry side effects and explicit validation
modes are not discretionary. Keep this a general bank-layout feature.

Success means supported running-balance documents become usable after source
review, corrupt or incomplete evidence stays blocked, the original 22 fixtures
retain full reconciliation, and no reader turns a weaker or stale result into an
unqualified reconciled claim. Synthetic coverage is evidence for tested layouts,
not a promise of universal bank-format compatibility.
