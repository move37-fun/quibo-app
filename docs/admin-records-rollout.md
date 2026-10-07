# Admin records and document rollout

The compatibility release removes Lead Imports and Blocked Returns navigation,
cohort-import tooling and the supplementary-return rejection checks. Facebook
intake accepts trusted `formId` evidence while the existing `batchId` workflow
continues to work until its external switch is verified.

The Documents pages use the new per-file `documents` inventory. `upload_links`
separates credentials from files, `document_batches` records receipts, and
`document_parse_attempts` preserves historical parse evidence. No storage object
is copied or made public. Category-specific parsers and their reconciliation
rules remain in place.

## Compatibility release

1. Review and merge the compatibility PR into `develop`. Its additive migrations
   run before the worker deploys: consent evidence, shared schema, then backfill.
2. Run `select public.check_document_inventory();` on quibo-test. Require `ok: true`
   and no mismatches. It returns only IDs/reasons; never tokens or statement data.
3. Test lead/global Documents, file opening, upload-link revocation, session/token
   uploads and manual/scheduled parsing on quibo-test. Existing writers mirror
   inventory and parse evidence within the same PostgreSQL transaction.
4. Configure `LEAD_FORM_CONSENT_CONFIG` from the existing trusted form evidence,
   preserving unknown declarations as null. Apply the n8n mapping described in
   [the intake contract](n8n-lead-form-contract.md), and verify executions use
   `formId` without sending a test message to a real customer.

The compatibility release deliberately retains legacy tables and processing
references. They cannot be dropped while the deployed worker still uses them.
No contraction script belongs in this release's automatic migration directory.

## Later contraction release

After the compatibility deployment and n8n switch are evidenced:

1. Remove the temporary `batchId` intake adapter and import-batch queries. Deploy
   the independent lead writer before running `supabase/maintenance/remove-lead-imports.sql`.
   Back up the retired rows and confirm every linked lead has independent evidence.
   The script requires the operator's `quibo.lead_form_contract_verified` setting.
2. The blocked-return writer is already removed. After that worker is deployed,
   back up the retired rows and run `supabase/maintenance/remove-blocked-returns.sql`.
3. Move remaining upload, customer and pipeline adapters, proposal/review references
   and active leases to canonical document batches/files. Drain or transfer claims;
   preserve the current retry limits, held-file decisions and original indices.
4. Prove canonical-only operation with old inventories unavailable. Require the
   read-only verifier to pass again before preparing the final document drops.
   Drop dependencies explicitly, with no blanket CASCADE. Retire the temporary
   mapping, mirror functions and compatibility view after their last caller is gone.
5. Update the privacy inventory to match the applied schema and rerun Supabase's
   schema/grant checks. Production promotion remains a separate approval.

## Validation performed locally

The isolated PostgreSQL fixtures cover schema constraints/grants, colliding
legacy UUIDs, repeatable CIS receipts, revocation, idempotent backfill, preserved
parse IDs/timestamps, and replacement batches created by customer removal. CIS compaction tests preserve file/parse identities through first and middle removal, later uploads and backfill reruns. Filename/lead search and sorting run before pagination in a service-role-only query.
Prepared import/refusal cleanup SQL is executed only inside rolled-back fixtures.
Unit and browser checks cover shared rendering, original parse indices, type
filters, audited new-tab file opening and document Details controls.
