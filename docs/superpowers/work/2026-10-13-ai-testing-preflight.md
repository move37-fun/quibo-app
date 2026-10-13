# AI testing implementation preflight

13 October 2026. Worktree: `/private/tmp/quibo-ai-test-design`, branch `docs/ai-parser-test-bench-design`.

## Branch and baseline

- Merged `origin/develop` at `097574f5` before code changes. This includes `20261012160000_paid_case_document_lock.sql` and its customer upload guards.
- `npm test`: 485 files passed, 4 skipped; 5,971 tests passed, 23 skipped. Existing Vitest config warning and jsdom navigation messages did not fail the run.
- The worktree is linked and isolated from the main checkout. Existing generated inventory and backfill migrations are present.

## Canonical and legacy inventory

- Canonical: `upload_links`, `document_batches`, `documents`, `document_parse_attempts` from `20261007170000_shared_document_inventory.sql`.
- Migration-only: `document_migration_map`, `document_migration_issues`, mirror triggers, `backfill_document_inventory()`, `check_document_inventory()`, `document_inventory_compatibility`, and `list_documents_page()` from `20261007180000_document_inventory_backfill.sql`.
- Legacy storage: `cis_documents`, `bank_statement_uploads`, `parsed_cis_statements`, `parsed_statements`. At the baseline, runtime references remained in 38 `app/` and `lib/` files, including token upload, bank/CIS stores, pipeline, review, admin/AI review, dashboard, removal, duplicates and case status. The exact `rg` inventory is the cutover checklist; historical migrations remain untouched.
- Later SQL still refers to legacy parent IDs: `20261008110000_reuse_document_readings.sql` and `20261012160000_paid_case_document_lock.sql`. Canonical replacement RPCs must retain their behavior before old tables can be dropped.
- Leads use a generic capped client-side table today. `is_test` must be applied before search, count, sort and pagination. Overview, journey and export queries need independent review.

## Schema verification status

- Docker Desktop was started. The default `supabase start` ports were occupied by an unrelated project, so its containers were left untouched. The existing isolated `supabase_db_quibo-admin-records` fixture database on loopback port 55439 is available through the repository's guarded `test/helpers/migration-db.ts`; all five `test/documents-migrations.test.ts` rollback fixtures passed against it. No destructive SQL has been applied.
- Migration test files that apply DDL to this one fixture database must run with Vitest `--no-file-parallelism`; concurrent files deadlocked against each other's rolled-back catalog writes. The serial run passed.
- No Supabase MCP is available in this worktree's tool set. The shared test and production schemas have not been inspected in this implementation turn. Do not treat an unverified local model as deployed schema evidence.
- Before contraction, start an isolated database, test backfill and parity with representative retained records, inspect `document_migration_issues`, audit current SQL dependencies and confirm the canonical Worker has deployed. Production stays read-only.

## Canonical cutover verification (Task 7)

- Release A code now uses canonical upload links, batches, documents, attempts, queue state, removal and retry. Task 6 checks: `npm test` reported 489 files passed, 7 skipped; 5,979 tests passed, 31 skipped. `npm run typecheck` passed. `npm run lint` passed with existing warnings. These are local code checks, not a deployed Worker result.
- `MIGRATION_TEST_DATABASE_URL=postgresql://localhost:55439/postgres npm test -- test/documents-migrations.test.ts --no-file-parallelism`: 6 fixtures passed. They include colliding CIS/bank source UUIDs, repeat backfill, late upload, unresolved mapping issues and a canonical-only upload that remains readable under `service_role` after revoking legacy table access.
- `npm test -- scripts/check-canonical-documents.test.ts`: 5 tests passed. The read-only checker compares link state and encrypted-field presence, source-to-canonical file type/order/path, account links, attempt evidence and unresolved issues. Its output contains counts, IDs and mismatch categories only.
- `npx tsx scripts/check-canonical-documents.ts` exited 2 because `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are absent. No shared test or production schema parity result exists yet. Before release C, apply A then B to the target, run this checker with the target's service-role credentials, require `ok: true`, inspect every unresolved issue and confirm no old Worker or queued job still uses legacy tables. Keep the actual target schema version and checker output with the release record.

## AI testing and reporting implementation

- Task 13: `ba82df9a` adds database comparison receipts, acknowledgment and transactional audit/publication. Focused service/route checks and the isolated SQL fixture pass; the full suite at this point reported 6,037 passing tests. Publication checks saved manifests, current file identity, settings/tax year, schemas, other prompt IDs, latest reconciled evidence, category results and stale baseline.
- Task 14: `17c2af1f` adds the admin workspace and canonical case detail API. Studio MCP returned application-shell metadata successfully. Component tests exercise typed files, partial results, authorized PDF access, comparison acknowledgment and publication confirmation. Typecheck and lint pass. Authenticated browser and staging runtime checks remain pending because no target schema or signed-in admin session is available.
- Task 15 ruling: use the existing table's column layout controls with server search/sort/page state. Export the explicitly labelled current page through an audited server endpoint — avoids a client pretending it has every row after the move to server pagination; cost if wrong: staff need multiple page exports for a large filtered set.
- Task 15 SQL fixture includes 2,005 customer rows and 20 test rows. Default counts/pages/search exclude tests before limits; explicit inclusion and sorting pass. Overview document counts join to customer leads; journey proposals exclude run-scoped test evidence; signup reporting and normal palette search exclude flagged tests.
- Task 17: scoped deletion blocks active upload/worker leases, marks the test case, refuses new work and comparisons, removes all files below its private test prefixes (including failed-upload orphans), then transacts result/label/document/run purge with an audit insert and content-free prompt tombstones. SQL independently checks `storage.objects` is empty. Service, API and confirmation/retry component tests pass; the isolated SQL fixture proves customer append-only guards survive and missing audit rolls back the purge. Canonical signed-file audit now uses document IDs so deleted test copies leave no file paths in durable audit records. The erasure policy now includes AI runs and canonical processing state.

## Retry session verification and final review

- Fresh whole-branch review identified four release-blocking/important issues: JSONB key order falsely rejecting pinned settings, stale contracts leaving an active run permanently blocking its case, durable parse audit subjects retaining test filenames, and full-year upload/run limits disagreeing. All four were reproduced and fixed with focused regression tests. Settings now compare fields; a leased stale run finishes failed with `contract_changed`; bank/card/CIS test audits retain document IDs; runs accept up to 100 files and the UI selects complete batches. A separately versioned additive migration widens the SQL run cap. No historical migration was rewritten.
- Added the missing internal run-note editor with a PATCH regression test. Extraction and request evidence remain immutable.
- `npm test`: **511 files passed, 11 skipped; 6,062 tests passed, 39 skipped**. A prior parallel run timed out on an unchanged questions-preview test while typecheck was running; that file passed alone and the full suite passed when run independently. No timeout or unrelated implementation was changed.
- `npm run typecheck`: passed. `npm run lint`: passed (five existing warnings and three infos). `git diff --check`: passed.
- Serial isolated SQL check: **11 tests across five files passed**, covering run manifests including a 26-file full-year batch, publication, deletion, Leads pagination beyond 2,000 rows and migration grants/version constraints.
- `npm run preview -- --port 8797 --inspector-port 9237`: Next production build and OpenNext Worker build passed; Wrangler started on localhost:8797. Port 8787 belongs to another process. The local Gotenberg binding is not connected. Homepage returned 200 and Chromium loaded it without page errors. Admin routes correctly remained 404 with the local admin flag unset. This proves local Worker startup, not authenticated admin behavior or PDF rendering.
- `playwright.admin.config.ts` and `e2e/admin-ai-testing.e2e.ts` provide a real authenticated create/mixed upload/run/note/draft/comparison/acknowledgment/publication/Leads/deletion path. The default hermetic suite excludes it. It requires an explicitly disposable target, admin storage-state file and three authorized PDF samples; missing configuration fails rather than silently skipping. Test discovery passed with placeholder environment paths. **The authenticated workflow itself has not run.** Its first staging run may expose browser-only defects; do not treat discovery or component tests as browser evidence.

### Current contraction candidates and gates

No destructive contraction SQL was written or applied: Task 18 expressly requires proof that B is deployed and old jobs are drained **before writing drops**, and that proof is unavailable here.

| Object | Current local evidence | Required before dropping |
| --- | --- | --- |
| `cis_documents`, `bank_statement_uploads`, `parsed_cis_statements`, `parsed_statements` | No direct static `.from()`/`.rpc()` dependency remains in application runtime. The case-study reset script still dynamically includes `parsed_statements`; privacy policy and comments name legacy tables pending contraction. | Inspect retained target rows, parity/backfill, current SQL dependencies, replacement RPC behavior and old job drain; remove the reset-script legacy branch and update policy/comments in C. |
| `document_migration_map`, `document_migration_issues`, `document_inventory_compatibility` | Required by backfill/parity tooling and historical SQL until the release gate passes. | Clean issue rows and `check_document_inventory()` output; replace the current document-list RPC's compatibility SQL and inspect grants/dependencies. |
| Legacy pipeline claim/queue/retry tables and mirror/backfill functions/triggers | Canonical operations use separate canonical ledgers; the old Worker still needs these until B is live. | Inspect target functions/triggers/FKs and prove no old workers or scheduled jobs remain. |
| `upload_links.employer_ref_encrypted` and obsolete identity RPC argument | App sends null; no field is collected. Canonical identity SQL still writes the column. | Inspect actual retained values and SQL consumers, then replace the RPC signature/caller together and remove the unused column in C. Other encrypted identity fields still have canonical writers and are not automatically classified as unused. |
| Canonical document and AI fields | Ownership/type/order/storage/hash/removal fields, accounts/consent, parse evidence, pinned versions/contracts, snapshots/errors/notes, leases/deletion state and publication evidence all have live code/SQL readers, writers or integrity roles. | Complete the per-column target dependency/data/retention audit. No unsupported blanket drops. |

### Deployment state

| Release | Local state | Target deployment evidence |
| --- | --- | --- |
| A: additive canonical/AI schema | Implemented; isolated SQL verification passes | Not deployed or inspected in this session |
| B: canonical Worker and AI testing | Implemented; tests, typecheck, lint, build and Worker startup pass | Not deployed; authenticated admin and real customer document-flow checks pending |
| C: destructive contraction | Gated, not written/applied | Requires deployed B, drained jobs, clean parity and dependency/data audit |

To execute the prepared authenticated browser path, set `AI_TEST_E2E_ISOLATED=true`, `AI_TEST_E2E_URL`, `AI_TEST_E2E_STORAGE_STATE`, and `AI_TEST_E2E_BANK_PDF`/`CARD_PDF`/`CIS_PDF`, then run `npx playwright test --config playwright.admin.config.ts`. Use separately downloaded/uploaded samples. This fixture publishes a prompt and deletes its own case, so its target must be disposable.
