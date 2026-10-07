# Admin records compatibility review checkpoint

One fresh whole-branch review identified three Important issues. The single fix pass reproduced and corrected CIS compaction/slot reuse while preserving file IDs and parse history, blanket-No TR2 instructions, and missing inventory-wide search/sorting. Each reproducer failed before its implementation fix. There were no Critical or deferred Minor findings.

Final verification: 5,574 unit tests passed (22 intentional skips), eight PostgreSQL rollback fixtures passed, lint/typecheck and Next/Cloudflare builds passed, Cloudflare preview answered successfully, and browser search/sort/filter/new-tab/parse/mobile checks passed without page errors.

This checkpoint covers the compatibility release only. No remote database write or n8n switch was performed. Canonical-only processing and destructive schema contraction remain required after the staged deployment. The user’s complete cleanup goal is not yet achieved.

## Rulings made

- compatible writers use PostgreSQL triggers rather than application dual writes — the existing metadata RPC and mirror share one transaction and ownership checks remain intact — cost if wrong: compatibility triggers need replacement before contraction.
- Tasks 1–3 share one compatibility commit — inventory, backfill and write mirroring must land together before canonical readers can work — cost if wrong: larger migration review surface.
- repeated CIS receipts use fingerprint receipt timestamps for distinct generic batches while retaining the original manifest index — current pipelines still address the upload-link parent during compatibility — cost if wrong: canonical pipeline cutover must resolve the parent across those receipt batches.
- surviving files retain their canonical identity when customer removal replaces a batch; a rerun of the superseded source cannot overwrite the replacement state — preserves parse evidence and idempotency, verified by the removal/backfill regression — cost if wrong: replacement manifests need an explicit identity mapping.
- prepare and review the compatibility release before deployment, then continue canonical-only processing and contraction in later releases — deployed callers and n8n must switch before legacy schema removal — cost if wrong: additional staged releases and delayed final table cleanup.
- preserve the transaction inspector and activity filters merged by PR #680, wiring its inspector through canonical document metadata in both shared views — current develop behavior must survive consolidation — cost if wrong: extra per-batch read cost until canonical review storage is introduced.
- canonical-only upload/customer/parse/lease/pipeline operation stays for the next app release — deployed legacy processors remain compatible through transactional mirrors — cost if wrong: later processing migration and delayed table contraction.
- batchId adapter and n8n switch stay deployment-dependent — retaining the adapter keeps ongoing intake available until exact form evidence is configured and workflow executions verified — cost if wrong: additional adapter cleanup.
- destructive import/refusal/document contraction stays outside this compatibility release — old deployed callers still use those tables — cost if wrong: delayed complete schema removal.
- production migration/live reconciliation is unproven and no production writes are authorized here — isolated rollback fixtures verify SQL but cannot establish actual live data reconciliation — cost if wrong: environment-specific issues await staged verification.
- supplementary form generation and other-income calculation remain excluded — customers obtain required schedules and complete truthful answers as approved — cost if wrong: separate form-generation work.
- browser/build checks use executor evidence — final browser and Cloudflare preview are directly observed, no redundant reviewer test run — cost if wrong: browser coverage is limited to synthetic fixtures before remote deployment.

## Deferred minors

None.
