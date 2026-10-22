# Statement AI Admission Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the shared bank/card step stop with durable capacity and spend admission, then extend it to CIS in a separate rollout.

**Architecture:** PostgreSQL atomically reserves slots and maximum spend in the request ledger. Queue and recovery sweeps move due work; projections expose waits and holds. Phase gates keep CIS behavior unchanged until its separate rollout.

**Tech Stack:** PostgreSQL/Supabase, TypeScript, Cloudflare Workers and Queues, Vitest/PGlite, Edge.

**Spec:** `docs/superpowers/specs/2026-10-22-statement-ai-admission-design.md`

## Global constraints

- Keep bank/card per-lead 87 and per-batch 29 claim guards.
- No automatic second model send after an uncertain first send.
- Use integer nanodollars, four slots, USD 100 per rolling 24 hours.
- Keep new controls bank/card-only until Phase 2.
- Never test controls with customer documents.

## Review focus

- A Worker dies after reservation but before transmission: no model send occurred, so safe work eventually resumes.
- A Worker dies after transmission: the full reserve remains and the document requires review.
- An old finisher arrives after slot expiry: it cannot release or overwrite a newer slot.
- Queue delivers twice or its DLQ receives a message: no duplicate model send or permanently hidden due row.
- Accounting or status reads fail: spending fails closed and customer status does not claim success.

### Task 1: Admission schema and migration tests

**Files:** `supabase/migrations/*statement_ai_admission.sql`, `test/statement-ai-admission-migration.test.ts`.

**Interfaces:** RPCs to prepare, mark transmitted, finalize/release, and recover a request. Explicit outcomes: admitted, waiting_capacity, budget_hold, provider_hold, needs_review, unavailable.

- [ ] Write failing PGlite tests for atomic concurrent admission, cost boundary, prepared expiry, transmitted expiry, and stale finalization.
- [ ] Run targeted tests and confirm failure.
- [ ] Add tables, indexes, RPCs, grants and immutable guards; extend ledger finalization without weakening evidence.
- [ ] Run targeted migration tests and confirm pass.

### Task 2: Physical send integration

**Files:** `lib/anthropic/tracked-message.ts`, `lib/pipeline/ai-transmission-guard.ts`, parse/category callers and tests.

**Interfaces:** One admission token per physical request, consumed before `next(request)`; finalization reconciles cost and releases only its own slot.

- [ ] Write failing tests for provider errors, unknown usage, duplicate delivery and no second send.
- [ ] Implement the bank/card-only gate, typed wait/hold outcomes and controlled SDK retries.
- [ ] Run targeted tests and confirm pass, including unchanged CIS cases.

### Task 3: Durable waiting and recovery

**Files:** bank/card Queue runner, claim function, pipeline queue and recovery sweep, tests.

**Interfaces:** `waiting_capacity` has a database due time; sweeps re-enqueue due rows even after a Queue retry limit.

- [ ] Write failing tests for a burst beyond four slots, automatic drain, crash recovery and duplicate Queue delivery.
- [ ] Implement admission before claim counts, durable due scheduling, paginated recovery and terminal hold behavior.
- [ ] Run targeted tests and confirm pass.

### Task 4: Status and throttled alert

**Files:** customer progress, admin lead detail/queue, alert sender, status tests.

**Interfaces:** customer and staff distinguish waiting_capacity, reading, provider_hold, budget_hold and needs_review.

- [ ] Write failing projection and alert throttle tests.
- [ ] Implement status reads and a database-keyed one-per-reason-per-24h staff alert.
- [ ] Run targeted tests and Edge desktop/mobile checks with synthetic fixtures.

### Task 5: Phase 1 validation and rollout

**Files:** config guard, runbook, PR and deployment evidence.

- [ ] Run migration tests, full suite, lint, typecheck, Next build and Cloudflare preview.
- [ ] Verify staging Worker/Queue/flags/migrations; run delayed and burst synthetic documents; inspect status and costs.
- [ ] Only after staging passes, remove the 900 claim stop and deploy bank/card to production through the normal PR workflow.
- [ ] Verify production Worker/migrations and monitor Queue age, throughput, holds and costs.

### Task 6: Phase 2 CIS extension

**Files:** CIS claim/Queue paths, admission gate and status tests, separate PR/deployment evidence.

- [ ] Write failing CIS-specific tests for admission, uncertainty and current behavior while the gate is off.
- [ ] Extend the same admission and recovery contracts to CIS behind its own gate.
- [ ] Run all checks and synthetic staging rehearsal; inspect customer/staff status and costs.
- [ ] Deploy CIS in a separate production rollout, then verify versions, migrations and metrics.
