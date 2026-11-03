# Bank statements without printed endpoint balances

Status: approved by Gabriel on 3 November 2026 subject to his explicit correction:
verification must be automated, with no required staff check per document.
This revision replaces the rejected staff-review mechanism. Fresh independent
builder review reported "nothing important left"; no operational permission is sought again.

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

**Approved policy correction:** the system verifies source rows and running-balance
arithmetic automatically, then proceeds to categorisation. There is no routine
staff approval, attestation or manual release step. Unverifiable documents remain
explicitly unsupported or failed; the application does not silently substitute
human work for an automated pipeline. Customer expense confirmation is unchanged.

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
  document/attempt IDs in its adapter. The new verification must retain those identities.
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
3. **Selected: distinct running-balance validation with automated source verification.** Exact
   arithmetic checks the internal sequence; automated source verification addresses its unverified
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
  automated source verification explicitly verifies GBP. New parses retain the validated currency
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
automated source verification described below.

## Automated source verification and persistence

The new path is initially supported for text-based PDFs with unambiguous table
geometry. Reuse the installed `@libpdf/core` 0.4.2 page text/character bounding-box
API; no new external processor, second LLM, or bank-name detection is required.
This local verifier receives canonical PDF bytes and the completed saved parse.
Verify the bytes against the canonical SHA-256 before inspecting their content.

Source extraction must be independent of the model's transaction count and row
boundaries. Discover table headers/column positions from printed text and process
every physical PDF page in source order. General header vocabularies and documented
column geometry are supported layout cues; institution names are not dispatch keys.
Never search only for the rows the model already supplied: that would miss omitted
rows. Never ask the model which lines to ignore or how to pass the checks.

The verifier must:

1. Enumerate every physical page and identify its table/continuation region from
   source text and geometry. Validate any printed page i-of-N sequence and displayed
   period. A missing/repeated numbered page, unexplained table region, unreadable
   numeric/date cell, garbled encoding, ambiguous column or unrecognised monetary
   row refuses automatic acceptance. Headerless continuation is allowed only with
   a proven consistent column map. Explicitly recognised non-transaction footers,
   identity text and information pages do not become payments.
2. Independently enumerate posted rows, their date, narrative/reference continuation,
   money-in/out direction, amount and printed running balance. Require exact ordered
   one-to-one agreement with the saved extraction after narrowly defined whitespace,
   line-wrap and date-format normalisation. No amount rounding, fuzzy merchant match,
   row dropping, arbitrary sort or multiset matching. Source row count is computed
   before consulting the model's rows. This comparison includes the earliest row.
3. Verify GBP, source period and account grouping from printed source evidence.
   If the source cannot establish the period, use no guessed first/last transaction
   dates. Account identity must agree with the canonical upload group and any known
   source identity; absent/ambiguous identity must not merge distinct accounts.
4. Classify endpoint provenance from labels/position independently of the model.
   A first/last transaction running balance is not a separate printed endpoint.
   An old non-null endpoint may be retained as historical model evidence but never
   used to certify independent endpoint reconciliation without source support.
   A value contradicting a genuinely printed endpoint or the sequence refuses.

The supplied PDF is the evidence boundary. These checks verify all rows/pages in
that file and check printed completeness cues; they cannot prove that the customer
included every bank document or that the source file itself is authentic. Do not
claim either. Existing partial-period coverage remains visible. A PDF with no
printed page-count cue may still pass if all its physical pages and transaction
regions are unambiguously enumerated; report that no external page-count assertion
was available rather than inventing one.

Image-only, ambiguous mixed image/text tables, unresolved font decoding, unsupported
geometry and uncertain source extraction are explicit safe rejections for this
new path. Existing full-reconciliation behaviour for scans stays unchanged. No
per-document manual workflow is substituted, and an automated OCR service is not
silently added. Unsupported cases can inform later general improvements using
synthetic fixtures. Ship only the verified layouts and verify the authorised
customer's actual result before claiming that customer is unblocked.

Persist append-only `bank_running_balance_validations` with `verified` or `rejected`
outcome, exact source hash, physical page and source-row counts, source cue presence,
extraction/validator versions, ordered row digest, canonical document/attempt IDs,
parse digest, bank recovery generation, batch manifest digest and reason codes.
Store amounts/narratives only in the existing protected parse evidence; audit and
operational logs contain IDs, hashes, counts and reasons, not raw source text.
There is no admin approval table or approval actor. Use an explicitly identified
system event for automatic verification, not a fabricated human audit action.

The service recomputes eligibility; a private service-role RPC atomically binds its
result to the current immutable attempt/document/manifest snapshot. The client
cannot submit a successful verdict or substitute figures. Read/mutation paths
check snapshot equality and current validator version. Follow established batch,
admission and fingerprint lock ordering with nonblocking contention handling.
A terminal request must have a durable parse result before verification starts;
an in-flight parse may not be accepted underneath it. Holds, uncertain requests,
superseded files and authorised/paid returns keep their existing protections.

A changed attempt (including a parsed-null failure), replacement/removal, manifest,
recovery generation or validator version invalidates previous verification. Retain
history. Every use rechecks snapshot validity and arithmetic; failed evidence reads
fail closed. Idempotency uses the exact snapshot and verifier version, so duplicate
pipeline deliveries do not re-run or duplicate the same successful verification.

Versioned deterministic computation is local and bounded by existing upload byte
limits plus explicit page/character/row limits established in implementation tests.
CPU/time/resource exhaustion yields a durable technical rejection, never partial
success. Verify Cloudflare runtime behaviour, not only Node tests. No dependency
or external service is added without evidence that the existing library is
insufficient; such a change must return through design review.

Persist an expiring verification attempt before expensive PDF work. A terminated
Worker cannot record its own failure: the normal resume/sweep path expires that
attempt. Allow at most two local executions per identical input/version snapshot
for transient infrastructure failure or expiry; after that, persist a terminal
technical rejection. Deterministic source rejection is terminal on the first
execution. These are local verification attempts, never AI retries. Use the
existing 15 MB file cap; the initial verifier additionally caps 200 pages,
1,000,000 extracted characters and 10,000 rows. Resource limits are versioned
technical support boundaries, not financial tolerances.

## Types, grouping and downstream use

Keep `Reconciled<T>` reserved for current full reconciliation. Introduce a distinct
branded `SourceVerifiedRunningBalanceStatement`, minted only after the pure assessment
and current durable automatic source verification both pass. Bank candidate construction accepts
the explicit union of these two usable types; raw/candidate parses remain compile
errors. Card and CIS signatures and algorithms stay unchanged.

Use one shared bank status projection for all readers:

- Full reconciliation: existing ready status.
- Running checks passed, verification missing/stale: `source_verification_pending`,
  a local processing step, not a reason to re-send the PDF to AI or auto-reupload.
- Running checks plus current automated source verification: `running_balances_verified`, usable
  for categorisation, explicitly not full reconciliation.
- Arithmetic or other evidence failure: existing rejection behaviour with a
  precise reason. Unavailable evidence reads never become an empty success.

Update `getParsedStatementsForBatch`, bank `summarizeParsedFiles`, grouping,
`candidateLinesFromBank`, pipeline decisions, admin summaries, corpus results,
customer progress, case proposals, recompute and Questions readiness together.
Do not widen the generic CIS/card summariser just to accommodate the bank path.
Keep existing holds and family isolation intact.

The parse ledger's old `failed/missing_balances` attempt stays immutable. Store
the new automatic validation separately and show the current assessment alongside
the historical result. No fake reconciled parse attempt or model call is written.
Already-saved eligible parses can be verified locally without re-parsing or re-pinning.

### Multiple statements and partial coverage

Create a bank-only grouping assessment over the usable union. Preserve existing
period ordering, overlap/duplicate safeguards and account separation. For two
touching periods, check the join against the actual available evidence:

- Use the existing printed endpoint equality for two full statements.
- Where the next document has no opening endpoint, check the previous document's
  last verified balance plus the next earliest movement against the next earliest
  running balance. This is a cross-document movement check, not a printed opening.
- A prior running statement contributes its final printed transaction balance
  only after automated source verification establishes its complete displayed period. Prefer a
  genuine closing endpoint when available and require agreement if both exist.
- Fail on a contradictory or uncheckable touching boundary. For a genuine date
  gap, retain current partial-coverage disclosure and do not invent a bridge.

Retain conservative overlap handling; do not add a heuristic transaction deduper.
Automated source verification cannot authorise overlap. Every applicable consumer receives the
validation mode and coverage information, not only a generic success boolean.

After automatic verification, normal categorisation creates proposals, and ordinary customer
questions determine allowed claims. If verification becomes stale, affected proposals
must not feed Questions/recompute even if their stored rows still exist. Ensure
proposal reuse, task completion, payment readiness and frozen return behaviour
all use the same current evidence assessment. A held file is excluded, not verified.

## UI and processing behaviour

Use existing progress/admin components. Show "Checking statement against source"
while verification runs and "Running balances verified" after success. Never call
that full reconciliation. Failed verification gives its actionable reason; it does
not say "awaiting staff approval" or ask for endpoint pages the format never had.
No approval button, checkbox, admin note or manual-release route is introduced.

Add a bounded local verification stage to the existing automatic pipeline after a
running-balance candidate is parsed and durably saved, before categorisation. It
performs no model request and uses the existing canonical ownership/storage path.
Once validation is committed, normal categorisation proceeds automatically under
existing claim, admission and cost protections. Both queue and legacy HTTP runners
must handle this stage and record completion without retry loops or model resends.

Missing/stale verification schedules a fresh local check for the current snapshot.
Deterministic rejections are terminal for that snapshot; transient storage errors
use bounded infrastructure retry, never an unbounded every-minute retry. A changed
input/version is a new snapshot. Customer automatic reupload must not run for a
pending local verification. Prompt recovery must refuse currently usable verified
bank evidence just as it refuses fully reconciled evidence.

Existing eligible parses may be re-evaluated through the governed admin retry/
resume UI, which schedules the same automatic stage rather than approving evidence.
The source verification and subsequent categorisation need no per-file staff action.
Keep Questions' unrelated gates, including CIS, and never manufacture a customer
journey visit during admin validation. No WhatsApp or SMS sends.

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
spending. Automatic source verification is a distinct scenario step, not an implicit success.

Negative coverage: wrong interior amount or balance; missing running anchor;
ambiguous order; one-row document; unreadable row; non-GBP; invalid/out-of-period
dates; overlap/duplicate documents; contradictory endpoint; bad touching boundary;
missing page/row; corrupted earliest movement; absent/stale verification; evidence write failure.
The last two document errors may pass internal arithmetic and must remain blocked
by the independent source-row comparison. Tests explicitly demonstrate that limitation.

Extend the existing corpus engine to report `source_verification_pending`,
`running_balances_verified` and full reconciliation separately. It must exercise
the same validation and grouping functions and record the exact source verification evidence. The corpus must run the real local
verifier on the fixture PDF; expected JSON or injected approval flags cannot stand
in for source verification. Test-run evidence cannot authorise live documents. A successful
extraction is never counted as successful categorisation.

Run the complete 22 current fixtures plus every new scenario live in staging;
inspect per-document actuals, PDF hashes, counts and proposals. Separately exercise
the automatic live pipeline on a wholly synthetic staging non-test case, including
normal categorisation and verification invalidation, without any per-document
admin approval. Test that an operator never needs to intervene on supported input.

Use regression tests for currency/identity persistence, orientation, boundary
errors, anti-retry behaviour, stale proposal use and all status consumers. Execute
real PostgreSQL races against concurrent parse attempts, admission/recovery,
replacement/removal and payment/authorisation. Verify no successful stale verification
or stale candidate use can cross those boundaries. Run full tests, lint, typecheck,
build and Worker preview; visually inspect new PDFs and Edge desktop/mobile states.

## Rollout and recovery

Add a default-closed `BANK_RUNNING_BALANCE_VALIDATION_ENABLED` runtime flag governing
automatic verification and candidate acceptance. With it off, old behaviour remains and
no running-balance-only transactions can enter new claims. Flag rollback after a claim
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

For the authorised customer, trigger the existing latest attempts through the
governed UI after rollout, then let source verification and categorisation run
automatically. Inspect the durable per-document verdicts. If the source layout is
not supported, report the exact reason rather than promising acceptance or asking
for routine staff checks. Report bank readiness and the separate CIS/Questions
state honestly. No direct production SQL writes, messaging or invented evidence.

## Builder discretion and acceptance

Builder chooses internal module splitting and exact component composition within
existing conventions. Evidence semantics, automated source verification, immutable snapshot
binding, no invented endpoints, no retry side effects and explicit validation
modes are not discretionary. Keep this a general bank-layout feature.

Success means supported running-balance documents become usable after automated source
verification, corrupt or incomplete evidence stays blocked, the original 22 fixtures
retain full reconciliation, and no reader turns a weaker or stale result into an
unqualified reconciled claim. Synthetic coverage is evidence for tested layouts,
not a promise of universal bank-format compatibility.

## Technical sources

The installed library exposes page/line/character geometry through `PDFPage.extractText`.
Its documented limitations include image-only pages and missing font maps; those
are reasons to refuse this path, not to silently accept partial extracted text.
See [LibPDF text extraction](https://github.com/libpdf-js/core/blob/main/content/docs/guides/text-extraction.mdx).
The source verifier is a new application algorithm; the library alone does not
provide a bank-table completeness guarantee. Its supported geometry must be proven
with fixtures and the Worker runtime before deployment.
