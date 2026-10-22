# Durable Statement Processing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish automatic bank, credit card, and CIS statement processing in a durable Cloudflare Queue consumer while preventing an interrupted AI request from triggering an automatic second disclosure.

**Architecture:** One Queue per environment transports versioned, opaque work messages. Existing database claims, parsed results, and AI request evidence remain authoritative; a shared hold and transmission guard enforce review after an uncertain outcome across Queue, legacy HTTP, and admin paths. The bank/card and CIS runners stay separate, each performing one saved step per delivery.

**Tech Stack:** Next.js 16, TypeScript, Cloudflare Workers and Queues, Supabase/Postgres, Anthropic SDK, Vitest, Edge DevTools.

**Spec:** [Durable statement processing design](../specs/2026-10-22-durable-statement-processing-design.md)

## Global Constraints

- Queue message body contains only `version`, `kind`, opaque batch/document ID, and hop/attempt position; never include financial content, paths, filenames, prompts, or tokens.
- Keep existing parser, prompt pinning, arithmetic reconciliation, spend caps, ownership checks, and audit-before-disclosure behavior.
- The database is authoritative; an at-least-once Queue delivery grants no right to call the model again.
- Application AI deadline: 12 minutes. Claim lease: 14 minutes. Queue consumer wall-clock limit: 15 minutes. Use one message per consumer invocation.
- An AI ledger row with no safely persisted parse result means `needs_review`, even when HTTP 200 or a completed model message was recorded. Only a provable failure before ledger `begin` can retry automatically.
- Disable SDK automatic retries for statement parsing. Keep manual admin routes, with an explicit audited override for a held document.
- A hold follows the live lead, document family, and SHA-256 across identical reuploads. Missing fingerprint fails closed. Removed/superseded documents and AI test runs do not become customer holds. Authorization and ledger `begin` share one database transaction/lock, so concurrent workers cannot both send.
- Provision staging and production Queue/DLQ resources separately; new dispatch defaults off. Preserve old HTTP routes until their in-flight work drains. Production enablement follows staging verification.
- Follow repo rules for service-role database access, customer-safe projections, American English identifiers, and Edge desktop/mobile screenshots for UI changes.

## Review Focus

- **HTTP 200, unfinished ledger row:** expired claim becomes a hold; no second model call. Test in Task 3 and Task 9.
- **Model completed, parse save failed:** saved model evidence does not authorize replay; result persistence failure becomes a hold. Test in Task 4 and Task 5.
- **Same bytes under a new document ID:** active lead/family/SHA-256 hold blocks both automatic and admin sends until audited override. Test in Task 3 and Task 6.
- **Cold Queue invocation with no prior fetch:** bindings and runtime gates resolve correctly; no global environment mutation. Test in Task 2.
- **Duplicate delivery after successful parse or file removal:** no extra parse/categorization or model call. Test in Task 5 and Task 9.

---

## File map and sequence

1. Additive database hold/claim migration and typed store (`supabase/migrations/`, `lib/pipeline/processing-hold.ts`).
2. Worker binding context and Queue envelope/dispatch (`lib/env.ts`, `lib/pipeline/queue-*.ts`, `worker/index.ts`, `wrangler.jsonc`).
3. AI transmission guard and deadline (`lib/anthropic/`, `lib/ai-costs/`, `lib/pipeline/`).
4. Bank/card and CIS one-step runners, kickoff, sweep, and legacy guards (`lib/bank-statements/`, `lib/cis-documents/`, internal routes).
5. Customer/admin status and audited override (`lib/upload/`, `components/upload/`, `lib/admin/`, admin routes/pages).
6. Local Cloudflare and staging rollout checks (`worker/` tests, synthetic fixtures, runbook).

The order makes the hold and guard available before any Queue dispatch is enabled. Each task ends with a focused red/green test cycle and a commit. An executor should read the spec and applicable `.claude/rules/` before Task 1, create an isolated worktree if needed, and inspect current Git state before edits.

### Task 1: Durable hold schema and claim lease

**Files:** Create `supabase/migrations/20261022XXXXXX_durable_statement_holds.sql`, `lib/pipeline/processing-hold.ts`, `lib/pipeline/processing-hold.test.ts`; modify `config/auto-pipeline.ts`, `lib/cis-documents/pipeline-lease.ts`, `lib/bank-statements/pipeline-lease.ts`, their tests, and generated database types if this repo uses them.

**Interfaces:** Produce `DocumentFamily = "bank" | "credit_card" | "cis"` and `ProcessingHold` with document ID, lead ID, family, SHA-256, reason, source claim/request IDs, detected time, resolution actor/time/evidence. Export `findActiveProcessingHold(input: {documentId:string; leadId:string; family:DocumentFamily; sha256:string|null}): Promise<ProcessingHold|null>`, `recordProcessingHold(input: HoldInput): Promise<ProcessingHold>`, `resolveProcessingHold(input: ResolveInput): Promise<ProcessingHold>`. A resolution that requests retry creates a one-use send permit bound to the lead/family/fingerprint and admin audit event; consuming it and beginning the new ledger attempt must be atomic. Set `PIPELINE_LEASE_TTL_MS` and `CIS_PIPELINE_LEASE_TTL_MS` to `840_000`; introduce shared `AI_STEP_DEADLINE_MS = 720_000`.

- [ ] Write failing store/migration tests: concurrent identical hold creation returns one active hold; fingerprint lookup crosses document IDs but never lead/family boundaries; missing SHA-256 returns a review hold; resolution retains actor/evidence and creates at most one unconsumed permit; claimed lease expires at 14 minutes, after the 12-minute deadline.
- [ ] Run focused Vitest and database migration/integration checks; confirm the new tests fail for absent schema/API or old lease.
- [ ] Add the service-role-only table, active-hold uniqueness and indexes, immutable provenance/audited resolution rules, store, and lease constants. Preserve historical claims and existing `document_pipeline_queue` records.
- [ ] Rerun focused tests and `npm run typecheck`; confirm pass.
- [ ] Commit schema, store, and lease change.

### Task 2: Versioned Queue transport and cold Worker context

**Files:** Create `lib/pipeline/queue-message.ts`, `lib/pipeline/queue-message.test.ts`, `lib/pipeline/queue-dispatch.ts`, `lib/pipeline/queue-dispatch.test.ts`, `lib/pipeline/queue-context.ts`, `lib/pipeline/queue-context.test.ts`, `worker/statement-queue.ts`, `worker/statement-queue.test.ts`; modify `worker/index.ts`, `lib/env.ts`, `lib/env.test.ts` if present, `config/auto-pipeline.ts`, `config/ai-parse.ts`, `wrangler.jsonc`, `cloudflare-env.d.ts` via `npm run cf-typegen`.

**Interfaces:** Export `StatementQueueMessage = {version:1;kind:"bank_card_batch";batchId:string;hop:number} | {version:1;kind:"cis_document";documentId:string;hop:number}`; `parseStatementQueueMessage(value:unknown): StatementQueueMessage | null`; `enqueueStatementWork(message:StatementQueueMessage): Promise<boolean>`; `withQueueEnv<T>(env:CloudflareEnv, work:()=>Promise<T>):Promise<T>`. Expose runtime `isAutoPipelineEnabled()` and `isAiParseEnabled()` to Queue paths while retaining existing fetch behavior. `worker/statement-queue.ts` exposes `consumeStatementMessage(message:StatementQueueMessage):Promise<"ack"|"retry">`; full handling follows Tasks 4–5.

- [ ] Write failing tests for invalid versions, IDs, negative/out-of-range hop, forbidden extra data, dispatch failure, and a cold Queue invocation reading its own bindings/gates before any `fetch`. Assert parallel invocations cannot see each other's bindings or mutate `process.env`.
- [ ] Run focused Vitest; confirm failures.
- [ ] Add separate preview/production Queue producer and consumer bindings, DLQs, `max_batch_size: 1`, bounded retry policy, and default-off `DURABLE_STATEMENT_QUEUE_ENABLED` runtime flag. Add request-scoped binding adapter; preserve `worker` default spread and named OpenNext exports.
- [ ] Run focused Vitest, `npm run cf-typegen`, typecheck, and a Worker build; confirm binding names and cold invocation work.
- [ ] Commit transport and Worker wiring with the gate off.

### Task 3: Classify uncertain AI evidence before transmission

**Files:** Create `lib/pipeline/ai-transmission-guard.ts` and test; modify `lib/ai-costs/store.ts` and tests, `lib/anthropic/tracked-message.ts` and tests, `lib/anthropic/parse-statement.ts` and tests.

**Interfaces:** Export `assessStatementTransmission(input:{documentId:string;leadId:string;family:DocumentFamily;sha256:string|null;hasSavedResult:boolean}):Promise<"safe_to_send"|"already_done"|"needs_review">` for status/recovery, plus `beginGuardedStatementRequest(input:BeginAiRequest & {family:DocumentFamily;sha256:string|null;hasSavedResult:boolean}):Promise<"begun"|"already_done"|"needs_review">` for the sole pre-send gate. The latter invokes a security-definer Postgres RPC that locks the lead/family/fingerprint, checks active holds and historical parse ledger evidence (excluding `test_run_id IS NOT NULL`), atomically consumes one deliberate admin permit when present, then inserts the new `ai_api_requests` row. `createTrackedMessage` accepts a statement parse option `{maxRetries:0; signal?:AbortSignal}` and uses this guarded begin; existing nonparse consumers retain their own semantics.

- [ ] Write failing tests: pending ledger with HTTP 200, pending ledger with no response, completed ledger without persisted parse, and failed ledger after `begin` all block re-send; persisted reconciled result wins; no ledger row and no hold permit the first send; two simultaneous guarded beginnings permit one send; identical reupload blocks; missing fingerprint fails closed; one audited permit authorizes exactly one additional send. Assert SDK sees `maxRetries: 0` for bank/card/CIS parse.
- [ ] Run focused Vitest; confirm guard and retry assertions fail.
- [ ] Implement the guarded-begin RPC in Task 1's migration (or a new additive migration in this task), ledger read, and hold-on-uncertainty at the common model send boundary. Make it cover automatic and manual parsing, with fail-closed behavior on RPC/store error.
- [ ] Run focused tests and typecheck; confirm pass.
- [ ] Commit transmission guard and retry policy.

### Task 4: Bound each AI step and preserve uncertain outcomes

**Files:** Create `lib/pipeline/ai-step-deadline.ts` and test; modify `lib/bank-statements/pipeline.ts`, `lib/cis-documents/pipeline-runner.ts`, `lib/anthropic/parse-statement.ts`, their tests, and the bank/CIS claim-finish paths.

**Interfaces:** Export `runStatementAiStep<T>(input:{documentId:string;leadId:string;family:DocumentFamily;sha256:string|null;claimId:string;hasSavedResult:()=>Promise<boolean>;work:(signal:AbortSignal)=>Promise<T>}):Promise<{kind:"completed";value:T}|{kind:"needs_review"}>`. It applies `AI_STEP_DEADLINE_MS`, aborts the SDK stream, and records a hold if the ledger began and `hasSavedResult` is false. A recorded hold precedes claim finish/Queue ACK.

- [ ] Write failing tests for a stream running beyond 12 minutes, cancellation before/after ledger begin, model completion followed by failed parse save, a good saved result with claim release failure, and a second delivery during the 14-minute lease. Assert no second model call in uncertain cases.
- [ ] Run focused Vitest with fake timers; confirm failures.
- [ ] Thread AbortSignal through bank/card and CIS send calls and add deadline/hold finalization. Preserve their separate reconciliation and spending paths.
- [ ] Run focused tests and typecheck; confirm pass.
- [ ] Commit bounded AI execution.

### Task 5: One-step bank/card and CIS Queue runners

**Files:** Modify `worker/statement-queue.ts`, `lib/bank-statements/pipeline-runner.ts`, `lib/bank-statements/pipeline-steps.ts`, `lib/cis-documents/pipeline-runner.ts`, their tests; create `lib/pipeline/queue-runner.test.ts` if needed.

**Interfaces:** Produce `advanceBankCardQueueStep(input:{batchId:string;hop:number}):Promise<"done"|"next"|"review"|"retry">` and `advanceCisQueueStep(input:{documentId:string;hop:number}):Promise<"done"|"next"|"review"|"retry">`. Queue consumer ACKs only after durable step outcome, safe no-op, or hold; only proven pre-ledger failures return retry; successful step enqueues one successor. Categorization remains bank/card only.

- [ ] Write failing tests for bank, card, and CIS one-step ordering; parsed result before claim release; independent family routing; duplicate/live-claim/removed/superseded delivery no-ops; categorization waits for reconciliation; existing hop/spend caps; successor enqueue failure recovered by sweep; uncertain result ACKs only after hold; pretransmission failure retries into DLQ after bounded attempts.
- [ ] Run focused Vitest; confirm failures.
- [ ] Adapt existing runners to return an outcome and dispatch one successor via Queue when the runtime gate is on. Keep old HTTP dispatch branch for the transition; use persisted state, not message content, to select target file.
- [ ] Run focused tests, typecheck, and Worker build; confirm pass.
- [ ] Commit Queue runners.

### Task 6: Kickoff, recovery sweep, and legacy/manual hold enforcement

**Files:** Modify `lib/bank-statements/pipeline-kickoff.ts`, `lib/bank-statements/pipeline-resume.ts`, `lib/cis-documents/pipeline-kickoff.ts`, `lib/cis-documents/pipeline-lease.ts`, `worker/sweep-tick.ts`, `app/api/internal/statement-pipeline/{step,sweep}/route.ts`, `app/api/internal/cis-statement-pipeline/{step,sweep}/route.ts`, `app/api/upload/parse-status/route.ts`, admin bank/CIS parse routes, and matching tests. Create `lib/pipeline/recovery.ts` and test.

**Interfaces:** Export `recoverExpiredStatementWork():Promise<{held:number;enqueued:number}>`; its DB selection excludes removed/superseded documents and AI test runs, inspects saved results and ledger before enqueuing, and records holds for uncertain requests. Kickoff and sweep use `enqueueStatementWork` under the new gate. Legacy HTTP/manual requests call `assessStatementTransmission` immediately before sending.

- [ ] Write failing tests: rollout scan holds active uncertain bank/card/CIS documents, including the affected staging pattern (six HTTP-200 pending attempts, no result); excludes removed/superseded/test runs; proven pre-ledger failure can enqueue; identical reupload/manual parse cannot bypass hold; old HTTP route cannot bypass guard; Queue gate off preserves legacy dispatch without replaying held work.
- [ ] Run focused Vitest; confirm failures.
- [ ] Implement classification before sweep expiration/retry and switch kickoff/sweep dispatch by runtime gate. Keep authenticated internal routes during drain; remove customer status polling as a source of automatic model retries.
- [ ] Run focused tests and typecheck; confirm pass.
- [ ] Commit recovery and transition routing.

### Task 7: Honest customer status and staff resolution

**Files:** Modify `lib/upload/parse-progress.ts`, `lib/cis-documents/pipeline-status.ts`, `app/api/upload/parse-status/route.ts`, `components/upload/ParseProgressList.tsx`, `components/upload/DocumentProcessingAlert.tsx`, `lib/admin/documents.ts`, `app/admin/documents/page.tsx`, relevant admin document component; create `app/api/admin/documents/[documentId]/processing-hold/route.ts` and tests; update existing projection/component tests.

**Interfaces:** Add `needs_review` to bank/card and CIS customer file states. Status projection accepts hold/live claim/queue state: hold -> `needs_review`, live claim -> `reading`, queued -> `waiting`. Admin action POST accepts `{resolutionEvidence:string; retry:boolean}` under existing admin authorization, records actor and evidence, resolves the hold, and enqueues exactly one deliberate attempt if requested.

- [ ] Write failing tests for waiting/reading/needs-review priority, customer copy (“Reading was interrupted. Quibo needs to check this file before trying again.”), absence of customer retry instruction/secret IDs/paths/raw errors, admin hold visibility, unauthorized resolution rejection, audited override, and a second manual attempt only after explicit override. Assert a second click or duplicate POST cannot issue a second permit/send.
- [ ] Run focused Vitest; confirm failures.
- [ ] Implement both customer projections and UI, admin list/detail/action, and accessibility labels. Ensure refresh and reupload cannot clear a hold.
- [ ] Run focused tests, typecheck, and desktop/mobile Edge checks with synthetic data; save screenshots in a visible review folder.
- [ ] Commit statuses and staff review flow.

### Task 8: Local Cloudflare and database integration

**Files:** Create `worker/statement-queue.integration.test.ts` and `lib/pipeline/processing-hold.integration.test.ts` using existing repo test conventions; add synthetic fixtures only under existing test fixture directories; update `docs/browser-testing.md` only if Queue-specific local setup is needed.

**Interfaces:** Exercise the deployed Worker Queue handler and actual migration RPC/table behavior with synthetic documents and a controlled AI stream. No private customer statement is copied locally.

- [ ] Write integration tests for concurrent claim race, hold creation/resolution race, persisted result before claim finish, >30-second delayed stream completing in Queue runtime, forced cancellation becoming a hold, duplicate delivery after success/removal, and bank/card/CIS isolation. Count model calls to prove one intentional send per document.
- [ ] Run integration tests against local Cloudflare preview and a disposable test database; confirm they fail if Queue handler or migration is absent.
- [ ] Add only the fixture/harness support required to run those scenarios.
- [ ] Rerun integration tests; confirm pass and record commands/results in the PR.
- [ ] Commit integration coverage.

### Task 9: Verification and staged rollout

**Files:** Create `docs/durable-statement-processing-rollout.md`; update `.claude/rules/document-intake.md` and `CLAUDE.md` to replace stale HTTP scheduler/lease notes. No code changes unless verification reveals a defect, in which case return to the owning task and its red/green cycle.

**Interfaces:** Runbook specifies resource IDs/bindings, schema-first migration, default-off deploy, staging activation, legacy drain, production activation criteria, rollback, DLQ monitoring, and audited release of the already affected bank hold.

- [ ] Write the runbook with exact staging/production Queue and DLQ bindings, a default-off check, and a read-only query that finds active uncertain documents without displaying financial content. State that the affected staging bank file and other uncertain active files enter review without automatic replay.
- [ ] Run `npm run lint`, `npm run typecheck`, `npm test -- --exclude '**/.worktrees/**' --maxWorkers=2`, `npm run build`, and `npm run preview`; confirm pass or document/fix concrete failures.
- [ ] Provision Queue/DLQ and apply additive schema first; deploy default-off Worker to staging. Confirm final Worker version and consumer binding, then enable Queue gate in staging.
- [ ] With synthetic bank, card, and CIS documents, verify delayed >30-second completion, forced interruption/HTTP-200 pending hold, duplicate delivery, recovery sweep, one-model-call count, and customer/admin status in Edge desktop/mobile. Preserve screenshots at visible absolute paths.
- [ ] After staging passes, record production enablement as a separate release decision. Keep default-off production and old routes until the agreed rollout; rollback disables new dispatch while retaining messages, results, ledger, and holds.
- [ ] Commit runbook and documentation after verification; perform whole-branch review and open a PR with test evidence and any remaining deployment gates.
