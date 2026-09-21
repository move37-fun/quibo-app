# CIS Automatic Parsing Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Automatically parse and reconcile every newly persisted CIS file server-side, expose truthful token-review progress, and let the customer review/confirm CIS-derived tax inputs before they reach recompute and the generated PDF.

**Architecture:** Add a dedicated `cis_statement_pipeline_steps` lease/attempt table keyed by CIS submission and file path. Reuse the bank pipeline’s internal trampoline, audit ordering, caps, lease expiry, and sweep conventions without joining bank batches or adding CIS to bank/card transaction categorisation. Add a durable CIS review/confirmation snapshot: reconciled parses create draft values, customer confirmation creates the only tax-authoritative input, and new parses invalidate the prior confirmation.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Supabase/Postgres, Cloudflare Workers/OpenNext, Vitest, Testing Library, Playwright, Biome.

**Spec:** `docs/superpowers/specs/2026-09-18-cis-auto-parse-pipeline-design.md`

**Implementation status:** Core pipeline, dedicated leases, sweep/resume, upload
kickoff, customer-safe progress, customer confirmation, stale-review invalidation,
recompute/PDF gates, and operations documentation are implemented on
`feature/cis-auto-parse`. The remaining checklist items are verification and
integration checkpoints, not deferred product behavior.

## Global Constraints

- Preserve bank/card pipeline invariants and existing response shapes.
- At most one Anthropic model call per Worker invocation.
- Audit before transmission; durable parsed result before next-hop dispatch.
- Failed CIS files are terminal for automatic work and are never automatically retransmitted.
- Never expose or log upload tokens, document ids, storage paths, signed URLs, raw model responses, parsed figures, or sensitive audit metadata.
- Never feed parsed CIS figures into turnover, recompute, prepared-return inputs, or expense categorisation.
- Never feed parsed CIS figures into turnover/recompute/PDF until a customer confirmation snapshot exists.
- Never silently claim parsed CIS materials as expenses; only an explicit customer confirmation may add them to box 20.
- Kickoff errors never turn a successful upload into an upload failure.
- Write a failing test before each behavioral implementation change.

---

### Task 1: Establish the CIS work schema and privacy mapping

**Files:**
- Create: `supabase/migrations/20260918120000_cis_statement_pipeline_steps.sql`
- Modify: `lib/privacy/erasure-map.ts`
- Test: migration/privacy test files following existing repository conventions

**Interfaces:**
- Produces table `cis_statement_pipeline_steps` with immutable work identity, lease fields, terminal outcome, safe reason, hop number, and indexes/constraints needed by later store functions.
- Produces explicit erasure coverage for the new table.

- [ ] **Step 1: Write failing migration/privacy assertions** for RLS, revoked anon/auth grants, active-claim uniqueness, stale-claim index, and erasure mapping.
- [ ] **Step 2: Run the focused migration/privacy tests** and verify they fail because the table/mapping does not exist.
- [ ] **Step 3: Add the migration** with RLS enabled, no anon/authenticated grants, service-role-only access, and no sensitive payload columns.
- [ ] **Step 4: Add the privacy erasure entry** as an explicit service-role deletion target.
- [ ] **Step 5: Run focused tests and migration checks**; commit `feat(cis): add automatic pipeline work table`.

### Task 2: Add pure CIS work selection and customer-safe status rules

**Files:**
- Create: `lib/cis-documents/pipeline-status.ts`
- Create: `lib/cis-documents/pipeline-status.test.ts`
- Modify: `lib/upload/parse-failure-reason.ts` only if the existing closed vocabulary needs CIS mappings

**Interfaces:**
- `CisPipelineFileStatus` union: `waiting`, `reading`, `reconciled`, `failed`, `held`.
- `selectFirstOutstandingCisFile(files, parsedRows, heldPaths, liveClaim)` preserves file-list order, skips reconciled/failed/held files, and returns an index-aligned result.
- `customerCisFailureReason(code)` maps all internal CIS outcomes to a closed customer-safe vocabulary.

- [ ] **Step 1: Write failing tests** for first-outstanding selection, reconciled skipping, failed terminality, held terminality, live claim reading, stale claim not reading, safe reason mapping, and no storage path/document id in the projection.
- [ ] **Step 2: Run `npm test -- lib/cis-documents/pipeline-status.test.ts`** and verify RED.
- [ ] **Step 3: Implement the pure functions** with no database, secrets, or logging.
- [ ] **Step 4: Re-run the focused tests** and commit `feat(cis): define work selection and safe status projection`.

### Task 3: Implement claim, lease, cap, and sweep storage primitives

**Files:**
- Create: `lib/cis-documents/pipeline-lease.ts`
- Create: `lib/cis-documents/pipeline-lease.test.ts`
- Create or modify: `config/auto-pipeline.ts` for CIS-specific caps
- Create: `lib/cis-documents/pipeline-caps.ts` and test if the existing cap module cannot safely be reused

**Interfaces:**
- `claimCisPipelineFile(input): Promise<{ kind: "claimed"; id: string } | { kind: "busy" | "terminal" | "stopped" } | { kind: "error" }>`.
- `finishCisPipelineStep(id, outcome, reason): Promise<boolean>`.
- `expireStaleCisPipelineClaims(documentId): Promise<void>`.
- `readCisPipelineActivity(documentId): Promise<{ filePath: string; fileIndex: number; expiresAt: string } | null>`.
- `isWithinCisPipelineCaps(counts): boolean` with fail-closed null handling.

- [ ] **Step 1: Write failing tests** for concurrent claim exclusion, lease expiry, terminal failed/reconciled exclusion, caps at boundary, hop ceiling, and fail-closed reads.
- [ ] **Step 2: Run focused lease/cap tests** and verify RED.
- [ ] **Step 3: Implement Supabase and memory/test doubles** using the new table and shared lease TTL conventions.
- [ ] **Step 4: Run focused tests and existing bank pipeline tests** to prove no bank behavior changes; commit `feat(cis): add leased pipeline primitives`.

### Checkpoint: Work identity and leases

- [ ] Migration/privacy tests pass.
- [ ] Pure selection and lease tests pass.
- [ ] Existing bank pipeline tests remain green.
- [ ] Review the diff for sensitive columns/logging and bank-table contamination.

### Task 4: Implement one-hop CIS runner and internal trampoline

**Files:**
- Create: `lib/cis-documents/pipeline-runner.ts`
- Create: `lib/cis-documents/pipeline-runner.test.ts`
- Create: `app/api/internal/cis-statement-pipeline/route.ts`
- Create: `app/api/internal/cis-statement-pipeline/sweep/route.ts`
- Modify: `worker/index.ts` only if the existing scheduled sweep needs a CIS dispatch branch

**Interfaces:**
- `advanceCisPipeline(documentId, hop): Promise<{ status: ... }>` performs at most one model call and returns safe operational status.
- Internal route accepts only the existing internal authorization/trampoline contract and never customer credentials.
- Sweep resumes only stalled runs with accepted claims/dispatch gaps.

- [ ] **Step 1: Write failing runner tests** for disabled flags/missing secrets, first outstanding file, audit failure before model call, one model call, success storage before next dispatch, failed parse terminality, persistence failure stop/no redispatch, caps/hop ceilings, and sweep resume.
- [ ] **Step 2: Run the focused runner tests** and verify RED.
- [ ] **Step 3: Implement runner orchestration** by reusing `getCisParseTarget`, `parsed-store`, `sendCisStatementForParse`, `parseCisStatementResponse`, and `reconcileCisStatement`; use system actor audit and safe logs only.
- [ ] **Step 4: Implement the internal response-before-work trampoline and scheduled sweep wiring** following the bank pipeline pattern.
- [ ] **Step 5: Run focused runner/route tests and preview-oriented type checks**; commit `feat(cis): run automatic one-file parse hops`.

### Task 5: Trigger every CIS store convergence point

**Files:**
- Modify: `lib/cis-documents/store.ts`
- Modify: `lib/cis-documents/store.test.ts` or neighboring store tests
- Modify: `lib/cis-documents/pipeline-kickoff.ts` if a shared helper is needed

**Interfaces:**
- `kickOffCisStatementPipeline(documentId)` is best-effort and safe to call after persistence.

- [ ] **Step 1: Add failing tests** proving session files-only, token files-only, and identity-bearing submissions all call kickoff after successful persistence, while upload/storage/RPC failures do not; appended files do not retransmit reconciled files.
- [ ] **Step 2: Run focused store tests** and verify RED.
- [ ] **Step 3: Wire kickoff after committed metadata/PII persistence**, preserving upload success when dispatch fails.
- [ ] **Step 4: Run store tests plus existing CIS route tests**; commit `feat(cis): trigger parsing after customer uploads`.

### Task 6: Extend token parse-status API with CIS-safe progress

**Files:**
- Modify: `lib/upload/parse-progress.ts`
- Modify: `app/api/upload/parse-status/route.ts`
- Modify: `lib/upload/parse-progress.test.ts`
- Modify/add route tests

**Interfaces:**
- Add optional `cis?: CisParseProgress` to preserve old response compatibility.
- CIS projection includes filename, safe state, safe reason, and opaque hold reference only.
- State-read failure is explicit and distinct from no work.

- [ ] **Step 1: Write failing projection/route tests** for CIS-only, mixed bank/card/CIS, live reading, reconciled/failed/held states, no sensitive fields, transient read failure, and old response shape compatibility.
- [ ] **Step 2: Run focused parse-progress/status tests** and verify RED.
- [ ] **Step 3: Implement server-side CIS projection** using the pure status and lease readers.
- [ ] **Step 4: Run focused tests and existing bank/card parse-status tests**; commit `feat(upload): expose CIS parse progress safely`.

### Task 7: Add token-scoped CIS hold support and customer review UI

**Files:**
- Modify: `app/api/upload/statement-files/hold/route.ts` and its tests
- Modify: `components/upload/ParseProgressList.tsx`
- Modify: `components/upload/DocumentFamilyGroup.tsx` only if required for CIS grouping
- Modify: component tests

**Interfaces:**
- Hold requests accept `{ token, fileRef }`; the server resolves the opaque reference and records a CIS hold without accepting a document id/path.
- CIS group renders separately, never says “categorised,” and uses exact terminal polling semantics.

- [ ] **Step 1: Write failing component/route tests** for CIS grouping, waiting/reading/read/failed/held copy, opaque hold request, CIS-only polling, terminal stop, and old response rendering.
- [ ] **Step 2: Run focused component/hold tests** and verify RED.
- [ ] **Step 3: Implement the server hold resolver and additive UI projection**, reusing accessible existing file-row patterns and closed reason copy.
- [ ] **Step 4: Run focused component/API tests and `npm run typecheck`**; commit `feat(upload): show and hold CIS parse outcomes`.

### Task 8: Prove tax/recompute isolation and update operations documentation

**Files:**
- Create/modify focused tests around recompute/prepared-return input assembly
- Modify: relevant document-intake/operations documentation
- Modify: `docs/superpowers/specs/2026-09-18-cis-auto-parse-pipeline-design.md` only if implementation decisions changed

- [ ] **Step 1: Write failing tests** proving unreviewed parsed CIS figures cannot reach recompute/authorisation/PDF, while confirmed CIS gross/deductions and explicitly confirmed personal materials do reach the correct inputs.
- [ ] **Step 2: Run focused isolation tests** and verify RED.
- [ ] **Step 3: Implement the durable draft/review/confirmation store, customer review component/route, stale-review invalidation, and authorization/PDF gates.
- [ ] **Step 4: Document flags, sweep behavior, alerting, deliberate retry, rollback, and customer-visible reason vocabulary.
- [ ] **Step 5: Run focused tests and commit `docs(cis): document automatic pipeline operations`.

### Checkpoint: Complete feature behavior

- [ ] Focused backend, store, status, hold, UI, migration, and isolation tests pass.
- [ ] Bank/card parsing and categorisation tests pass unchanged.
- [ ] Code review covers correctness, security/privacy, architecture, and performance.

### Task 9: Full verification and runtime browser flow

**Files:**
- No planned source changes; fix only verified issues found by the required checks.

- [ ] Run `npm test`.
- [ ] Run `npm run typecheck`.
- [ ] Run `npm run lint`.
- [ ] Run migration tests and any repository database verification command.
- [ ] Run `npm run build`.
- [ ] Run `npm run preview` for Cloudflare/OpenNext behavior.
- [ ] Run relevant Playwright tests and use the real browser/DevTools workflow to upload CIS-only files, observe waiting → reading → success/failure, refresh/reopen the token, verify no admin click, and verify bank/card independence.
- [ ] Inspect console/network output for errors and confirm no sensitive fields are returned.
- [ ] Commit only verified fixes.

### Task 10: Review, PR, and merge

- [ ] Re-read the spec and plan against the final diff.
- [ ] Run `git diff --check` and inspect `git status` to preserve unrelated files.
- [ ] Request/perform code review with explicit findings and resolve all required issues.
- [ ] Push the feature branch and open a PR with architecture, privacy, rollback, and verification evidence.
- [ ] Wait for required CI checks; merge with the repository-approved squash workflow only after checks pass.
- [ ] Report the PR URL, merge commit, verification commands/results, runtime limitations, and rollback behavior.
