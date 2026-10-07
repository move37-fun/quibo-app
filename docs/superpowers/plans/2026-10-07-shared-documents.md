# Shared Documents Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Use one file inventory and reusable Documents table for CIS, bank and credit card statements across current upload and review views.

**Architecture:** Add generic documents, batches, links and parse attempts, backfill identities, then move upload and processing adapters onto a shared repository. Deploy compatible writing before canonical-only readers and contract the old schema last.

**Tech Stack:** PostgreSQL/Supabase, TypeScript, Next.js/React, existing shadcn table, Vitest, Playwright, Cloudflare/OpenNext.

**Spec:** `docs/superpowers/specs/2026-10-07-admin-records-and-documents-design.md`

## Global Constraints

All master-plan constraints apply. `DocumentType = 'cis' | 'bank' | 'credit_card'`. Preserve original private bucket/path, file index, timestamps, retry/lease behaviour and type-specific reconciliation. No arbitrary `other` type and no file copies.

## Review Focus

- Cross-source UUID collision preserves both batches and all references (Task 2).
- Repeated CIS receipts on one token create distinct batches without spending a repeatable link (Tasks 2–3).
- Failed dual write rolls back metadata and cleans only newly staged objects (Task 3).
- In-flight parse/backfill race preserves attempts and blocks concurrent active claims (Task 5).
- Status-read failure shows unavailable, not unparsed or categorised success (Task 6).

### Task 1: Define canonical inventory and repository

**Files:** Create `lib/documents/types.ts`, `lib/documents/store.ts`, `lib/documents/store.test.ts`, `lib/documents/upload-links.ts`, its test, and additive migrations. Modify `test/migrations.test.ts`; create `test/documents-migrations.test.ts` for isolated database integration fixtures.

**Interfaces:** Export `DocumentType`, `DocumentRecord` with spec fields in camelCase, `DocumentBatch` and `UploadLink` reflecting the preflight's current identity contract. `getDocumentStore(): DocumentStore`; `getById(id: string): Promise<DocumentRecord | null>`; `listForLead(leadId: string): Promise<DocumentRecord[]>`; `listPage(input: {leadId?: string; type?: DocumentType; offset: number; limit: number}): Promise<{rows: DocumentRecord[]; total: number}>`. Errors throw a controlled repository error, never return an empty successful result. `getUploadLinkStore()` provides the existing mint/resolve/revoke semantics over canonical links.

- [ ] Write store and migration tests: all three types, invalid type, negative size/index, unique bucket/path, unique batch/index, FK enforcement, empty inventory and forbidden anon/authenticated access. Verify the tests fail before implementation.
- [ ] Add `documents`, `document_batches`, `upload_links` and `document_parse_attempts`. Batch/link schema carries current consent, lease and identity-claim semantics discovered in preflight, never removed identity fields. Add created/receipt metadata, source-link association and existing duplicate hash identity. RPCs revoke PUBLIC/anon/authenticated and explicitly grant service-role execution. Implement memory and Supabase repository adapters.
- [ ] Run store/link and isolated SQL tests; full tests/lint, commit `feat: add shared document inventory`.

### Task 2: Backfill and reconcile legacy identities

**Files:** Add additive backfill migration, create `scripts/check-document-migration.ts` and `test/documents-migrations.test.ts` fixtures.

**Interfaces:** Temporary `document_migration_map(source_table text, source_id uuid, canonical_id uuid)` records parent mapping with unique source identity. Per-file document UUIDs are deterministically derived from canonical batch plus original file index. Export `checkDocumentMigration(): Promise<{ok: boolean; mismatches: string[]}>` from the read-only check script; output counts/IDs only, no credentials, token values or statement contents.

Required collision-fixture assertions:

```ts
expect(cisBatch.id).not.toBe(bankBatch.id);
expect(cisDocument.documentType).toBe('cis');
expect(cardDocument.documentType).toBe('credit_card');
expect(cardDocument.fileIndex).toBe(originalCardIndex);
expect(attempt.documentId).toBe(cardDocument.id);
expect(secondBackfillCounts).toEqual(firstBackfillCounts);
```

- [ ] Seed mixed bank/card arrays, pathless metadata, repeated CIS uploads, empty links, duplicate objects, orphan processing history and a CIS/bank UUID collision. Assert exact canonical object counts/types/paths/indices, no document for an empty link, and unchanged parse result IDs/timestamps. A malformed pathless entry must be reported for resolution before contraction, not silently dropped or fabricated.
- [ ] Implement idempotent mapping/backfill, including a fresh UUID for colliding source parents with all references mapped. Split link and receipt metadata. Copy parse attempts using the file identity resolved from legacy bucket/path. Preserve unexplained/unmapped records in the source and fail the verifier until resolved.
- [ ] Run the backfill twice and assert unchanged counts/identities. Run verification against isolated fixtures and read-only test schema. Full tests/lint, commit `feat: backfill canonical document records`.

### Task 3: Switch upload and credential writers compatibly

**Files:** Modify `lib/cis-documents/store.ts`, `lib/bank-statements/store.ts`, `lib/uploads/duplicates.ts`, associated tests, `lib/documents/store.ts` and `upload-links.ts`. Modify submission/link routes only where adapter inputs change: `app/api/cis-documents/`, `app/api/bank-statements/`, `app/api/dashboard/cis-documents/submit/route.ts`, `app/api/dashboard/bank-statements/submit/route.ts`, `app/api/admin/cis-documents/link/route.ts` and `revoke/route.ts`.

**Interfaces:** Existing public upload/store result shapes remain during compatibility. Canonical commit RPC receives the already-verified ownership, batch metadata and validated file metadata; atomically persists old and canonical metadata in the compatibility stage. Storage upload stays outside the DB transaction with existing cleanup compensation. Pipeline kickoff occurs only after metadata commits.

- [ ] Add regression tests across session, token and verified-customer doors: expiry/revocation, duplicate-only submissions, mixed types, rejected ownership, metadata write failure, repeated CIS receipts and original file order. Assert each success exists in both representations and failed writes create neither; preserve old already-committed objects.
- [ ] Implement transactional dual writes and canonical link mint/revoke/resolve, without relaxing existing route ownership checks. During the pre-migration state, use the existing writer only; use explicit schema/cutover configuration to select compatible behaviour, never swallow arbitrary database errors as schema absence.
- [ ] Deploy this compatibility stage independently of destructive migrations. Prove post-backfill uploads and revoked links using test fixtures with no real notifications. Full focused tests/lint and preview; commit `feat: write uploads through shared document storage`.

### Task 4: Move parse evidence and review onto canonical files

**Files:** Create `lib/documents/parse-store.ts`, its test; modify `lib/cis-documents/parsed-store.ts`, `lib/bank-statements/parsed-store.ts`, their tests, `lib/cis-documents/parse-target.ts`, bank/CIS parse routes and review loaders. Modify `lib/bank-statements/proposal-store.ts`, `file-decision-store.ts`, `lib/cis-documents/review.ts` and corresponding relationship migrations.

**Interfaces:** `recordDocumentParseAttempt(input: DocumentParseAttemptInput): Promise<boolean>` and `getDocumentParseAttempts(documentId: string): Promise<DocumentParseAttempt[]>`. Define a discriminated union by `DocumentType` using existing `ParsedCisStatement`, `ParsedBankStatement`, `ParsedCardStatement`, reconciliation codes and all existing model/usage/history fields. Preserve existing `FileReport` wire shape through adapters. Batch-level proposals reference generic batches; file decisions/review references resolve canonical documents.

- [ ] Write tests proving type/payload mismatch rejection, original append-only attempt ordering, failed then reconciled retry, credit-card semantics, proposal/latest-override preservation and held-review decisions. Assert unreconciled files never become categorisation inputs. Verify failure before replacing store queries.
- [ ] Implement shared parse persistence with typed adapters, preserve IDs and full model evidence, and migrate all review/proposal references. Update deeper review routes to resolve mapped canonical batch IDs; missing references produce controlled not-found, not empty-success pages.
- [ ] Run parse/proposal/review and route tests with both compatible and canonical schema fixtures. Full tests/lint, commit `feat: unify document parse evidence and review references`.

### Task 5: Switch pipelines and canonical-only callers

**Files:** Modify bank/CIS pipeline lease, steps, queue, scheduler, runner, kickoff and resume modules under `lib/bank-statements/` and `lib/cis-documents/`; modify `app/api/internal/statement-pipeline/` and `cis-statement-pipeline/` routes and tests. Modify `lib/dashboard/documents.ts`, `lib/admin/lead-detail.ts`, upload journey loaders and their tests; use preflight caller inventory as the completion list.

**Interfaces:** Existing pipeline orchestration contracts stay intact. All batch/file lookups now use `DocumentStore`; work selectors and stored references target generic batches/documents. Category-specific algorithms are retained, category-specific inventories are not.

- [ ] Add concurrent-claim and backfill/parse interleaving tests. Assertions: original processing index is unchanged after display sorting; an active claim excludes a second runner; crashed/expired claims retain existing retry policy; latest reconciled attempt prevents duplicate parsing; unreadable records do not disappear into empty results.
- [ ] Migrate leases/queues and all remaining journey/customer readers. Reconcile compatibility writes, stop legacy jobs, transfer/drain active claims and deploy canonical-only callers. Remove dual-writing logic only in this later app release.
- [ ] Prove session/token customer routes and scheduled/manual pipelines against canonical tables while legacy tables are still present but unavailable to the test client. Full tests/lint and preview, commit `feat: run intake and pipelines on canonical documents`.

### Task 6: Reuse Documents table across admin views

**Files:** Create `components/admin/DocumentsTable.tsx`, its test, `lib/admin/documents.ts`, its test, `app/admin/documents/page.tsx`, `app/api/admin/file-url/route.test.ts`; modify `components/admin/LeadDocuments.tsx`, its test, `FileLink.tsx`, its test, `app/api/admin/file-url/route.ts`, `app/api/dashboard/documents/file-url/route.ts`, its test, lead page, `lib/admin/nav.ts`, `palette-items.ts`, `tables.ts` and their tests. Delete old CIS/bank list pages; keep tested statement-review deep-link compatibility.

**Interfaces:** `DocumentTableRow` contains canonical document/batch/lead IDs, name/type, receipt/account/period/MIME/size, metadata-only parse status and batch-labelled categorisation status. `loadAdminDocuments(input: {leadId?: string; type?: DocumentType; offset: number; limit: number}): Promise<{rows: DocumentTableRow[]; total: number}>`. `DocumentsTable({rows, showLead, ...existingPagingAndActionProps})` renders the same rows globally and per lead. Audit file access accepts canonical `documentId`, resolves bucket/path server-side and retains current TTL/audit failure behaviour.

- [ ] Add UI/loader tests for All/CIS/Bank/Credit card filters, lead scoping, sorting without parse-index mutation, empty inventory with a pending link, read failure labelled unavailable, CIS not expense-categorised, and metadata-only serialization. Assert both pages render the shared component. File-link tests cover synchronous tab creation, opener null and closure on audit failure.
- [ ] Implement the shared table/projection, replace sidebar destinations with Documents, keep upload-link action above the lead list and expose live parse controls through existing ParseRunner integration. Preserve semantic styles and keyboard accessibility. Status evidence remains derived from stored records, not a mutable optimistic success flag.
- [ ] Run UI/route tests and real-browser checks on desktop/mobile: filters, actual file click, upload link controls, parsed status refresh and authorised review. Record page errors and table overflow behaviour. Full tests/lint, commit `feat: share documents table across admin views`.

Focused UI verification: `npm test -- components/admin/DocumentsTable.test.tsx components/admin/LeadDocuments.test.tsx components/admin/FileLink.test.tsx lib/admin/documents.test.ts app/api/admin/file-url/route.test.ts app/api/dashboard/documents/file-url/route.test.ts`; expected all pass. Browser verification uses an authenticated test admin or isolated synthetic fixture with intercepted requests; no production credentials or customer email are required.

### Task 7: Contract superseded document schema

**Files:** Add contraction migration only after Task 5's deployed switch; modify `test/documents-migrations.test.ts`, `test/migrations.test.ts`, schema types, privacy inventory and document runbooks. Remove migration map/temporary adapters and obsolete store implementations, retaining type-specific validators/processors.

**Interfaces:** Final executable callers have no reads/writes to `cis_documents`, `bank_statement_uploads`, `parsed_cis_statements`, `parsed_statements` or old metadata RPCs. One canonical inventory and one parse-attempt store remain. Any retained pipeline tables must point to generic batches/documents with valid constraints.

- [ ] Add end-to-end isolated contraction tests: backfill, canonical upload, parsing/review, explicit legacy drops, then all workflows again. Assert zero dangling database references, no remaining legacy tables, preserved counts/IDs/evidence, valid grants and revoked/expired link behaviour.
- [ ] Back up legacy data outside the active schema and obtain read-only verifier success. Confirm deployed jobs have no legacy writes. Move reviewed contraction SQL into migrations in a later release; drop dependencies explicitly and retire mapping/adapters after their last use.
- [ ] Run full checks and Cloudflare preview, regenerate types and update the erasure map. Prepare the final PR and schema evidence, marking contraction complete only if applied and verified on test. Commit `feat: retire superseded document tables`.
