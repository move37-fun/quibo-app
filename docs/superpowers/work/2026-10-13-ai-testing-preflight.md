# AI testing implementation preflight

> Current status: A and B are deployed to staging (PRs #695 and #696). The authenticated AI workflow and customer token/session uploads pass. Release C is implemented and verified locally; final deployment evidence is recorded on the cleanup PR. Earlier pending sections record the original preflight, not the current deployment state. Production is unchanged.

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

To execute the prepared authenticated browser path, set `AI_TEST_E2E_TARGET=staging`, `AI_TEST_E2E_URL`, `AI_TEST_E2E_STORAGE_STATE`, and `AI_TEST_E2E_BANK_PDF`/`CARD_PDF`/`CIS_PDF`, then run `npx playwright test --config playwright.admin.config.ts`. Use separately downloaded/uploaded samples. This fixture publishes a prompt and deletes its own case, so its target must be disposable.

## Authorized staging continuation

The owner authorized all remaining rollout, verification and cleanup steps. Staging credentials were available in the original checkout's `.dev.vars` and project MCP configuration; they were absent only from the isolated worktree. A filtered, ignored worktree environment now targets `jrfyfzmvrepjnlefimwm` with messaging and billing credentials omitted. Admin sessions use the existing no-email `auth.admin.generateLink` flow and private storage-state artifacts.

- PR #695 merged as `73129dac02400118b2054e89b16ac10920603c75`. CI run `38421179230` passed all three jobs. Deployment `38422608168` succeeded, applying all additive migrations through `20261013235500`, then deploying the canonical Worker to `staging.quibo.co.uk`. Authenticated browser verification found the AI testing page mounted and its contract API returned 200.
- Target parity checker passed: 54 legacy/canonical links, 92 legacy statement batches, 151 canonical batches, 1,187 documents and 1,110 attempts before the browser fixtures. Zero migration issues and mismatches. Subsequent SQL parity also passed.
- No live old bank or CIS claim exists, and no old queue entry has a future processing window. All 21 old queue entries expired. A single old bank claim is abandoned (approximately 149 hours old). There are 923 bank and 254 CIS historical steps. Forty-nine bank step indices no longer identify a current file, so contraction must preserve original batch/index evidence without inventing file identity.
- Real baseline and draft runs each reconciled a bank, card and CIS specimen and saved categorization. Signed test PDF access returned 200. Manual comparison to the specimen: bank opening £5,400 + credits £2,650 − debits £2,686 = closing £5,364; card previous £340 + purchases £430 − payment £340 = new £430; CIS gross £3,312.50 − deductions £662.50 = net £2,650, with £0 materials and 20% deduction. Exact request snapshots and model reasons were available. This is specimen review, not an accuracy score.
- The staging browser path created a private case, uploaded mixed PDFs, ran a baseline, saved/tested a draft, viewed/acknowledged a comparison, published it, then restored the original prompt bytes through another saved comparison and publication. SQL confirms the active bank prompt hash equals seed version 1. No test-case contact messages or payments were created.
- Two harness selectors needed correction: nested `<label>` text includes select options in Playwright's label matcher, so selects now use their stable combobox role/name; Leads cells append the Test badge, so assertions use the cell name and the actual `q` query parameter.
- Actual deletion returned retry-required after successful Storage cleanup. A rollback-only direct repro found the `return_revision_sources` restrictive FK, created by paid-return source triggers. The fixture had omitted that deployed migration. The regression now executes the actual paid-return migration, reproduces the failure, and verifies derived counters and file fingerprints are purged while customer rows remain intact. The fix is a later migration replacing only the verified test-case purge function.
- Removing the unused employer-reference column also requires removing its RPC argument. An additive seven-argument overload and updated caller must deploy first; the old overload remains until contraction. Isolated SQL verifies encrypted identity and old-overload compatibility; caller unit tests pass.
- Follow-up verification: 6,062 unit tests passed; isolated identity/deletion/migration-grant tests passed 8/8; typecheck and lint passed. The uncommitted contraction test is intentionally pending its migration and not claimed complete.

Ruling: use an isolated case on the explicitly authorized shared staging target, rather than creating a separate Supabase project. Restore the original prompt through the full comparison gate and remove only owned test fixtures. Cost if wrong: a failed test could leave a draft/test case or changed staging prompt; retained evidence and the explicit restore/deletion steps expose and recover that state.
Ruling: deploy the reduced identity caller before destructive cleanup. Cost if wrong: dropping an RPC argument before its Worker caller changes would interrupt identity uploads during the migrate-before-deploy window.


## Release C audit and verification

- B2 merged as `dc6e59f0ed6209f89c2e31a4ada9704244815ac3`; CI `38426094592` and staging deployment `38427585677` succeeded. The seven-argument identity caller is live. Both previously blocked owned test cases delete with HTTP 200 and zero remaining objects.
- Full authenticated staging Playwright workflow passed (1 test, 1.8 minutes), including comparison acknowledgment/publication, original prompt restoration, default/explicit Leads filtering, and confirmation/deletion.
- Ordinary fictional customer fixture `733be162-a278-473f-8329-3b3256c865a3` passed deployed identity submission, token bank/card upload and verified-session bank/card upload (all HTTP 201). Duplicate specimen bytes correctly remain one bank, one card and one CIS document. Private CIS download returned 200. This ordinary fixture and its append-only evidence remain; no contact send or payment was performed.
- Fresh pre-contraction target check: parity `ok: true`, zero mismatches, zero live legacy bank/CIS claims, zero future legacy queue windows, zero employer-reference/reuse provenance values; 1,190 canonical documents and 1,112 attempts at that check.
- Staging-only durable cutover attestation `5a06d91b-6e4e-4ae8-9cea-760c3f683993` records the deployed B2 commit, target, successful deployment, parity and drained jobs. The C migration refuses targets lacking this evidence. A custom database setting was considered, but the managed postgres role cannot set arbitrary custom parameters; the existing audit log provides the durable gate without an extra schema object.
- Contraction preserves all 923 bank and 254 CIS historical leases under namespaced deterministic IDs. Missing bank file identity remains batch/index evidence; abandoned claims become terminal expired history. Retry reservations and queue states move to canonical tables. No CASCADE is used.
- Ten retired tables, migration-only view/mirrors/backfill/parity functions, obsolete RPCs, the eight-argument identity overload and unused `upload_links.employer_ref_encrypted` column are removed. `parsed_statements.reused_from_statement_id` disappears with its retired table only after the nonnull provenance guard passes. Historical migrations are unchanged.
- Canonical source mutations now advance prepared-return revision tokens. Test deletion removes derived tokens after source triggers finish. The erasure inventory and scoped case-study reset use canonical stores; reset retains attempts and honors authorized/paid locks.
- Final contraction review found no Important/Critical findings and no deferred minors; its independent five-file verification passed 26 tests. Serial database verification passed 8/8, including late uploads, bank/card/CIS parse evidence, abandoned CIS history, unverified-target refusal, private grants, removal, and paid locks. Two historical regression scanners were narrowed to CREATE definitions after their broad match mistakenly selected DROP statements; both suites passed 11/11.
- Final full suite: 6,061 passed / 43 skipped. Lint passed with five existing warnings and three infos. Build passed. Typecheck passed after the Worker build finished (concurrent Next output regeneration invalidated its first attempt). Worker preview started on localhost:8797 and the homepage returned 200.

### Retained document and AI column purposes

| Store | Retained column groups and purpose |
| --- | --- |
| `upload_links` | IDs/lead binding/token/expiry/revocation authenticate and resolve links; created/consent/receipt/skip timestamps and identity claim enforce lifecycle; encrypted name/DOB/address/postcode/phone have identity submission/decryption readers. Employer reference has neither retained values nor a current collector and is dropped. |
| `document_batches` | Ownership/link/session/intake identify authorized sources; account IDs/label preserve account boundaries; consent/receipt record submission evidence; supersession/removal version preserve removal and prepared-return integrity. The write-only manifest flag has no canonical reader and is dropped after replacing its obsolete removal writes. |
| `documents` | IDs/ownership/batch/type/order drive all readers/runners; private bucket/path/name/MIME/size/hash drive upload, signed access, duplicate detection and run manifests; upload/removal timestamps retain receipt and tombstones. |
| `document_parse_attempts` | IDs/document/type/lead and outcome/reconciliation/detail/parsed carry immutable extraction evidence; model/usage/time/prompt/schema/rule hashes and test-run linkage carry provenance, accounting and run isolation. |
| Canonical pipeline steps/queue/retries | Claim identity, ordering/hops, lease/token/time/outcome/detail and resume scheduling fields enforce ownership, bounded retries and recovery. `historical` preserves terminal legacy evidence whose mutable bank indices cannot supply reliable file identity. |
| `leads` AI fields | `is_test` scopes all test operations/reporting; label/tax year provide usable case identity; deletion/upload-lease state coordinates cleanup and prevents concurrent mutation. Ordinary customer identity/contact fields remain outside this document/AI retirement. |
| `ai_prompt_versions` | Kind/version/status/active/instructions/schema and author/time/change note drive immutable draft/run/publication selection; publication evidence retains comparison IDs/hashes and content-free deletion tombstones. |
| `ai_test_runs` and comparisons | Manifest/pinned versions/settings/schemas/request snapshots/results/errors preserve exact execution; status/lease/time/actor coordinate recovery; notes are editable staff annotations; saved pair/comparison/acknowledgment records enforce publication with stale-baseline checks. |

Ruling: use the existing target-local audit trail to gate contraction instead of an unsupported database custom setting. Cost if wrong: a missing or incorrect attestation blocks deployment and requires target verification before retry.

- Deployed staging paid-upload guard verified using an exception-rolled-back synthetic payment within SQL: upload refused with the support/409 guard and no payment persisted.

- Authenticated admin dark-mode form checks passed at 1,440px and 390px: editable case form, no horizontal overflow and zero page errors.

- Final per-column audit additionally retires write-only `document_batches.manifest_locked`. Canonical removal versions, tombstones and paid/authorization guards provide the live integrity checks. Column-absence regression failed before the drop; the replaced canonical removal function and contraction pass afterward.


### Contraction runner recovery

PR #697 merged as `fb2a96f65942767d668511a646e1457f600f9dc3`; CI `38432736912` passed all jobs. Deployment `38434168551` passed its verification job but the current CLI pipeline rejected the bare `LOCK TABLE`. Only the additive revision-source migration applied; target inspection verified all legacy tables remain and no historical archive column exists. The unrecorded contraction is therefore safe to amend without rewriting applied history.

The migration now runs as a single atomic `DO` statement, holding gates/locks/archive/drop operations together independently of caller protocol. An autocommit disposable-database regression reproduced the exact lock error before this change and passes afterward. Serial PostgreSQL verification passes 9/9. Recovery deployment and final target evidence are recorded on the follow-up PR.
