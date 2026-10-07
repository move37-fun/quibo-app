# Admin records removal and shared documents

Date: 7 October 2026
Status: Design approved in conversation; written specification awaiting review.
Branch: `feature/admin-dashboard-documents`

## Intent and agreed scope

Staff need a simpler admin dashboard and one place to inspect uploaded documents. Remove Lead Imports and Blocked Returns throughout the product and schema. Replace the CIS Documents and Bank Statements record lists with Documents. Preserve existing files, processing history, lead ownership and document access controls.

The user explicitly chose to retain ongoing Facebook → n8n lead intake and to remove the checks that reject unsupported return types. Imports performed in future use a one-time n8n workflow rather than a maintained cohort-import feature.

The earlier lead Documents improvements remain: distinct document types, a global upload-link action, filenames opening audited files in a new tab, parse status and categorisation status in one list.

## Current dependencies

- `lead_import_batches` is more than an admin list. `app/api/leads/from-lead-form/route.ts` loads its consent wording and WhatsApp declaration. `leads.import_batch_id`, the lead detail loader and cohort-import tooling also reference it.
- Blocked Returns is backed by `tr2_refusals`. The prepared-return API writes refusal records when TR2 answers require unsupported supplementary pages. The printed download checklist also tells handwritten-route customers to stop.
- `cis_documents` combines upload-link credentials, submission metadata and file metadata. `bank_statement_uploads` stores batches with a JSON file array. Neither represents one uploaded file per row.
- Parse results, categorisation, review confirmations, pipeline queues and leases use the existing parent IDs, storage paths and file indices. Changing display order must never change processing identity.
- Migrations run before the deployed worker changes. Dropping an old table before compatible code is deployed breaks existing readers and writers.

The isolated worktree predates the identity-contract changes visible in the original checkout. Before implementation, compare current develop, the shared test schema and the worktree. Integrate matching committed contracts through Git; do not copy or overwrite another checkout's unfinished changes or recreate removed identity columns.

## Removal of Lead Imports

Delete its sidebar entry, route, table-view configuration, import-only components, cohort-import command and implementation, import-only types and tests, and the batch lookup on lead details. Keep ordinary lead creation, campaign attribution, paid-cohort assignment and the ongoing n8n endpoint.

Before removing the batch table, copy necessary consent evidence to a nullable `leads.consent_provenance` JSON object. This contains the original wording, wording source, privacy-notice URL, originating form identifier/name, campaign attribution, capture channel and the original nullable WhatsApp declaration. Unknown evidence remains unknown; it is never converted to permission. Keep existing consent timestamps, versions and current withdrawal state authoritative. Import execution bookkeeping, export checksums, row counts and batch relationships are retired.

The final n8n request identifies the originating form with `formId` instead of `batchId`. A versioned, trusted server-side form configuration supplies consent wording and the WhatsApp declaration. Payloads cannot grant themselves messaging permission. Missing or unknown configuration fails before inserting a lead. Keep bearer authentication, validation, duplicate handling, submission timestamps, provisioning, intake-link creation and existing send/suppression rules.

Provide a concrete n8n request-mapping example and configuration instructions. Deploy the compatible contract before switching the workflow. Temporarily support the old request only during migration; remove that adapter before completion. Do not alter the external workflow without access and authorisation. If its switch cannot be verified, the destructive contract stage stays pending rather than breaking intake.

After the switch and backfill are verified, drop `leads.import_batch_id`, its FK and indexes, `lead_import_batches`, and its dedicated trigger/functions. Preserve historical migrations; introduce explicit forward migrations. Update documentation, schema types and privacy inventory.

## Removal of Blocked Returns and rejection checks

Delete the sidebar entry, `/admin/tr2-refusals`, its table-view configuration, refusal store, refusal writes, tracking-only fields and tests, and the `tr2_refusals` table and dedicated schema objects.

Remove supplementary-return-type rejection from the form, prepared-return API and domain helpers. All answered TR2 combinations may proceed. Retain strict answer completeness where the printed-identity route asks questions and preserve the actual answers in the generated PDF. Do not substitute a blanket answer.

Replace the handwritten checklist's instruction to stop with an instruction to complete TR2 truthfully and obtain, complete and include any additional pages required by those answers. Give equivalent instructions for printed answers. Explain that this download supplies SA100 and SA103S; it does not calculate or generate additional income schedules. The user is responsible for completing those before filing. Remove the obsolete manual-review refusal copy and revise related product documentation.

This scope removes TR2 return-type rejection. Tax-year support, region/rates gates, short-form turnover limits, malformed-input checks, ownership, authorisation and payment requirements remain: they are separate from the Blocked Returns feature. Additional form generation and expanded tax calculations are outside this change.

## Shared document architecture

Use a single `documents` table with one row per uploaded file, regardless of category. Its canonical fields are:

| Field | Purpose |
| --- | --- |
| `id` | Stable file identity |
| `lead_id` | Nullable ownership during migration; ownership required for new case uploads |
| `batch_id` | FK to a shared upload batch |
| `document_type` | Checked vocabulary: `cis`, `bank`, `credit_card` |
| `file_index` | Original position in the processing batch |
| `storage_bucket`, `storage_path` | Existing private object location |
| `name`, `mime_type`, `size_bytes` | Original file metadata |
| `uploaded_at` | Original receipt time; server-stamped for new uploads |

Enforce unique storage object identity, unique batch/file index, nonnegative sizes and file indices, and valid types. Do not introduce an arbitrary `other` type that claims unsupported files are processable. Future supported types extend this vocabulary deliberately.

Use `document_batches` for upload consent, account metadata, available periods, ownership/session metadata, receipt dates and processing leases. This is one shared batch table, not separate tables by document category. Use `upload_links` for credentials, expiry, revocation and identity-claim state where applicable. Links may exist without files and may accept multiple upload events. Pending links are not fabricated document rows.

Preserve private Storage buckets and paths, avoiding file copies. Separate buckets are storage locations, not competing document inventories. CIS files map to `cis`; existing `sourceType: credit_card` maps to `credit_card`; legacy bank files without this field map to `bank`. No new manually entered statement periods or removed identity properties are introduced.

Expose one server-side document repository and a metadata-only projection for the UI. It resolves documents, batches and processing evidence. Upload doors, admin lists, lead details, customer review and pipeline callers use this canonical inventory. Type-specific parsing and reconciliation remain separate domain algorithms.

Consolidate the two parse-result stores into a shared append-only `document_parse_attempts` table keyed by `document_id`, with original result IDs/timestamps, outcome, reconciliation diagnostics, typed parsed JSON, model and usage metadata. Validate payloads by document type. Link file-level processing/review records to canonical documents and batch-level categorisation/leases to shared batches. Preserve reconciliation-before-categorisation, retries, active-claim uniqueness, latest-result ordering and all original file indices. Keep operational history; do not collapse attempts into a mutable status field.

Retire the old CIS/bank metadata and parse-result tables only after every caller and dependent relationship has been migrated. Existing audit entries remain immutable. They may retain historical subject names without implying the old feature or table still exists.

## Documents UI and access

Replace the two Records sidebar destinations with `/admin/documents`. Both the global page and lead Documents tab reuse one table component and one row projection. Global rows include the lead; lead details apply a server-side lead filter. Provide All, CIS, Bank and Credit card type filters, search, existing pagination/sorting conventions and clear empty/error states.

Each row shows filename, type, lead when relevant, receipt time, available account/period, MIME type/size, parse status and categorisation status. Distinguish unparsed, running, failed, reconciled and unavailable evidence. CIS is not expense-categorised; do not present it as a failed categorisation. Batch-level evidence is labelled as batch-level, not invented as per-file success.

Keep audited signed-URL access and synchronous new-tab opening. Resolve bucket/path server-side from document identity, enforce admin authentication and lead ownership where applicable, and never expose upload tokens, raw parsed contents or signed URLs in server-rendered lists. The upload-link action sits above the lead list and explicitly applies to all supported types. Parsing/categorisation controls retain their feature gates and confirmation behaviour.

Remove old record-list routes and links. Any preserved deep-link compatibility for statement review resolves canonical IDs and is explicitly tested; no route reads a retired table. Missing records return a controlled not-found response.

## Migration and rollout

1. Inspect deployed schema, code version, migrations and workflow contract read-only. Inventory dependent functions, constraints, triggers, views, indexes, RPCs, grants and application references. Use test Supabase as the default; production remains read-only.
2. Add shared tables and provenance fields. Keep old code working. Backfill with deterministic mappings from each legacy parent and storage object. Preserve parent UUIDs when unique across both sources; otherwise map every dependent reference explicitly. Backfill rejects unexplained duplicate objects or unresolvable references rather than silently discarding data.
3. Deploy transitional writers that atomically maintain both representations and compatible readers. Complete an idempotent catch-up backfill, switch n8n and prove both document doors and its intake contract work.
4. Deploy canonical-only readers/writers and stop legacy jobs. Drain or transfer active processing claims before removing legacy storage. Verify old tables are no longer queried or written.
5. Apply contraction migrations: remove legacy tables/columns/functions and temporary compatibility code. Use explicit dependency removal, not blanket `CASCADE`. Run an orphan-reference and schema/grant audit.

Each migration stage must be tested against an isolated database restored with representative fixtures before shared test application. Before contraction, compare document counts, storage identities, lead associations, consent evidence, parse attempts, categorisation and processing claims. Back up retired data. Retain the backup outside the active schema; do not retain duplicate document tables as archives.

Before contraction, rollback can switch back to compatible readers. After contraction, rollback requires restoring retired schema/data and matching application code; reverting the application alone is insufficient. Stage boundaries must be represented in deployment, not merely several migrations that all execute before one worker release.

## Verification and completion

- Test populated and empty migration fixtures, mixed bank/card batches, repeated CIS uploads, pending/revoked/expired links, ID collisions, unknown consent evidence and rerun/backfill behaviour.
- Prove truthful unsupported TR2 answers reach both output formats, survive PDF filling and receive supplementary-page instructions. Keep independent validation tests passing.
- Prove n8n intake survives without `lead_import_batches`, rejects untrusted consent assertions, and honours STOP/suppression and duplicate behaviour.
- Verify file links, type filters, status updates, parsing/retry indices, review access and mobile rendering in a real browser. Exercise session and token upload doors.
- Run tests, lint, typecheck, build, migration checks and Cloudflare preview. Verify the relevant schema states and application logs together.
- Regenerate database types and update rules/docs/privacy inventory. Search executable code for retired references and inspect the resulting Supabase schema for dangling dependencies. Historical migrations and immutable audit records are legitimate historical references.

Completion means both removed features are absent, the shared document inventory drives all current views and upload paths, existing files/history remain reachable, n8n intake is verified, and the final test schema contains no superseded feature tables or compatibility adapters. Production promotion is a separate deployment step.
