# Automatic Running-Balance Validation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement task-by-task. Execution is native in the existing isolated worktree, with a fresh final code review.

**Goal:** Automatically verify and categorise supported endpoint-free bank PDFs without routine staff intervention.

**Architecture:** A deterministic source extractor independently enumerates PDF transaction rows. Exact comparison with the AI parse and running-balance arithmetic produce a separately branded usable statement. Durable versioned evidence and bounded local execution protect retries, races and downstream consumers; full reconciliation remains unchanged.

**Tech Stack:** TypeScript, existing @libpdf/core 0.4.2, Zod, Vitest, PostgreSQL/Supabase, Next/OpenNext Cloudflare Workers, existing corpus engine.

**Spec:** `docs/superpowers/specs/2026-11-03-bank-running-balance-validation-design.md` (approved with Gabriel's correction requiring automation).

## Global Constraints

- No routine staff approval/attestation or manual source-review action.
- Preserve `Reconciled<T>`; never derive or overwrite missing printed endpoints.
- Exact integer-pence equality, no bank-name dispatch, no arbitrary row reordering.
- Retain 22 existing PDFs; new PDFs use 2026/27, GBP, fictional data and the exact every-page synthetic warning.
- Source verification is local; no new model request, processor or automatic AI resend.
- 15 MB PDF, 200 pages, 1,000,000 extracted characters, 10,000 source rows; at most two local attempts per snapshot/version after infrastructure failure/expiry.
- Unknown layout, ambiguous extraction and image-only tables safely reject this new path.
- Production uses GitHub Actions/environment gates and governed UI. No production SQL writes or customer messages.
- No dependency installation or update in the original checkout. It and the protected release worktree remain untouched.

## Review Focus

1. A text layer can be incomplete or disagree with visible table layout; unsupported extraction must never become a partial success.
2. Omitting an earliest or net-zero pair of transactions can preserve all running arithmetic; independent source enumeration must catch it.
3. A parse, removal or prompt recovery during validation/categorisation must make old evidence and proposals unusable.
4. A killed Worker cannot persist its own rejection; expired local attempts must terminate with bounded recovery and zero AI sends.
5. A new status can accidentally trigger automatic reupload or unlock Questions without CIS; every status consumer must retain those guards.

---

### Task 1: Pure running-balance assessment and independent PDF verification

**Files:** create `lib/statement-parse/running-balance.ts`, `running-balance.test.ts`, `bank-source.ts`, `bank-source.test.ts`; modify `types.ts`, `bank-statement.ts`, their tests; add synthetic fixture builder and first fixtures under `12-running-balance-statements`.

**Interfaces:**
- `assessRunningBalance(statement: ParsedBankStatement): RunningBalanceAssessment`, union of `{kind:'candidate', order:'forward'|'reverse', rowCount, checkedEdges, earliestRowIndex}` or `{kind:'rejected', reason}`. No usable brand yet.
- `verifyBankSource(bytes: Uint8Array, statement: ParsedBankStatement): Promise<BankSourceResult>`, `{kind:'verified', evidence: BankSourceEvidence}` or `{kind:'rejected', reason}`. Evidence includes version, page/row counts, cue presence, GBP, period, source account suffix when printed, and ordered source-row digest.
- `BankSourceEvidence` carries no raw financial/narrative logging payload. Source evidence only becomes trusted after canonical snapshot binding in Task 2.

- [ ] Write RED arithmetic tests: both directions, same-day order, negative balances, missing anchor, two valid orientations, out-of-period rows, contradictory endpoints and zero/one-row cases. Assert inputs/endpoints remain unchanged and full reconciliation still rejects absent endpoints.
- [ ] Implement the pure assessor with exact pence and stored-JSON validation. Keep the existing full reconciler unchanged; persist validated `statementCurrency: 'GBP'` on newly normalised parses, while legacy missing currency requires source proof.
- [ ] Write RED PDF tests using real fictional PDFs: separately discover all rows, compare dates/direction/amount/balance/narrative in order, detect omitted first row and net-zero pair, swapped rows, missed continuation lines, page-number gaps and unsupported image-only pages. Verify extraction independently of the supplied model row count.
- [ ] Implement source geometry: character-coordinate tokens, header-defined column maps for separate IN/OUT and signed Amount layouts, table rows/continuations across all physical pages, source period/currency/endpoint classification. Refuse ambiguity. Preserve narrative Type words while excluding a separate Type column, matching the existing contract.
- [ ] Enforce byte/page/character/row bounds and reject unclassified monetary regions or garbled extraction. Explicitly test supported continuation pages and informational pages.
- [ ] Run `vitest run lib/statement-parse/running-balance.test.ts lib/statement-parse/bank-source.test.ts lib/statement-parse/bank-statement.test.ts`, lint and inspect fixture renders/text. Commit only green code.

### Task 2: Durable source-verification lifecycle and current evidence

**Files:** create `lib/bank-statements/source-validation.ts`, `source-validation-store.ts`, tests, additive migration and SQL behavioural/race fixtures; modify `lib/documents/parse-store.ts`, `lib/bank-statements/parsed-store.ts`, `config/ai-parse.ts` or a dedicated `config/bank-source-validation.ts`, `lib/env.ts` and matching runtime bindings following existing flag patterns.

**Interfaces:**
- `BankValidationSnapshot`: batch/lead/document IDs, document SHA, latest attempt ID, parse digest, manifest digest, recovery generation, validator version and testRunId scope.
- `runBankSourceValidation({batchId,index,testRunId?}): Promise<{kind:'verified'|'rejected'|'busy'|'stale'|'unavailable',reason?:string}>` uses the canonical storage reader and Task 1.
- `getCurrentBankValidations(batchId,testRunId?): Promise<CurrentBankValidation[]|null>`; null means unavailable, never no evidence.
- `begin_bank_source_validation` / `finish_bank_source_validation` RPCs bind claims/results to immutable current snapshots. Durable records remain append-only; claim lifecycle may use the existing guarded update pattern.

- [ ] Write failing SQL tests for wrong hash/attempt/manifest/generation, non-bank, removed or superseded identity, uncertain request, unresolved holds, paid/authorised return, duplicate deliveries and cross-test/live scope.
- [ ] Implement private service-role RPCs with explicit public/anon/authenticated revokes, snapshot comparison under shared locks, system event provenance and before-work claim persistence. No client-submitted successful verdict is accepted by an API.
- [ ] Test and implement claim expiry: at most two local executions after transient failure or hard termination; deterministic rejection terminates immediately. Record a final technical rejection after exhaustion without an AI request.
- [ ] Expose canonical attempt IDs, schema evidence and file hashes in the existing adapter. Preserve holds/latest-parsed semantics for old full reconciliation; new running verification binds the exact latest attempt and invalidates even after parsed-null attempts.
- [ ] Add default-closed `BANK_RUNNING_BALANCE_VALIDATION_ENABLED`; old-schema/customer reads stay compatible while the flag is closed. Explicitly guard feature-off use of reviewed-only data.
- [ ] Exercise independent PostgreSQL sessions racing parse/admission, recovery, replacement/removal and authorisation; verify no stale accepted snapshot crosses a race. Run Task 2 tests plus migration grants checks and lint; commit green.

### Task 3: Usable types, grouping and automatic pipeline integration

**Files:** modify `lib/bank-statements/parsed-status.ts`, `pipeline.ts`, `pipeline-steps.ts`, `pipeline-runner.ts`, queue/resume/lease adapters as necessary, `lib/expense-categorize/candidate-lines.ts`, `lib/live-questions/case-proposals.ts`, `lib/upload/parse-progress.ts`, `statement-coverage.ts`, admin projections and tests; create a bank-specific validated grouping module if needed.

**Interfaces:**
- `SourceVerifiedRunningBalanceStatement` is distinct from `Reconciled<ParsedBankStatement>`; only matching current Task 2 evidence plus fresh Task 1 assessment can mint it.
- `UsableBankStatement = Reconciled<ParsedBankStatement> | SourceVerifiedRunningBalanceStatement`.
- Bank status union adds `source_verification_pending`, `source_verification_failed` and `running_balances_verified`, carrying the mode/evidence identity where applicable.
- Pipeline decision adds `{kind:'verify_bank_source',fileIndex}` before categorisation; this calls Task 2's independent local claim, not AI admission. Both queue and legacy runners follow it.

- [ ] RED tests prove raw/candidate data cannot construct candidate lines, valid sourced statements can, and card/CIS types remain unchanged.
- [ ] Implement one bank projection and grouping predicate shared by every consumer. Compare touching boundaries through actual balances/movements; preserve existing gaps and reject overlap/uncheckable joins.
- [ ] RED tests for automatic scheduling parse → local verify → categorise, no AI resend, no auto-reupload for pending verification, bounded retries and feature-off behaviour. Integrate both runners, sweep/resume eligibility and completion counts; do not count local checks against AI-send budgets.
- [ ] Test stale verification/proposal reuse and mutation during categorisation. Bind proposal persistence/use to the validation manifest; reject stale result commits and exclude existing stale proposals from Questions/recompute.
- [ ] Extend current prompt-recovery eligibility to refuse usable source-verified evidence. No old attempt rewrite or fake reconciled result.
- [ ] Verify mixed bank/card family isolation, holds, empty/unreadable batches, account grouping and partial coverage. Keep CIS and paid/authorised return gates intact.
- [ ] Run affected parser/pipeline/categorizer/proposal/progress/recompute suites, typecheck and lint; commit green.

### Task 4: Visible status and permanent live corpus coverage

**Files:** modify `lib/admin/parse-view.ts`, admin document/review components, shared customer document status components, `lib/ai-corpus/*`, `scripts/ai-corpus/*`, scenario manifests/assertions/documentation and tests. No manual approval UI or route.

**Interfaces:** existing progress DTOs carry explicit validation mode; corpus actuals report parsing, source verification, reconciliation and categorisation independently, with evidence counts/hashes.

- [ ] RED UI tests for "Checking statement against source", "Running balances verified", safe rejection reasons and no manual approve control. Confirm unknown evidence cannot render success or claim full reconciliation.
- [ ] Implement through shared Documents/Questions surfaces and existing admin components. Keep detail technical only where it helps staff diagnose a rejected document.
- [ ] Add positive and negative source PDFs required by the spec, retaining the original 22 unchanged. Use actual source verifier in corpus runs, no injected success/review flag. Update exact hashes, expected results, scenario manifest and documentation.
- [ ] Test both dropped-first-row and net-zero-omission model outputs against complete PDFs, plus missing-source-page detection where numbering exposes it. A malformed source itself cannot be claimed authentic merely because extraction agrees.
- [ ] Inspect every new PDF render and text extraction. Verify desktop/mobile Edge flow using synthetic data; save screenshots to a visible review folder.
- [ ] Run corpus validation and relevant UI/corpus tests, then full suite, lint, typecheck, build and Worker preview. Fresh whole-branch review, fix Important/Critical findings RED→GREEN, and commit green.

### Task 5: Staging, release and existing customer recovery

**Files:** runtime flag configuration, release evidence and correction documentation only after implementation passes.

- [ ] Open a PR into develop, await complete CI, deploy additive schema and code with flag closed; verify closed behaviour and migration ACLs.
- [ ] Enable staging via reviewed PR, run all original 22 and new fixtures through the live engine. Inspect every actual: full reconciliation versus source verification, categorisation counts and explicit safe rejections.
- [ ] Run a wholly synthetic non-test staging batch automatically end to end, with zero per-document staff intervention. Verify expired-claim recovery, invalidation and no messages/model resends.
- [ ] Release validated tree through main PR and production environment gate, closed first then enabled after checks. Preserve deploy configuration alignment with develop. Publish any changed prompt only through governed AI Testing after corpus approval.
- [ ] Through authorised admin UI, schedule existing customer saved parses for the same automatic verification stage; do not repin/reparse merely to validate locally. Inspect exact durable results and categorisation. Report unsupported actual layout if that is the result; never silently substitute staff approval.
- [ ] Verify Questions separately; absent CIS remains a blocker. Report exact new fixture count/outcomes, tests/deploy IDs, source-verification limitations and any deferred review findings. No WhatsApp/SMS or direct production DB writes.

## Self-review

Spec requirements map to Tasks 1 (source/arithmetic), 2 (durability), 3 (all consumers),
4 (UX/corpus) and 5 (rollout). Review Focus items are tested in Tasks 1, 2 and 3.
No source-review checkbox or approval table survives. Detailed extraction patterns
are deliberately bounded by real fixtures, not institution names or expected JSON.
