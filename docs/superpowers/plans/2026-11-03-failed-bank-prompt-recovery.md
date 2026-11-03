# Failed bank prompt recovery implementation plan

> **For agentic workers:** Use superpowers:executing-plans to implement this approved design inline, with a fresh whole-branch review before merging.

**Goal:** Recover wholly failed live bank batches through an audited admin control without allowing stale transmissions or results.

**Architecture:** Add an execution registry and recovery generation in PostgreSQL. Database insert guards serialize request/attempt evidence with recovery, while the shared bank parser carries execution identity through every send and saved result. A guarded admin route and batch-review control perform exact-manifest compare-and-swap recovery.

**Tech Stack:** Existing PostgreSQL/Supabase, TypeScript, Next.js, Vitest/PGlite, Edge and GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-11-03-failed-bank-prompt-recovery-design.md`

## Global constraints

- Preserve all historical attempts and other prompt-kind pins. Recovery itself never sends documents or messages.
- Production writes use the governed UI; deployments use reviewed PRs and GitHub Actions.
- The recovery feature flag defaults closed. Execution tracking and database fences deploy first.
- Test runs and card/CIS parsing retain their existing behavior.
- No reconciliation, financial, admission, hold, permission or retry-budget bypass.
- Nonblocking acquisition of shared locks fails closed on contention; never introduce inverted blocking waits into existing claim/hold/upload lock domains.

## Review focus

- Legacy invocation starts its ledger insert after recovery: refuse before transmission.
- Ledger completed but attempt is not durable: recovery remains blocked.
- Canonical document moves between review and mutation: exact ID/hash/batch check refuses.
- Admission reservation or fingerprint hold races recovery: serialize or refuse busy, preserve existing budget/hold behavior.
- Missing schema, audit or execution-finalization write: fail closed without falsely reporting recovery or completed evidence.

### Task 1: Database recovery contract and execution fences

**Files:** Create `supabase/migrations/20261103100000_failed_bank_prompt_recovery.sql`, `test/bank-prompt-recovery-migration.test.ts`, and isolated PostgreSQL race verification under `scripts/ai-corpus/` only if needed for repeatable execution.

**Interfaces:**
- `begin_bank_parse_execution(batch UUID, document UUID, sha256 TEXT)` returns execution ID, generation, pinned prompt ID/hash.
- `finish_bank_parse_execution(execution UUID)` finishes only a registered invocation whose associated requests have durable result evidence; uncertainty remains unfinished.
- `begin_bank_execution_request(execution UUID, request JSONB, controlled BOOLEAN)` delegates to existing guarded/controlled request admission with transaction-local execution evidence.
- `review_failed_bank_prompt_recovery(batch UUID)` returns eligibility/reason, exact manifest and pinned/active prompt identities.
- `recover_failed_bank_prompt(batch UUID, expectedOld UUID, expectedNew UUID, manifest JSONB, actor UUID, reason TEXT)` atomically rechecks, changes only bank pin plus generation, and writes audit metadata.
- Add nullable `bank_parse_execution_id` evidence columns to request and parse-attempt tables; insert triggers validate ownership, current generation and prompt identity for recovered batches, including legacy writers.

- [ ] Write SQL behavior tests: eligible exact-manifest repin preserves other pins and history; altered manifest/pin/active target, mixed/test/superseded batch, reconciled evidence/proposals, claims/admissions/holds/permits, paid/authorized return all refuse.
- [ ] Run `npm test -- test/bank-prompt-recovery-migration.test.ts`; expect failures for missing recovery behavior.
- [ ] Implement additive schema, private RPCs and insert guards. Use existing global claim, lead mutation, prompt publication and fingerprint lock identities; use nonblocking acquisition where nested legacy paths invert order. Audit actor is resolved from current admin profiles in SQL.
- [ ] Extend tests for audit rollback, unfinished executions, terminal ledger without durable attempt, stale legacy request/attempt insertion, wrong execution/prompt/generation, anonymous grants and both race orderings. Verify against isolated PostgreSQL with independent sessions as well as PGlite.
- [ ] Run targeted SQL tests and migration checks; expect all passing.

### Task 2: Shared parser integration and governed admin control

**Files:** Create `lib/bank-statements/prompt-recovery.ts` and tests, `components/admin/BankPromptRecovery.tsx` and tests, `app/api/admin/bank-statements/[batchId]/recover-prompt/route.ts` and tests, `config/bank-prompt-recovery.ts`. Modify bank pipeline/parsed-store, document parse-store, AI cost context/store, transmission guard, batch-review page and audit action vocabulary.

**Interfaces:**
- `BankParseExecution = { id, generation, promptVersionId, promptSha256 }` from Task 1.
- Parser registration begins before fetching bytes/resolving prompts, compares the resolved prompt with registered identity, and finishes in `finally` after persistence. Pass the opaque execution ID to cost context and parse-attempt writes.
- GET recovery route reads eligibility; POST accepts only reviewed old/new IDs, exact ID/hash manifest and bounded reason. Administrator identity comes from `requireAdminApi`, never body data. Disabled flag returns 404, stale/ineligible state 409, unavailable persistence 503.

- [ ] Add failing parser tests proving no fetch/send on registration failure, execution retained until attempt persistence, cleanup on exits, and no tracking for test/card paths.
- [ ] Add failing transport/store tests proving execution evidence reaches guarded, controlled and direct-ledger writes without changing test/category paths.
- [ ] Implement the smallest adapter changes; run relevant tests and expect pass.
- [ ] Add failing route/UI tests for authorization, default-closed flag, body validation, server actor, review/confirm flow, disabled double submission and changed-state messaging.
- [ ] Implement the review panel on both ready/not-ready bank review surfaces, with existing parse/categorize navigation afterward. Preserve failed eligibility explanations and refresh after conflict.
- [ ] Run relevant tests, full `npm test`, lint, typecheck, build and Worker preview; expect pass. Fresh independent whole-branch review and required fixes precede commit/PR promotion.

### Task 3: Staging, guarded rollout and authorized recovery

**Files:** Update recovery runbook, scoped document-intake rule, feature flag configuration, and this plan's private progress ledger.

- [ ] Merge reviewed implementation to develop and deploy with recovery closed; verify migrations and execution tracking.
- [ ] Create a synthetic non-customer staging live-path batch with an older published bank pin and durable failed attempts. Inspect terminal request/attempt correspondence, claims and unfinished executions.
- [ ] Enable recovery in staging through a reviewed config PR. Exercise review, exact-manifest mutation, audit, other-pin preservation and normal parsing/categorization through the actual admin UI. Capture desktop/mobile evidence without customer information.
- [ ] Run all 22 current-year fixtures through live staging and inspect per-document actual parsing/reconciliation/categorization outcomes.
- [ ] Promote the validated implementation to production with recovery closed. Inspect target terminal evidence and deployment state, then enable the gate through the reviewed deployment workflow.
- [ ] Use production UI to recover only Alex's authorized batch, parse both documents, categorize reconciled rows, and verify saved outcomes and Questions readiness. Send no messages. If genuine document evidence still prevents reconciliation, report the exact safe failure without weakening checks.
- [ ] Record PRs, deployments, prompt identities, audit evidence, per-document outcomes and any remaining blockers.
