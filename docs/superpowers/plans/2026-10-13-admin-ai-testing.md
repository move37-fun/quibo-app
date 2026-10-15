# Admin AI Testing and Canonical Documents Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Give admins a private AI testing and prompt publishing workflow while moving every document path to the canonical schema and removing unused document and AI testing schema.

**Architecture:** First finish the existing canonical document migration across customer and admin paths. Then add flagged test leads, run-scoped evidence, immutable prompt versions, comparison-gated publication, and the admin interface. Expand and cut over before a separate, verified contraction release; historical migration files stay intact.

**Tech Stack:** Next.js 16, React 19, TypeScript, Supabase PostgreSQL and private Storage, Anthropic, Vitest, Playwright, shadcn/ui base-nova on Base UI, Cloudflare Workers/OpenNext.

**Spec:** `docs/superpowers/specs/2026-10-13-admin-ai-testing-design.md`

## Global Constraints

- Work from the target branch's latest code and migrations. The design branch started before `20261012160000_paid_case_document_lock.sql`; integrate that migration and preserve its lock when moving to canonical documents.
- Use `upload_links`, `document_batches`, `documents`, and `document_parse_attempts` for customer and test paths. The four legacy tables are migration sources only after cutover.
- Keep every upload proof, consent rule, PDF-only upload limit, file/count/size cap, duplicate rule, paid-case lock, retry lease, private bucket, and append-only evidence rule.
- Test cases have `is_test = true`, `consent = false`, `consent_method = 'admin_test'`; they create no account, token, notification, payment, or conversion event. Staff download and reupload customer files as separate private objects.
- The editor changes only prompt instruction text. Schemas, reconciliation, taxonomy, deterministic exclusions, and customer confirmation remain code-owned. Categorization keeps static cached instructions separate from dynamic merchant groups.
- Every Anthropic transmission needs the existing fail-closed audit gate. Keep secrets, document bytes, and raw model responses out of request snapshots and logs.
- Test data remains until admin deletion; deletion removes sensitive copies and results while retaining only minimal audit/publication facts.
- Use new uniquely numbered migrations, RLS and service-role-only access; revoke function execution from `public, anon, authenticated`, then grant `service_role`. Do not edit applied migrations or write to `supabase-live`.
- Use existing semantic tokens and Base UI `render` conventions. Check shadcn Studio MCP composition during UI work; its availability was verified during design review.
- Each task starts with a failing focused test, then implementation and a passing focused test. Commit each reviewed task. Before a PR run `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, and `npm run preview` for Worker paths.

## Review Focus

- A bank and card file with similar names or hashes must retain distinct canonical document IDs, types, ordered indices, and parse attempts (Tasks 2, 5).
- One failed file must leave successful siblings inspectable and must block categorization only for the affected unreconciled statement family (Tasks 5, 11, 14).
- A resumed or repeated test run must use its pinned manifest and its own parse/proposal rows, even if another run completed later (Tasks 10–11).
- A publish race or changed baseline must reject the old comparison; a document, setting, schema, tax-year, or other-prompt mismatch must also reject it (Task 13).
- Storage deletion failure must leave a retryable case and never report a completed deletion while a private object remains (Task 17).

## Delivery sequence and preflight

- [x] Read this spec and the target branch rules. Compare target branch commits, migration versions, generated types, and deployed test schema. Inventory current SQL dependencies and runtime references to all six legacy/migration-only tables, compatibility view/functions, document IDs, and lead counting queries. Record the inventory and schema state in `docs/superpowers/work/2026-10-13-ai-testing-preflight.md`; do not infer emptiness from the absence of customers.
- [x] Establish an isolated local Supabase database for migration tests. Include representative retained legacy links, bank/card/CIS files, parsed attempts, account associations, and unresolved migration issues. `check_document_inventory()` must be clean before contraction. Use the existing `test/documents-migrations.test.ts` harness; never aim destructive verification at shared test or production.
- [x] Stage releases in order: **A** additive canonical and AI schema compatible with the old Worker; **B** canonical-only Worker and AI testing, while legacy tables still exist; **C** contraction migration after B is deployed, old jobs are drained, backfill/parity checks pass, and a fresh dependency audit finds no live callers. A PR containing C does not prove that B has deployed.

## Phase A: Finish the canonical document flow

### Task 1: Canonical token readers during compatibility

**Files:** Modify `lib/cis-documents/store.ts` and its tests; verify the existing mirror with `test/documents-migrations.test.ts`.

**Interfaces:** CIS token status, lead lookup and returning-lead lookup read `upload_links`; legacy mint, revoke, identity claim and file commit remain compatible only until Task 2 moves them together. Existing route result types remain stable.

- [x] Add failing tests for canonical-only token status, claimed but repeatable lead lookup, latest live link after a newer revoked link, and a link with no file row. Keep existing expiry/revocation tests.
- [x] Switch those readers to `upload_links`; preserve server-side lead resolution and existing route proofs. Record that the mirror keeps legacy writer state in sync until Task 2.
- [x] Run `npm test -- lib/documents/upload-links.test.ts lib/cis-documents/store.test.ts test/documents-migrations.test.ts`; expect pass. Commit `refactor: use canonical upload links`.

### Task 2: Additive canonical upload primitives

**Files:** Modify `lib/documents/store.ts` and its tests; add `supabase/migrations/20261013150000_canonical_document_upload.sql` and `test/canonical-document-upload.test.ts`. Keep customer writers on the legacy compatible RPC until Tasks 3–6 have moved processors and readers.

**Interfaces:** Add `commitDocumentUpload(client, input: VerifiedCustomerUpload): Promise<CommittedUpload>` and service-role-only `commit_canonical_document_upload(flow,leadId,bucket,batchId,token,files,metadata)` plus `claim_canonical_upload_identity(...)`. These are additive and unused until Task 6; Task 9 extends the commit primitive with an admin-test variant after `leads.is_test` exists.

- [x] Add failing isolated SQL tests for mixed bank/card identities without a legacy row and an encrypted, single-use canonical identity claim. Add an adapter test for the exact RPC request/receipt contract.
- [x] Implement additive atomic batch/file/fingerprint commit with the paid-case lock and canonical identity RPC. Leave old RPC and writers intact for the deployed Worker.
- [x] Run `npm test -- lib/documents/store.test.ts test/canonical-document-upload.test.ts test/documents-migrations.test.ts` with the guarded local migration database; expect pass. Commit `feat: add canonical upload primitives`.

### Task 3: Canonical parse evidence and selection

**Files:** Create `lib/documents/parse-store.ts` and `lib/documents/parse-store.test.ts`; modify `lib/bank-statements/parsed-store.ts`, `lib/cis-documents/parsed-store.ts`, `lib/cis-documents/parse-target.ts` and their tests.

**Interfaces:** `recordDocumentParseAttempt(input: ParseAttemptInput): Promise<string>` appends validated evidence to `document_parse_attempts`; `listDocumentParseAttempts(input: {documentId: string}): Promise<ParseAttempt[]>` retains exact document type and ordering. Task 11 adds the run filter after its schema exists. Read errors throw; an empty result means a successful read with no attempts.

- [x] Add failing tests for bank/card/CIS type matching, failure then retry, append-only history, file index and storage path preservation, and a read failure.
- [x] Replace legacy parsed-table reads/writes; keep existing validators, model/usage/hash evidence and review result shape.
- [x] Run both parsed-store suites and the new store suite; expect pass. Commit `refactor: use canonical parse attempts`.

### Task 4: Canonical pipeline claims and recovery

**Files:** Modify bank/CIS pipeline lease and bank queue adapters, their tests, and add canonical claim, budget and queue SQL. Task 5 switches runners/resume together with canonical batch readers; Task 6 replaces the customer retry RPC with canonical file IDs.

**Interfaces:** Pipeline claim and resume inputs use canonical `document_batches.id` and `documents.id`; leases retain their existing exclusivity and retry limits. Missing/unreadable canonical records produce operator-visible failure, never an empty success.

- [x] Add failing tests for concurrent claim, expired lease, crash/retry, paid lock, no duplicate parse after a reconciled attempt, and an unreadable batch.
- [x] Switch claim, cap and recovery selectors and RPCs to canonical IDs. Preserve existing auto/manual admin triggers when Task 5 switches their batch readers.
- [x] Run pipeline lease/runner/resume tests and isolated migration tests; expect pass. Commit `refactor: claim canonical document work`.

### Task 5: Bank, card, and CIS processing cutover

**Files:** Modify the bank statement store's shared batch/signed-URL readers, `customer-processing.ts`, CIS review, and pipeline tests. The bank/card/CIS runners and proposal store consume those shared adapters already, so their runtime call sites need no duplicate selector.

**Interfaces:** Processing resolves ordered active manifests and signed URLs from `documents`, reads attempts through Task 3, and writes proposals against canonical batch/document IDs. Its existing reconciliation and categorization functions remain authoritative.

- [x] Add mixed-family tests: identical display names with distinct file hashes keep separate identities; identical hashes follow the existing duplicate policy; a failed bank does not hide a good card, and an unreconciled family does not reach categorization.
- [x] Replace legacy batch/file/result lookups, preserving file order, account grouping, validation, and per-family status.
- [x] Run pipeline/review/proposal suites; expect pass. Commit `refactor: process canonical document manifests`.

### Task 6: Document mutation and downstream read cutover

**Files:** Modify `lib/bank-statements/{store,document-removal,proposal-reuse,file-decision-store}.ts`, `lib/cis-documents/store.ts`, `lib/documents/upload-links.ts`, `lib/uploads/duplicates.ts`, `lib/dashboard/documents.ts`, `lib/admin/{documents,lead-detail,overview,journey-counts,files,bank-parse-view,cis-parse-view}.ts`, `lib/case-status/store.ts`, `lib/upload/cis-arrival.ts`, `lib/live-questions/case-proposals.ts`, `app/admin/ai-review/page.tsx`, `app/api/admin/ai-review/labels/route.ts`, `app/api/dashboard/documents/file-url/route.ts`, `app/api/upload/document-files/remove/route.ts`, associated tests, and canonical replacement/reuse/remove/retry/paid-lock SQL functions. Include all further callers from preflight.

**Interfaces:** After Tasks 3–5 can process canonical documents, every customer door mints and claims canonical links, commits through Task 2's RPC, and starts its existing pipeline with canonical IDs. Every file link, hold, remove, replacement, retry, proposal reuse, journey status, AI review/label, and count resolves canonical IDs. Keep existing route contracts; status read failure is unavailable, never unparsed.

- [x] Add failing tests for all customer session/token/verified-case doors, CIS repeats, duplicate files, storage cleanup on commit failure, encrypted one-time identity, authorized signed URLs, held files, removal/reindexing, proposal reuse, retry, paid lock, status read failure, and both customer/admin page loaders.
- [x] Switch writers, duplicate indexing, remaining readers and SQL functions found in preflight; rewrite `list_documents_page` over canonical records while preserving its interface. Preserve automatic kickoff and route ownership checks.
- [x] Run affected tests and `rg` on runtime `app/`, `lib/`, current SQL definitions for the four legacy names; expect no live read/write dependency. Commit `refactor: cut document readers and mutations over`.

### Task 7: Canonical parity gate before AI testing

**Files:** Modify `test/documents-migrations.test.ts`; create `scripts/check-canonical-documents.ts`; update `docs/superpowers/work/2026-10-13-ai-testing-preflight.md`.

**Interfaces:** The read-only check reports counts/IDs and mismatch categories for links, documents, attempts, account links, encrypted identity presence, receipt/consent state, type/order/path and unresolved issues; it prints no token, PII, or document text.

- [x] Add failing isolated fixtures for a bank/CIS source UUID collision, repeat backfill, late customer upload, unresolved issue, and a canonical-only upload with the legacy tables inaccessible.
- [x] Implement the verifier and exercise customer upload/parse/review/paid-return paths through the canonical code tests while legacy tables are still present.
- [x] Run the verifier against the deployed target before contraction; local tests and exact pending prerequisites are recorded in the preflight. Commit `test: verify canonical document parity`.

## Phase B: Admin testing and prompt publication

### Task 8: AI testing schema and lead isolation

**Files:** Add `supabase/migrations/<unique-version>_ai_testing_foundations.sql`; modify `test/documents-migrations.test.ts`, `test/migrations.test.ts`; create `lib/ai-testing/types.ts`.

**Interfaces:** Add `leads.is_test boolean not null default false`, index its listing path, allow `consent_method = 'admin_test'`, add `ai_test_runs`, `ai_prompt_versions`, and nullable `test_run_id` on parse attempts/proposals. A unique active-published constraint and one-active-run-per-case constraint are database enforced; customer evidence keeps null run IDs.

- [x] Add failing SQL tests for RLS/grants, constraints, FK integrity, version uniqueness, active-run exclusion, and existing leads defaulting false.
- [x] Add only necessary run/version/provenance fields from the spec; keep large payloads and bytes out of run rows. The repo's generated database types are ignored and no linked target schema is available yet; regenerate them when the migration is applied to the target.
- [x] Run isolated SQL/migration tests; expect pass. Commit `feat: add AI testing schema`.

### Task 9: Test cases, uploads, and contact isolation

**Files:** Create `lib/ai-testing/cases.ts`, `lib/ai-testing/cases.test.ts`, `app/api/admin/ai-testing/cases/route.ts`, `app/api/admin/ai-testing/cases/[id]/documents/route.ts` and route tests; modify customer contact/payment entry points identified by preflight.

**Interfaces:** `createTestCase({name,taxYear,actorId})`, `uploadTestDocuments({caseId,files,actorId})`, and `listTestCases()` require admin proof plus `is_test`; this task extends Task 2's canonical commit with a server-trusted admin-test variant and returns canonical IDs. Generated contact values are non-deliverable.

- [x] Add failing tests for unauthorized and ordinary-case IDs, PDF/count/size limits, mixed typed files, repeated additions, no link/consent/account/message/event/payment, and separate bucket/path after staff reupload.
- [x] Implement case and upload services/routes with admin audit entries and fail-closed contact/payment guards.
- [x] Run case/route and contact-path tests; expect pass. Commit `feat: create isolated admin test cases`.

### Task 10: Immutable prompt registry and exact request assembly

**Files:** Create `lib/ai-testing/{prompts,request-snapshot}.ts` and tests; modify `lib/statement-parse/{bank-statement,card-statement,cis-statement}.ts`, `lib/expense-categorize/protocol.ts`, `lib/anthropic/{parse-statement,categorize-groups}.ts` and their tests.

**Interfaces:** `resolvePromptVersion(input: {kind: PromptKind; scope: {kind:'live'; batchId:string} | {kind:'admin_test'; runId:string; draftId?:string}})` accepts a trusted server-side scope, allows drafts only for admin runs and fails closed; `assembleRequest(input): {sdkBlocks,snapshot,schemaHash,settingsHash}` feeds both transport and preview, with bytes omitted from snapshot. Live batches pin active IDs before their first call. Seed four published versions with byte-equivalent current instructions.

- [x] Add failing tests for seeded text parity, invalid/blank/oversized or rule-leaking drafts, malformed placeholders, missing active version, mid-batch publish, static cache block separation, and snapshot equality to sent SDK text order.
- [x] Move editable instructions behind immutable versions; render the category menu from `config/expense-categories.ts` into a required code-owned placeholder so a taxonomy change cannot leave a saved menu stale. The seeded versions must assemble byte-equivalent requests. Return snapshots for Task 11 to persist before test-run sends, with no API keys or document bytes.
- [x] Run parser, categorizer and request assembly tests; expect pass. Commit `feat: version and snapshot AI prompts`.

### Task 11: Saved, run-scoped execution

**Files:** Create `lib/ai-testing/{runs,run-worker}.ts` and tests; modify bank/CIS pipeline runner and proposal store tests; add `app/api/admin/ai-testing/cases/[id]/runs/route.ts` and tests.

**Interfaces:** `startTestRun({caseId,documentIds,promptVersionIds,actorId})` atomically pins document IDs/hashes/order/batches, tax year, settings, schemas and versions; `advanceTestRun(runId)` resumes only that manifest, extends Task 3's attempt selection with `testRunId`, persists assembled snapshots before transmission, and writes `test_run_id` to attempts/proposals with model proposals and deterministic overrides separately identifiable. A failed call remains a saved partial/failed run.

- [x] Add failing tests for one active run, customer-case rejection, explicit reparse, own-run-only attempt/proposal selection, crash/resume after another run, per-file failure visibility, and no categorization after failed reconciliation.
- [x] Reuse the canonical parse → reconcile → categorize path with run context, without customer kickoff or fallback to latest batch evidence; audit before every Claude call.
- [x] Run run-worker, pipeline and route tests; expect pass. Commit `feat: save isolated AI test runs`.

### Task 12: Results, comparison, and prompt draft APIs

**Files:** Create `lib/ai-testing/{results,compare}.ts` and tests; add `app/api/admin/ai-testing/{runs/[id],comparisons,prompts}/route.ts` and tests.

**Interfaces:** `loadRunResults(runId)` joins only pinned files, attempts and proposals; `compareRuns(leftId,rightId)` aligns document ID, line identity/position and merchant group, returns changed/unchanged fields and failures, never an accuracy score. Prompt draft save creates immutable revisions once a version was used.

- [x] Add failing tests for partial runs, same-case-only comparison, changed extracted values, category/confidence/reason, rule override versus model proposal, file failure, editable internal run note, historical request snapshots, and non-admin/customer-case access.
- [x] Implement admin-only projections and draft APIs; show model's short group reason separately from deterministic rule changes and confirmed customer choices.
- [x] Run results/compare/route tests; expect pass. Commit `feat: inspect and compare saved AI runs`.

### Task 13: Comparison-gated publication

**Files:** Create `lib/ai-testing/publish.ts` and tests; add `app/api/admin/ai-testing/publish/route.ts` and route tests; extend the foundations migration or add a unique new migration for transactional publication RPC and minimal tombstone evidence.

**Interfaces:** `openComparison({draftRunId,baselineRunId,actorId})` records a server-side view receipt after returning the comparison; `acknowledgeComparison({draftRunId,baselineRunId,actorId})` requires that receipt and persists acknowledgment; `publishPrompt({draftId,draftRunId,baselineRunId,actorId})` transacts the active-pointer swap, stale-baseline check and audit/publication evidence. Rollback creates a new publication of old immutable text under the same rule.

- [x] Add focused service, route and isolated SQL tests for view/acknowledgment, mismatched manifest, tax year, schema and other versions, changed documents, stale baseline, duplicate publish and missing audit. The SQL contract also checks edited-kind reconciliation and categorization proposals; a dedicated category fixture remains useful when the UI is exercised.
- [x] Implement comparison validation in the transaction; require a change note and a successful edited-kind result in both runs. Preserve pinned in-flight versions and prior prompt text.
- [x] Run publication and isolated SQL tests; expect pass. Commit `feat: gate prompt publication on comparison`.

### Task 14: Admin AI testing interface and rules panel

**Files:** Add `app/admin/ai-testing/page.tsx`, `components/admin/ai-testing/{CasesTab,RunDetail,PromptsTab,RulesTab}.tsx` and tests, `lib/ai-testing/rules-descriptor.ts` and its test; modify `lib/admin/nav.ts`.

**Interfaces:** Tabs expose cases/runs, prompts, and rules. Case detail uploads typed PDFs, starts runs and shows per-file evidence. Prompt detail shows the exact request preview, saved comparison acknowledgment and publish confirmation with both run IDs and hashes; rules never become prompt text.

- [x] Add focused component tests for typed uploads, partial runs, signed PDF access, model versus code badges, comparison acknowledgment and publication. Derive displayed taxonomy and exclusion counts from source constants.
- [x] Inspect shadcn Studio MCP's application-shell composition, then build with repository `components/ui` and admin semantic tokens.
- [x] Run component/page tests and an authenticated browser pass at narrow and desktop widths in admin dark mode; local tests and authenticated staging workflow pass; release evidence is in the preflight record. Commit `feat: add AI testing admin tab`.

### Task 15: Leads filtering and reporting isolation

**Files:** Modify `app/admin/leads/page.tsx`, `components/admin/{AdminTablePage,DataTableClient}.tsx`, `lib/admin/{data,tables,overview,journey-counts}.ts`, relevant tests and export/report query files found in preflight.

**Interfaces:** `queryLeads({includeTest,search,sort,page,pageSize})` applies `is_test = false` before server-side search/count/sort/pagination by default; `includeTest` widens the query. The AI testing list stays `is_test = true`.

- [x] Add isolated SQL coverage beyond 2,000 real rows plus flagged tests; cover default/search/count/sort/page and explicit inclusion. Add list/filter, funnel and CSV tests and a Test badge in lead detail.
- [x] Add server paging mode to the existing table, retaining column layout controls; use the Leads RPC and Filters choice. CSV exports the current server-filtered page and states that scope explicitly.
- [x] Run Leads, overview, journey and export tests; expect pass. Commit `feat: separate test leads from reporting`.

### Task 16: Real-browser and Worker verification

**Files:** Add `e2e/admin-ai-testing.e2e.ts` and a dedicated `playwright.admin.config.ts` for an isolated seeded Supabase/admin session; update `docs/superpowers/work/2026-10-13-ai-testing-preflight.md` with evidence. The existing `playwright.config.ts` intentionally runs without Supabase and cannot exercise authenticated admin APIs.

**Interfaces:** This verifies the main workflow before the deletion task; release B is complete only after Task 17's deletion checks also pass.

- [x] Add a dedicated authenticated browser harness (executed on authorized staging) for create → mixed upload → run → inspect → draft → baseline run → compare/acknowledge → publish, plus Leads filter; use authorized sample files and no customer contact sends. Keep the deletion browser check with Task 17, after deletion exists.
- [x] In staging, verify a normal customer token/session document flow and a real multi-file admin run, including reconciliation arithmetic, proposal reasons, request snapshot, paid lock and signed URLs. Compare extracted values manually; do not claim an accuracy score.
- [x] Run `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm run preview`, migration tests and targeted Playwright. Record actual outputs, schema version and deployment state. Commit `test: verify AI testing and canonical flow`.

## Phase B continued: Manual deletion

### Task 17: Retriable test-case deletion

**Files:** Create `lib/ai-testing/delete-case.ts` and tests; add `app/api/admin/ai-testing/cases/[id]/route.ts` and tests; add a scoped purge migration for append-only test evidence.

**Interfaces:** `deleteTestCase({caseId,actorId}): Promise<{status:'deleted'|'retry_required';remainingObjectCount:number}>` checks `is_test`, removes private objects and sensitive derivatives, then lead/batch/file rows; minimal audit and publication tombstones retain IDs/hashes/outcome/time only.

- [x] Add service/route/component and isolated SQL tests for ordinary-case refusal, active upload/worker refusal, storage failure/retry, DB failure, sensitive evidence removal, customer append-only protection and retained audit/publication tombstones.
- [x] Add a scoped purge, upload lease and deletion marker, with a clear confirmation/retry UI and no expiry job. Storage API removes registered and orphan objects; the SQL purge independently refuses while Storage metadata remains.
- [x] Local deletion and isolated SQL tests pass; committed `769b6496` (`feat: delete AI test cases safely`).
- [x] Run the authenticated browser confirmation/retry path against the seeded/deployed target.

## Phase C: Schema contraction

### Task 18: Dependency audit and destructive contraction

**Files:** Add `supabase/migrations/<unique-later-version>_contract_document_inventory.sql`; modify `test/documents-migrations.test.ts`, `test/migrations.test.ts`, `lib/privacy/erasure-map.ts`, generated database types and relevant `.claude/rules/` documentation.

**Interfaces:** Final runtime has no dependency on `cis_documents`, `bank_statement_uploads`, `parsed_cis_statements`, `parsed_statements`, `document_migration_map`, `document_migration_issues`, or `document_inventory_compatibility`. Retain columns only with a documented reader, writer, constraint, audit or retention purpose.

- [x] Before writing drops, inspect retained rows, `document_migration_issues`, `check_document_inventory()`, current function/view/trigger/index/FK dependencies, and runtime `rg` results; prove release B is deployed and old jobs are drained. Record each proposed column drop with its evidence.
- [x] Add failing isolated migration tests that backfill representative data, perform a late customer upload, contract, and rerun bank/card/CIS parse, review, retry, removal, file access and paid-case lock. Assert no dangling objects or public grants.
- [x] Drop the six replaced/migration-only tables and obsolete mirror/backfill/check objects in a separately deployed migration; replace any remaining compatibility view/RPC with canonical SQL before dropping the view. Drop only proven-unused domain columns, indexes, functions and app adapters; preserve historical migration files.
- [x] Run migration tests, full repository checks and Worker preview against the contracted local schema; update docs/types and record applied-versus-pending deployment evidence. Commit `refactor: retire legacy document schema`.

## Completion evidence

- [x] Report the exact commits/PRs and which of A, B and C actually deployed. A locally passing contraction migration is still pending until applied and verified in the target environment.
- [x] Recheck every spec acceptance criterion against the focused tests, browser evidence and schema inventory. Confirm no timer deletes test data, no customer path selects a draft, and no source-case link or server copy action was introduced.

Retry verification: fresh whole-branch review findings fixed; 6,062 unit/integration tests pass, plus 11 serial isolated SQL tests. Build and local Worker startup pass. Authenticated browser execution, target parity and release C remain pending; see the preflight evidence for exact release state.


## Completion record

A/B deployed through PRs #695/#696. Authenticated staging workflow, customer token/session uploads, signed files, prompt restoration and deletion pass. C verification and target-specific deployment gate are complete; cleanup PR and its deployment record contain the final target evidence. Production remains unchanged. See the [verification record](../work/2026-10-13-ai-testing-preflight.md) for schema inventory, tests and rulings.
