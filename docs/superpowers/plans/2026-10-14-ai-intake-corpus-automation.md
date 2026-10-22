# AI Intake Corpus Automation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the versioned specimen corpus through the real intake and customer-review flow, compare stable JSON facts with reviewed expectations, and report every scenario.

**Architecture:** A Node runner reads a repository-owned corpus and drives the existing admin test-case pipeline on staging. Pure validators and comparators handle oracles and diffs; local transport tests handle cases that must fail before upload or require a mocked model response. Run linkage and reports are private, while calculator-derived baselines are regenerated as reviewable candidate changes.

**Tech Stack:** Node 22+, TypeScript, Next.js 16, Vitest, Playwright, Supabase/Postgres, private Supabase Storage, GitHub Actions.

**Spec:** [AI intake corpus automation](../specs/2026-10-14-ai-intake-corpus-automation-design.md)

## Global Constraints

- Import corpus version 2.1.0 from `/Users/gabriel.guerin/Downloads/quibo-ai-intake-test-cases`: 39 registered scenarios, 125 PDFs, one JPEG, plus JSON, TXT, and DOCX inputs. The Downloads path is not a runtime dependency.
- Preserve source facts and human labels; never derive an oracle from model output or put expected fields in a model request.
- Keep the upload door PDF-only: 13 bank, 13 card, 24 CIS, 15 MiB per file, and 90 MiB per submission. Regenerate the seven 14 MiB aggregate-limit PDFs instead of committing them.
- Use only staging or disposable local infrastructure for live runs. Reject production URLs, the live Supabase project, absent credentials, and runs above an explicit model-call budget.
- Use existing test cases (`leads.is_test = true`) and private document storage. Never contact customers, authorize, charge, publish prompts, or file returns.
- Compare amounts in integer pence and dates exactly; ignore only declared volatile fields. Keep `unreviewed`, `blocked`, and `known_defect` distinct from `passed`.
- Require review before accepting regenerated financial expectations; model and prompt changes only generate diffs.
- Follow repo gates before each implementation commit: `npm test`, `npm run lint`; before PR also run `npm run typecheck` and `npm run build`, plus `npm run preview` for Worker-runtime changes.

## Review Focus

- A runner interrupted after upload or a persisted model step resumes from saved IDs without duplicating documents or model requests. Task 7 pins this with a restart test.
- Two fixtures with the same filename but different bytes stay attached to their own scenario/version. Task 5 pins this with a hash/isolation test.
- Expired or missing credentials and a production-looking target fail closed, not as a passing `blocked` case. Task 6 pins this with target/auth tests.
- An upload with 13 bank PDFs succeeds while 14 fails; 25 CIS files and >90 MiB fail before any model request. Tasks 2 and 4 pin the boundary.
- An injected transaction narrative displays as escaped text in the admin diff and never becomes an instruction or an expected label in a model request. Tasks 7 and 10 pin both boundaries.

---

## File map and interfaces

| Unit | Files | Responsibility |
| --- | --- | --- |
| Versioned corpus | `test/fixtures/ai-intake-corpus/**`, `scripts/ai-corpus/materialize.mts`, `scripts/ai-corpus/validate.mts`, `scripts/gen-intake-fixtures.mjs` | Import current source tree, hash bytes and recipes, generate large PDFs, validate every registered input. |
| Oracle contract | `lib/ai-corpus/types.ts`, `lib/ai-corpus/load.ts`, `test/fixtures/ai-intake-corpus/**/assertions.json` | Define executor, ordered inputs, assertion paths, status, and human-authored facts for every scenario. |
| Comparison | `lib/ai-corpus/project.ts`, `lib/ai-corpus/compare.ts` | Project run-scoped output into stable JSON and produce JSON Pointer diffs. |
| Local executors | `lib/ai-corpus/local-executors.ts`, `scripts/ai-corpus/run-local.mts` | Exercise upload refusal, legacy image transport, and mocked model responses without billing. |
| Private linkage | `supabase/migrations/20261014_ai_corpus_reports.sql`, `lib/ai-corpus/store.ts`, `app/api/admin/ai-testing/corpus/route.ts` | Idempotent scenario/version/document linkage, private reports and raw test-run response evidence. Extend test-case deletion cleanup in the migration. |
| Runner transport | `lib/ai-corpus/runner-guard.ts`, `app/api/internal/ai-corpus/route.ts`, `scripts/ai-corpus/api-client.mts`, `lib/env.ts` | Scoped staging-only runner capability without widening generic admin routes. |
| Live orchestration | `scripts/ai-corpus/run.mts`, `scripts/ai-corpus/report.mts`, `lib/ai-testing/run-worker.ts`, `lib/bank-statements/pipeline.ts`, `lib/ai-testing/results.ts` | Create per-document and grouped cases, upload, start/resume, capture private raw response evidence, evaluate, and write artifacts. |
| Customer journey | `lib/ai-corpus/customer-flow.ts`, `e2e/admin-ai-corpus-journey.e2e.ts` | Apply scripted answers and run the same review/recompute functions as the app; prove one browser journey. |
| Van fixture | `test/fixtures/ai-intake-corpus/09-van-finance/**`, `scripts/ai-corpus/build-van-fixture.mts` | Reproducible bank/card PDFs and provider/payment assertions. |
| Reports and updates | `components/admin/ai-testing/CorpusTab.tsx`, `components/admin/ai-testing/Workbench.tsx`, `scripts/ai-corpus/update-derived.mts`, `.github/workflows/ai-corpus.yml`, `.github/workflows/ci.yml` | Admin report view, candidate derived baselines, static PR gate, budgeted live schedule. |

`CorpusScenario` in `lib/ai-corpus/types.ts` is the shared contract: `{id, version, taxYear, executor, inputs: {path, sha256, documentType?}[], assertions: {path, operator: "eq"|"one_of"|"contains"|"absent", expected, sourcePath?}[], answers?, knownDefect?}`. `CorpusResult` is `{scenarioId, status: "passed"|"failed"|"unreviewed"|"blocked"|"known_defect", executor, caseIds, runIds, actual, diffs, sourceHashes, modelCalls, artifacts}`. `compareCorpusActual(scenario, actual)` returns `{status, diffs}`; each diff is `{path, expected, actual, sourcePath?, kind: "missing"|"extra"|"changed"}`. These names are used throughout the tasks.

### Task 1: Import and validate the corpus

**Files:** Create `test/fixtures/ai-intake-corpus/**`, `scripts/ai-corpus/materialize.mts`, `scripts/ai-corpus/validate.mts`, `scripts/ai-corpus/validate.test.ts`; modify `scripts/gen-intake-fixtures.mjs`, `package.json`.

**Interfaces:** Produce `materializeCorpus(root, {largeFiles}): Promise<void>` and `validateCorpus(root): Promise<{scenarioIds:string[]; errors:string[]}>`; later tasks consume the checked-in manifest and hashes.

- [ ] Write `validate.test.ts`: assert 39 unique IDs, 125 reproducible PDF paths, one JPEG, no missing/hash-mismatched input, and a failing altered-byte fixture. Assert the 14 MiB files are generated from checked-in recipes, not committed binaries.
- [ ] Run `npx vitest run scripts/ai-corpus/validate.test.ts`; expect failures for missing corpus loader/materializer.
- [ ] Import the complete folder, preserve source `expected.json`, add a SHA manifest, make large-file generation deterministic, and correct the stale 12-bank-cap text in `scripts/gen-intake-fixtures.mjs`.
- [ ] Run the targeted test and `npm run corpus:validate`; expect 39 IDs and zero structural/hash errors. Run a materialized full check in a temporary directory once.
- [ ] Commit the corpus import, generator, validator, and command.

### Task 2: Turn descriptive expectations into executable oracles

**Files:** Create `lib/ai-corpus/types.ts`, `lib/ai-corpus/load.ts`, `lib/ai-corpus/load.test.ts`, `test/fixtures/ai-intake-corpus/**/assertions.json`; update three stale source `expected.json` files and add their audit notes.

**Interfaces:** Produce `loadCorpusScenario(root, id): CorpusScenario` and `listCorpusScenarios(root): CorpusScenario[]`; `executor` is exactly `live`, `upload_rejection`, `mock_transport`, `legacy_image`, or `replacement`.

- [ ] Write tests asserting all 39 IDs have an executor and at least one enforceable assertion, the eight `live_model_probe` IDs contain human-sourced facts, 13 bank files are accepted, renamed DOCX is rejected at `%PDF-`, and wrong-year stays `known_defect` until a product fix.
- [ ] Run `npx vitest run lib/ai-corpus/load.test.ts`; expect missing contract/oracle failures.
- [ ] Define the schema and one assertions file per scenario. Preserve original ground truth, record audit evidence for the three corrected expectations, and reject unknown operators/paths and duplicate IDs at load time.
- [ ] Run the targeted test and `npm run corpus:validate`; expect 39 runnable or known-defect records, zero assertionless records.
- [ ] Commit the oracle contract and audit.

### Task 3: Canonical actual JSON and field-level diffs

**Files:** Create `lib/ai-corpus/project.ts`, `lib/ai-corpus/project.test.ts`, `lib/ai-corpus/compare.ts`, `lib/ai-corpus/compare.test.ts`.

**Interfaces:** Produce `projectRunResults(results: Awaited<ReturnType<typeof loadRunResults>>): unknown` and `compareCorpusActual(scenario: CorpusScenario, actual: unknown): {status: CorpusResult["status"]; diffs: CorpusDiff[]}`. Stable transaction keys use document SHA + date + amount pence + normalized narrative + occurrence index.

- [ ] Write tests for exact pence/date matching, duplicate identical transactions, missing/extra/changed fields with JSON Pointer and source document, order-independent merchant proposals, declared volatile fields only, and an assertionless case returning `unreviewed`.
- [ ] Run `npx vitest run lib/ai-corpus/project.test.ts lib/ai-corpus/compare.test.ts`; expect missing exports.
- [ ] Implement the pure projection and comparator without broad snapshot equality or floating-money comparison.
- [ ] Run the targeted tests; expect all diff kinds and scenario statuses to pass.
- [ ] Commit the canonical projection and comparator.

### Task 4: Execute negative inputs at the real boundary

**Files:** Create `lib/ai-corpus/local-executors.ts`, `lib/ai-corpus/local-executors.test.ts`, `scripts/ai-corpus/run-local.mts`; use existing `lib/uploads/files.ts`, parse protocol, and model-transport seams.

**Interfaces:** Produce `runLocalScenario(scenario: CorpusScenario, adapters: LocalAdapters): Promise<CorpusResult>` where adapters expose upload validation, the mock model transport, and legacy image parsing.

- [ ] Write tests for zero-byte/wrong-MIME/renamed-DOCX refusal, 13 bank accepted versus 14 rejected, 25 CIS rejected, >90 MiB rejected, no model request on refusal, truncated/duplicate/fabricated model JSON yielding no persisted proposal, and JPEG rejected by upload but accepted as a separately labeled legacy transport probe.
- [ ] Run `npx vitest run lib/ai-corpus/local-executors.test.ts`; expect failure for missing executor.
- [ ] Implement local adapters over existing validation and parser entry points; classify an expected refusal as `passed` and an unexpected accepted file as `failed`.
- [ ] Run the targeted test and `npm run corpus:local`; expect each local scenario reported, none silently skipped.
- [ ] Commit the local executors.

### Task 5: Store idempotent case linkage and reports

**Files:** Create `supabase/migrations/20261014_ai_corpus_reports.sql`, `lib/ai-corpus/store.ts`, `lib/ai-corpus/store.test.ts`, `app/api/admin/ai-testing/corpus/route.ts`, route test; update test-case deletion SQL via a new migration if needed.

**Interfaces:** Produce `upsertCorpusCase(client, {scenarioId, fixtureVersion, documentSha256, role, caseId, documentId?})` and `saveCorpusReport(client, report: CorpusResult)`; admin GET returns private reports with case/run IDs. Keys include scenario, fixture version, document hash, and role (`single`/`grouped`).

- [ ] Write tests for same-hash reuse, changed bytes creating a new version, identical filenames with different hashes remaining isolated, refusal of non-test leads, report access requiring admin, private raw response access requiring a test run, and deletion leaving no orphan linkage.
- [ ] Run targeted store and route tests; expect missing table/store failures.
- [ ] Add service-role-only RLS tables for linkage, report and capped raw response evidence, uniqueness/FKs, guarded store calls, admin read route, and cleanup in the existing test-case deletion path.
- [ ] Run targeted tests plus migration verification; expect idempotent sync and deletion behavior.
- [ ] Commit the private linkage and report store.

### Task 6: Add a scoped staging runner API

**Files:** Create `lib/ai-corpus/runner-guard.ts`, `lib/ai-corpus/runner-guard.test.ts`, `app/api/internal/ai-corpus/route.ts`, route test, `scripts/ai-corpus/api-client.mts`; modify `lib/env.ts`, `wrangler.jsonc` preview configuration.

**Interfaces:** Runner API commands are `create_case`, `upload`, `start`, `advance`, `results`, `save_report`, and `link`; each delegates to existing `lib/ai-testing/*` functions using a DB-verified dedicated test-admin actor. JSON commands use POST JSON; `upload` uses multipart with a JSON command part. Only this route accepts `AI_CORPUS_RUN_TOKEN`; generic admin routes remain cookie-only. Gate on `AI_CORPUS_TARGET=staging`, `BASE_URL=https://staging.quibo.co.uk`, and `SUPABASE_URL=https://jrfyfzmvrepjnlefimwm.supabase.co`, with a separately tested loopback/test-project allowance for local runs.

- [ ] Write tests that missing/wrong token, unset staging marker, production host, live Supabase URL, missing actor/admin role, non-test case ID, and attempted prompt publication all fail closed. Assert no service call occurs on refusal and no token is logged.
- [ ] Run targeted guard/route tests; expect missing guard failures.
- [ ] Implement constant-time token check, exact environment allowlist, command allowlist, actor lookup, case ownership checks, and audited delegation. Give the CLI a typed `CorpusApiClient` for the seven commands.
- [ ] Run targeted tests and `npm run typecheck`; expect scoped commands only.
- [ ] Commit the runner capability.

### Task 7: Orchestrate live uploads, cases, resumes, and artifacts

**Files:** Create `scripts/ai-corpus/run.mts`, `scripts/ai-corpus/run.test.ts`, `scripts/ai-corpus/report.mts`; modify `lib/ai-testing/run-worker.ts`, `lib/bank-statements/pipeline.ts`, `lib/ai-testing/results.ts`, `lib/ai-corpus/store.ts` for test-run-only raw response evidence.

**Interfaces:** `runCorpus({ids, all, maxModelCalls, resumePath, api, root}): Promise<CorpusResult[]>`; CLI writes `actual.json`, `diff.json`, `summary.md`, and raw model response where a model call occurred. Resume journal records fixture hash, case ID, document IDs, run ID, and last step.

- [ ] Write mocked-API tests for one PDF producing a single case, grouped bank/card/CIS producing an extra interaction case, interrupted upload/run resuming without new upload or model call, per-document failure not hidden by a batch pass, budget exhaustion yielding `blocked`, and injected narrative absent from expected fields sent to the model.
- [ ] Run `npx vitest run scripts/ai-corpus/run.test.ts`; expect missing runner failures.
- [ ] Implement sequential orchestration using Task 6 transport and Tasks 2–3 contracts; pass a test-run-only response callback through bank/card/CIS parse and categorization, store raw text in Task 5's private evidence table with a 1 MiB cap, and exclude it from ordinary parse attempts, customer logs, and report UI. Write artifacts atomically and exit nonzero on unexpected `failed`/`blocked`.
- [ ] Run targeted tests and a single low-budget staging smoke with one clean PDF; inspect run ID, parsed/proposal actual JSON, field diff, and model-call count. If staging credentials are unavailable, keep this verification outstanding and do not claim live acceptance.
- [ ] Commit the live runner and artifact handling after all required local gates pass.

### Task 8: Apply answers, recompute, and replay replacement

**Files:** Create `lib/ai-corpus/customer-flow.ts`, `lib/ai-corpus/customer-flow.test.ts`, `e2e/admin-ai-corpus-journey.e2e.ts`.

**Interfaces:** `runCustomerAssertions({scenario, proposals, answers, dispositions, taxYear, region}): CorpusResult` calls `applyAnswers`, `recomputeInputFromAnswers`, and `recompute`; `runReplacementSequence` applies ordered original/answer/replacement events against the existing replacement service.

- [ ] Write tests that an unanswered turnover remains provisional, a scripted answer creates only `Confirmed` claims, a card settlement is excluded, a replacement invalidates stale proposal/answer evidence, and a token browser journey reaches questions/recompute without authorization or payment.
- [ ] Run targeted Vitest and Playwright case; expect missing harness failures.
- [ ] Implement the domain adapter and ordered replacement executor using current customer-flow services, with a dedicated test-only case; keep the browser proof on a staging test target.
- [ ] Run targeted tests and browser journey; expect current route and pure-domain results to agree.
- [ ] Commit the customer-flow executor.

### Task 9: Add the van-finance bank/card fixture and flow assertions

**Files:** Create `test/fixtures/ai-intake-corpus/09-van-finance/**`, `scripts/ai-corpus/build-van-fixture.mts`, `lib/ai-corpus/van-finance.test.ts`; update corpus manifest and hashes.

**Interfaces:** One new `live` scenario with bank/card inputs plus `vehicle_roster`, work-use, actuals/mileage, provider, and selected-payment answer variants; Task 8 consumes the same assertion shape.

- [ ] Write tests for printed balance/card arithmetic; exact finance-line transcription; a wording match, a provider-name-only match, unfamiliar lender held for review, and similar-looking merchant not badged; all motor lines initially unticked; explicit selection and work-use share; card settlement counted once; financed van with no outright-purchase claim; mileage variant excluding selected actual costs.
- [ ] Run `npx vitest run lib/ai-corpus/van-finance.test.ts`; expect missing fixture/answers.
- [ ] Generate deterministic fictional PDFs and ground truth, add scenario and scripted answers, and reuse `isVanFinancePayment`, `isDefaultSelectedPayment`, and Task 8's recompute adapter. Do not change tax treatment without signed-off rules.
- [ ] Update the validator's registered-count assertion, then run targeted test and `npm run corpus:validate`; expect 40 registered scenarios and valid fixture hashes. Run this scenario on staging and inspect provider/payment UI.
- [ ] Commit the van-finance fixture and assertions.

### Task 10: Show corpus results in the admin workbench

**Files:** Create `components/admin/ai-testing/CorpusTab.tsx`, `components/admin/ai-testing/CorpusTab.test.tsx`; modify `components/admin/ai-testing/Workbench.tsx`, `components/admin/ai-testing/types.ts`.

**Interfaces:** Read-only tab consumes Task 5 admin report API; each row shows status, executor, fixture hash, model/prompt versions, model-call count, first diff, and links to the existing case/run detail.

- [ ] Write tests for every status, source document/JSON Pointer in differences, missing report error, and malicious merchant text rendered as text (no HTML execution).
- [ ] Run the targeted component tests; expect missing tab failures.
- [ ] Add the tab and detail link without duplicating run evidence or exposing raw model output.
- [ ] Run component tests and a real browser check on `/admin/ai-testing`; expect report and run link to render and function.
- [ ] Commit the admin report view.

### Task 11: Generate reviewable derived baselines and CI runs

**Files:** Create `scripts/ai-corpus/update-derived.mts`, `scripts/ai-corpus/update-derived.test.ts`, `.github/workflows/ai-corpus.yml`; modify `.github/workflows/ci.yml`, `package.json`, `test/fixtures/ai-intake-corpus/README.md`.

**Interfaces:** `updateDerived(root, outputDir): Promise<{changedFiles:string[]; diffPath:string}>` writes candidates outside checked-in expectations; only reviewed copy-back/PR changes the baseline. `npm run corpus:validate`, `corpus:local`, `corpus:run`, and `corpus:update-derived` are documented commands.

- [ ] Write tests proving a calculator rule change updates only derived financial fields, never source facts/answers/category labels; unchanged logic yields no diff; a prompt/model change does not rewrite baselines; CI fails on missing or assertionless scenarios.
- [ ] Run targeted updater tests; expect missing updater failures.
- [ ] Implement candidate generation with field diff; publish the candidate as a PR artifact on calculation-change PRs and open a reviewable baseline-update PR after merge to `develop`. Run static validator and local tests on PRs; run the full live suite only by dispatch and on a separate budgeted schedule with staging secrets.
- [ ] Run targeted tests, `npm run corpus:validate`, `npm run corpus:local`, `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`, and Worker preview for touched runtime. Produce one candidate financial diff for review and one complete staging report; report any unavailable external gate as outstanding, not passing.
- [ ] Commit the updater, CI, and usage documentation; open a PR only after the branch checks are green.

## Acceptance audit

Check the final report contains all 39 imported IDs plus the van-finance ID, with no `unreviewed` or silently skipped scenario. Preserve the `known_defect` label for wrong-year coverage until the product behavior is fixed. Verify the staging report contains a real parser/categorizer run, negative refusal results, a full van-finance answer/recompute run, and a reviewed candidate calculator diff. Do not call the suite complete if staging execution or the reviewable baseline update could not be demonstrated.
