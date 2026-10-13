# Admin AI document testing and prompt publishing

**Date:** 13 October 2026

**Status:** Design for review

**Scope:** Admin dashboard, document intake, statement parsing, expense categorization, prompt management

## Purpose

An admin can upload one or more real bank statements, credit card statements, and CIS statements; run the same parser and categorizer used for customer documents; inspect what the system read and why it assigned an expense category; save and compare runs; and test a draft prompt before publishing it for future processing. The flow lives in an **AI testing** tab inside the existing admin dashboard. It does not require the admin to create a customer account or case manually.

This is an inspection and prompt iteration tool. It does not ask staff to label correct values or categories, and it does not claim an accuracy score without reference answers. The supported improvement mechanism is prompt editing and publishing, not Claude API fine-tuning.

## Decisions already agreed

- Test uploads create a flagged internal lead/case behind the dashboard tab. They use existing case, document, parse, and proposal tables and the existing private storage buckets. There are **no duplicate case or document tables**.
- A test case may hold documents obtained independently or copied from a customer case. Do not store a field that distinguishes those sources or links to an original case.
- Test cases remain available in the normal Leads list. The default view excludes them; the Filters menu has an **Include test cases** choice. A visible Test badge identifies them when included. Lead counts and conversion reporting exclude them.
- Admins can save test runs and compare them later. A run keeps the selected document set, prompt versions, model/settings, outcomes, and readable request snapshot.
- Admins can inspect and edit four prompt families: bank parsing, credit card parsing, CIS parsing, and merchant categorization. The workflow is **draft → test → publish**. Publishing affects new customer processing only; in-flight runs retain their pinned versions.
- The detailed reconciliation and expense rules appear in a read-only informational panel. Those rules remain code-owned and are not copied into Claude prompts.
- Each expense row shows the category proposal, confidence, short explanation, and whether a deterministic rule changed the AI proposal. The explanation is the model's existing stated reason for a merchant group, not hidden reasoning or chain of thought.
- Use this repo's shadcn/ui components and Base UI conventions. Review the screens with the shadcn Studio MCP during implementation if the server is available.

## Existing foundations and constraints

`leads` is the current case anchor. `document_batches` and `documents` form the shared file inventory; `document_parse_attempts` stores validated parsed results, reconciliation outcome, prompt/schema hashes, model and usage. `categorize_proposals` stores group-level category, confidence and reason. Bank/card/CIS legacy rows still participate in the document compatibility path. Raw files live in private `bank-statements` and `cis-statements` buckets. Existing admin document screens already show transactions and proposal reasons.

The current prompt builders are in `lib/statement-parse` and `lib/expense-categorize/protocol.ts`. Anthropic transports are in `lib/anthropic`. The parser sends a document block and a text prompt with a code-owned JSON schema. Categorization sends a static instruction block and a dynamic merchant-group block. The prompt and schema hashes now stored as evidence are insufficient to reconstruct the historical request text, so the testing flow needs an explicit request snapshot. Existing safety rules deliberately keep reconciliation arithmetic and deterministic expense exclusions out of prompts; the editor must preserve that boundary.

The ordinary lead route provisions an account/token and sends a link, so it must not create test cases. The ordinary bank upload service requires customer consent and can automatically schedule processing, so the admin route must share the storage/inventory and processing internals without asserting consent or starting a run before a prompt version is chosen. `document_batches.consent` is nullable; test batches record no customer consent. `leads.consent` can be false, and `consent_method` needs a distinct internal-test value rather than its current web-form default.

## Admin experience

Add **AI testing** to the existing `/admin` navigation. It is a dashboard tab/route, not a standalone workspace. It has three views using shadcn `Tabs`:

1. **Cases and runs.** A table of flagged test cases with created date, document count, latest run status, and latest prompt versions. An admin can create a test case, upload files to it, open its document view, run it, save a run, compare two runs, or delete the case. Creation asks for a short internal name and tax year; generated non-deliverable contact placeholders satisfy existing lead fields and are never used for messaging. A test case can receive more documents later.
2. **Prompts.** Four prompt-kind cards with the current published version and drafts. A version detail shows the editable prompt text, read-only schema/model settings, change note, and an exact request preview. A draft is saved before testing. **Test draft** runs it against a selected test case. **Publish** is available only for a draft with a completed test run and asks the admin to confirm the version and test evidence in a `Dialog`.
3. **Rules.** Read-only `Accordion`/`Card` sections explain bank, card and CIS reconciliation; the expense taxonomy; deterministic exclusions; and the point where customer review converts proposals to confirmed expenses. Each section identifies whether a rule is model guidance, validation, a code override, or a downstream review rule. This copy is informational and does not become prompt text.

Use the existing page header, spacing and semantic tokens; `Card`, `Table`, `Badge`, `Button`, `Field`, `Input`, `Textarea`, `Select`, `Alert`, `Dialog`, `Popover` and `Tabs` from `components/ui`. Follow this repo's shadcn `base-nova`/Base UI `render` pattern. A native file input can sit in a shadcn `Field`. Use the existing admin document/transaction presentation where it already conveys the same data. The shadcn Studio MCP should inform visual composition when available; it must not replace the repository components or silently install a different component style. At design time the server was listed in the project's Claude Code configuration but was unavailable to this Codex session (`unknown MCP server`), so no Studio output is represented as already reviewed.

### Case upload and run flow

1. Admin creates a test case from the AI testing tab. Server checks admin authorization, inserts a lead with `is_test = true`, `consent = false`, `consent_method = 'admin_test'`, a required tax year, and internal placeholder contact details. It does not call `/api/leads`, create an auth account, issue an upload token, send WhatsApp/SMS/email, emit a `lead_captured` event, or open a payment journey.
2. Admin selects one or more PDFs. Each file is marked bank, credit card, or CIS before upload. Enforce `ALLOWED_STATEMENT_MIME` (PDF only) and the existing file/count/total-size limits on server and client. The parser's wider MIME list is only for previously stored images; it does not widen this upload door. The server writes through the existing private buckets and canonical document inventory. Bank/card documents from the same account can be grouped into a batch; CIS documents use a CIS batch. Duplicate-file handling follows the existing fingerprint policy. No field records whether a file came from another case.
3. Uploads are initially idle. Admin chooses the published prompts or a saved draft for each relevant kind and starts a run. The run pins all prompt version IDs and the exact document IDs/files before the first Anthropic call. The normal parse → reconciliation → categorization code path processes them. A failed or unreconciled statement never reaches categorization. The UI displays completed files and failures independently, so one bad file does not hide good results.
4. The result view shows a PDF preview via a short-lived signed URL, validated extracted fields and line items, period/account information, reconciliation equation and result, missing/duplicate/continuity diagnostics, and the exact prompt/request metadata used. For each bank/card expense, it shows merchant group, parsed transaction lines, proposed category, confidence, the model's short reason, and any code rule that overrode or excluded the proposal. A badge distinguishes AI proposals from confirmed customer choices; test cases do not require customer confirmation.
5. Every run is saved automatically when started, including partial/failed runs. An admin can add an internal note and compare any two completed or partially completed runs on the same test case. Comparison aligns results by document ID, parsed line identity/position, and merchant group; it highlights changed extracted values, reconciliation outcomes, category/confidence/reason, rule overrides, and failures. It shows an explicit “changed” or “unchanged” comparison, not an accuracy or improvement score.

The upload and processing APIs must be admin-only and must check `is_test` on every case and run ID. A test-run endpoint must never accept a customer case ID, and a customer upload endpoint must not accept an arbitrary prompt version from a request.

### Leads list behavior

Add `leads.is_test boolean not null default false` and index the normal listing path. Apply `is_test = false` on the server **before** search, pagination/row cap and counts, so a large number of test cases cannot push real leads out of the default page. The Filters menu choice **Include test cases** widens that query. The test badge appears in list rows and detail header. Search, overview/funnel metrics and export/reporting queries that count real leads use the same default exclusion. A dedicated AI testing list queries `is_test = true`. Existing production leads remain false through the default; no backfill classification is inferred from names/emails.

## Prompt drafts, request inspection and publication

Create one small `ai_prompt_versions` table, not a parallel case/document store. Its rows contain: prompt kind, monotonically increasing version, immutable prompt text, author/time, draft or published status, change note, content hash, and publication/test evidence. Seed the first published version for each kind from the current hard-coded prompt so switching to database-backed prompts preserves the currently deployed behavior. Keep a single active published version per kind through a transactional publish operation and a database uniqueness constraint. Editing a saved draft creates a new version or draft revision with preserved run history; text used by any run is immutable.

Keep the code-owned JSON schema, validation, reconciliation formula, taxonomy, deterministic exclusions and AI-to-claim boundary outside the editor. The editable surface is the instructional text currently supplied to Claude. Validate drafts for blank/oversized content, malformed required placeholders and known forbidden reconciliation/expense-rule disclosures. Read-only preview shows the assembled request as Claude receives it, including ordered text blocks, dynamic merchant groups, schema and model/settings; document bytes are represented by file name/type/hash/size, not base64. For a saved run, persist that assembled request snapshot before calling Anthropic. Admins can inspect historical requests after later prompt publications. Do not store API keys or duplicate document bytes in the snapshot.

The categorizer's dynamic merchant block remains per-run input and outside the cacheable static instructions. The same prompt resolution and Anthropic transport serve test and customer runs. A live document batch pins the active version of each needed prompt when processing starts, preventing a mid-batch publication from mixing versions. A draft can be selected only on an admin test run. If prompt resolution fails, fail closed with a visible error rather than silently using a different prompt.

Publishing requires a completed test with a successful Claude response and validated result for the edited prompt kind, using that exact draft version, plus a change note, admin authorization and an audit entry. A categorization draft must be tested on reconciled bank/card data. The confirmation screen shows the tested case/run, version hash and the version being replaced. Publication changes the active pointer atomically. Previous published versions and their run references remain inspectable; rollback is a new publication of a prior immutable text/version, with its own audit entry. Publication never reprocesses existing customer documents automatically.

## Persistence and provenance

Add one small `ai_test_runs` table to group runs and preserve their comparison metadata: `id`, test lead ID, start/end/status, chosen document IDs and hashes, prompt version IDs per kind, model/settings and schema hashes, assembled request snapshots per call, errors, note, and admin actor/time. Avoid large binary payloads and raw Claude responses. Restrict request snapshots and results to admin-only reads because dynamic merchant examples can contain private transaction text. Set retention and cleanup behavior with the test case.

Link canonical `document_parse_attempts` and `categorize_proposals` to a test run by nullable `test_run_id` references (or a small equivalent link if a legacy writer cannot take a column). Customer rows stay null. Preserve existing attempt/proposal append-only behavior and historical prompt/schema hashes. Re-running a test inserts new attempts and proposals; it never overwrites prior evidence. At display time, use the run ID to choose the correct attempt and proposals rather than “latest for lead.” If current category persistence only records the final rule-adjusted proposal, persist enough run-scoped provenance to show both the model's proposal and the deterministic rule outcome; do not invent an individual AI reason for each transaction when the model answered for a merchant group.

`admin_audit_log` records case creation/deletion, upload/run start, draft save and publication, using IDs and non-sensitive summaries. The test lead's generated contact placeholders must be clearly internal and non-deliverable, and all customer contact/payment entry points must reject `is_test` or be unreachable by construction. Any test case reused in the normal Leads detail remains visibly marked Test.

## Deletion and sensitive documents

An admin can delete a test case from its detail view after a clear confirmation. The operation verifies `is_test`, removes private storage objects, run request snapshots, parsed payloads, proposals and other case-owned sensitive derivatives, and then removes or tombstones the lead/document rows according to referential constraints. Append-only parse/proposal triggers require a deliberately scoped purge path for test cases; do not broadly disable their protections. Preserve only minimal admin audit facts (actor, action, case ID, time), without document content, merchant examples or paths. A partial deletion is reported and retriable; it must not show a false success while private files remain.

Because the user requested no source/original-case field, deleting a source customer case cannot automatically discover a document copied into a test case. Admins must manage those copies via the test-case deletion control. Existing document SHA-256 fingerprints may help a future private audit, but this feature does not create a provenance record.

## Errors and safeguards

- Show per-file upload validation and parse errors, schema validation failures, missing reconciliation evidence, and blocked categorization without exposing secrets or raw model output in logs.
- Keep bank, card and CIS reconciliation in code. A failed reconciliation displays the arithmetic and reason, and produces no expense categorization for that affected family.
- Display `reason` as a short model-supplied explanation of the proposed merchant-group category. Display deterministic exclusions separately. Do not present it as the model's internal reasoning.
- Enforce existing admin session checks on pages and every API route, service-role-only database access, private signed file URLs, and normal upload caps. The admin UI must not expose prompt editing or documents to customers.
- Prompt edits are sensitive production changes. Audit publication and protect against concurrent publishes with a transaction/uniqueness constraint. The publication confirmation shows the new prompt hash and its test result.
- Keep user-facing rules panel synchronized with the pure code rules; its source can be a read-only mapping next to rule definitions or a generated descriptor so it does not become an independent policy authority.

## Acceptance criteria

1. An admin can create a flagged test case, upload a single document or a mixed set, run the real pipeline, and see validated extracted values, reconciliation status, expense proposals and reasons without a customer account, consent assertion or notification.
2. One failed file leaves successful files inspectable. Categorization is blocked for unreconciled statement families.
3. A run records the exact prompt version and readable assembled request used for every Claude call; the admin can compare two saved runs on the same test case after prompt changes.
4. A draft can be tested and published; a draft without a successful validated test of its prompt kind cannot be published. New customer processing takes the active version, while saved/in-flight runs keep their pinned versions. A failed prompt lookup cannot silently change the version used.
5. Reconciliation and expense rules are explained in a read-only panel and remain code-enforced. AI reasons and code overrides are visually distinct.
6. Leads defaults, counts and search exclude flagged test cases before pagination; a filter includes them and a badge identifies them.
7. Deleting a test case removes its private files and sensitive result/request data while retaining only minimal audit facts. The endpoint cannot delete an ordinary customer case.
8. The UI uses existing shadcn components, works in admin dark mode and at narrow widths, and is keyboard accessible. Browser verification covers upload, saved comparison, prompt test/publish and the Leads filter.

## Verification plan for implementation

Use meaningful unit/integration tests for version pinning, publish transaction, forbidden prompt content, test-case authorization, side-effect isolation, default Leads filtering before row cap, run-scoped result selection, and scoped cleanup. Exercise a real multi-file run in staging with authorized sample documents to verify parser output, reconciliation, category reasons and historical request snapshots. The real-document check is a human review of extracted fields and explanations; it does not claim automatic accuracy measurement. Run the repository's required tests, typecheck, lint, build and Cloudflare preview for any changed runtime path before release.

## Out of scope

- Ground-truth labeling, feedback training, Claude fine-tuning and synthetic accuracy scores.
- A separate workspace or a duplicate leads/cases/documents schema.
- Recording whether an admin supplied a document separately or copied it from another case.
- Letting prompt text edit JSON schemas, tax/expense rules, reconciliation arithmetic, deterministic overrides or payment behavior.
- Automatically reprocessing existing customer cases on publication.
