# CIS automatic statement parsing and customer progress

**Date:** 2026-09-18  
**Status:** approved design, implementation pending  
**Scope:** automatic CIS parsing for every supported customer upload door, truthful token-review progress, customer-confirmed CIS tax inputs in the prepared return, and a safe manual-admin fallback.

## Objective

When CIS files are successfully persisted through any customer upload route, Quibo schedules server-side parsing without requiring an administrator to click Parse. Each uploaded file is processed independently, with durable success/failure evidence and customer-safe progress on the token-scoped review flow.

Reconciled CIS figures become a customer-reviewable draft tax input. They do not become final return inputs until the customer confirms them. The confirmed snapshot is then used by recompute and the generated PDF. Bank/card expense categorisation remains independent. Parsed CIS materials are a suggestion only: they become an allowable materials expense only when the customer explicitly confirms that the cost was personally paid and should be claimed.

## Current system and constraints

- CIS submissions are rows in `cis_documents`; their ordered file list is the persisted `files` JSON value, with storage fallback only where the existing parse-target contract requires it.
- Parsed CIS results are append-only rows in `parsed_cis_statements`, one row per file and separate from bank/card `parsed_statements`.
- The existing admin route parses one CIS file at a time and remains the manual fallback.
- Bank automation uses bank-batch-specific sequencing and balance/categorisation invariants. CIS has no balance chain and no categorisation phase.
- Cloudflare Worker execution uses internal routes plus `waitUntil`; one invocation must make at most one model call.
- Private storage paths, upload tokens, signed URLs, raw model responses, figures, and audit metadata are never customer-visible or logged.

HMRC’s current SA103S notes say box 9 includes the full subcontractor income before CIS deductions and box 38 contains total CIS deductions; the official form lists box 20 as total allowable expenses. These mappings are verified against the current GOV.UK SA103S materials and remain subject to the customer confirmation gate: [SA103S notes](https://assets.publishing.service.gov.uk/media/69ce15395cf899414a0bc69f/SA103S_Notes_2026.pdf), [SA103S form](https://assets.publishing.service.gov.uk/media/69c12ae013101e9908704a53/SA103S-2026.pdf).

## Design decisions

### Dedicated CIS work model

CIS automation does not insert CIS files into `bank_statement_pipeline_steps`. A dedicated table, `cis_statement_pipeline_steps`, represents one automatic attempt/lease for one CIS file. The parent work identity is the CIS submission (`document_id`); the file identity is the immutable persisted storage path plus its ordered file index. The effective uniqueness key for an active automatic attempt is `(document_id, file_path)`.

The table records only operational state needed to safely advance work:

- `document_id`, `lead_id`, `file_path`, and `file_index`;
- `hop_number`, `created_at`, `claimed_at`, `lease_expires_at`, and `finished_at`;
- `outcome`: `claimed`, `succeeded`, `failed`, `held`, `expired`, `stopped`;
- a closed operational reason such as `invalid_response`, `file_unavailable`, `transport_failed`, `audit_unavailable`, `persistence_failed`, `cap_exceeded`, `hop_exceeded`, or `read_failed`;
- no file bytes, model response, parsed figures, signed URL, token, or storage URL.

The table is append-only for claim identity fields. A partial unique index prevents two live automatic claims for the same CIS file. A claim may be expired after the shared lease TTL, allowing a later automatic attempt to recover a crashed worker. The admin route does not use this lease and remains available as a deliberate fallback.

### Submission and kickoff

The shared CIS store is the convergence point for all customer doors. After files and the relevant metadata have been persisted successfully, these methods schedule the submission:

- files-only session submission (`recordStatements`);
- files-only token submission (`recordStatementsByToken`);
- identity-bearing token submission (`submitCisDocuments`).

The trigger is invoked after persistence, never before. It is best-effort: a kickoff error is logged to operations without converting a successful upload into an upload failure. Newly appended files are discovered from the authoritative ordered file list and only outstanding files are scheduled; previously reconciled files are not retransmitted.

The in-memory store exposes the same observable kickoff contract for tests and local development without logging file contents or credentials.

### Runner, lease, and retry behavior

The CIS runner follows the bank pipeline’s safety conventions but has CIS-specific sequencing:

1. Validate `AI_PARSE_ENABLED`, `AUTO_PIPELINE_ENABLED`, `PIPELINE_TOKEN`, and a non-empty `ANTHROPIC_API_KEY` before dispatching or transmitting. Missing/disabled configuration fails closed.
2. Read the CIS submission and parsed status. A failed state read is not treated as an empty submission.
3. Enforce CIS-specific per-submission, per-lead/day, global/day, and hop ceilings. Counts are fail-closed when unavailable. The per-submission cap is sized to the configured maximum CIS file count; the hop ceiling is independent and prevents dispatch loops.
4. Expire only stale automatic claims, then claim the first outstanding file in file-list order. Reconciled files and explicitly held files are skipped. Failed files are terminal for automation and are never automatically retransmitted.
5. Fetch a short-lived signed URL, write the system-actor audit row before transmission, and fail closed if the audit write fails.
6. Make one CIS model call. Validate the response with the existing parser and preserve the existing ±1p deduction reconciliation tolerance.
7. Store the validated outcome in `parsed_cis_statements` before dispatching another hop. The pipeline dispatches the next hop only after the result is durably stored.

A model/validation/reconciliation failure is recorded in `parsed_cis_statements` with a customer-safe mapped reason. If transmission occurred but the parsed result cannot be persisted, the claim is durably stopped with `persistence_failed`, operations are alerted, and the file is not automatically redispatched. This is the same disclosure rule as the bank pipeline: a known transmission without durable result evidence requires deliberate operational intervention. The claim row is the durable operational stop; a parsed-result row is created whenever the database can accept one.

The runner uses an internal route trampoline that responds before doing the next hop and schedules it through `waitUntil`. The scheduled sweep resumes only runs with an accepted claim that are stale or have a dispatch gap. It does not turn historical customer uploads into automatic work when no kickoff claim was accepted.

### Audit and idempotency

Automatic parsing uses the existing reserved system actor representation and the existing `statements_parsed` audit action. The audit row is written before the model receives document bytes. Audit failure prevents transmission. Automatic parsing refuses an already reconciled file; only the existing authorised manual `force` operation may explicitly re-send one.

No automatic worker can transmit the same file concurrently because claim acquisition is atomic and protected by the active-claim uniqueness constraint. A second worker seeing a live claim exits without transmitting.

### Customer-safe progress contract

The token-scoped parsing status response adds an optional `cis` group so old browser responses remain renderable. Each CIS file projects only:

- the sanitised filename;
- `waiting`, `reading`, `read`, `failed`, or `held`;
- a closed customer-safe failure reason;
- an opaque hold reference when the existing hold action is allowed.

`reading` is emitted only when a live, unexpired automatic claim names that file. A stale claim is not shown as live reading. `read` means the latest durable CIS result reconciles successfully. `failed` includes malformed/unsupported files, storage/transport failures, and reconciliation failures through a closed reason map; it never exposes internal recon codes or details. `held` is an explicit customer choice.

The hold endpoint accepts only the token and an opaque token-scoped file reference. The server resolves that reference to the submission and file identity; customer input never supplies a document id, lead id, or storage path.

The existing bank and card groups, categorisation status, and response fields remain unchanged. CIS is displayed in a separate group and is never described as categorised. CIS-only progress is considered active while any CIS file is `waiting` or live `reading`; polling stops when every CIS file is `read`, `failed`, or `held`. Transient status-read failure is represented as an error state, not an empty/no-work response.

### Tax and product invariants

- A reconciled file contributes to a server-side draft aggregate containing gross paid, CIS deducted, and materials evidence. Draft values are shown with their source files and are not used to authorise or generate a return.
- The customer must review every reconciled file and confirm the aggregate before the values reach recompute or the prepared-return/PDF boundary. A customer can correct the aggregate; the correction is recorded as a new customer-confirmed answer/snapshot rather than rewriting the parsed evidence.
- After confirmation, gross paid is the proposed box 9 input and CIS deducted is the proposed box 38 input, subject to the existing customer-answer and authorisation contract. The flow must still make clear that box 9 covers all business income, not only statements that happened to be uploaded.
- Parsed materials are never silently substituted for the customer's declaration. They are only included in box 20 when the customer explicitly confirms that they personally paid the materials cost and want to claim it; otherwise the existing categorised-expense total remains authoritative.
- If any reconciled file is unreviewed, or a confirmed CIS review becomes stale after new reconciled files arrive, authorisation and PDF generation refuse until review is complete.
- No CIS file is added to bank/card expense categorisation.
- Existing CIS parser validation, permitted deduction rates, and ±1p deduction tolerance remain unchanged.
- Parsed evidence remains reviewable by authorised staff through existing admin surfaces, subject to current privacy and erasure rules.

## Migration and privacy impact

Add a migration for `cis_statement_pipeline_steps` with RLS enabled, no anon/authenticated grants, indexes for submission/outstanding lookup and stale-claim sweep, and the active-claim uniqueness constraint. Add the table to the explicit privacy-erasure map because it has no cascading foreign key and contains operational identifiers. Migration tests must verify constraints, RLS/grants, indexes, and erasure coverage.

The migration must not alter existing bank pipeline tables or parsed tax data. Rollback is the feature flag off-switch plus route disablement; the table and rows may remain for audit/diagnosis, while the existing admin parser continues to work. A code rollback must not cause customer uploads to fail because kickoff is non-fatal.

## Testing strategy

Focused tests must cover:

- all CIS upload doors reaching the shared kickoff;
- no kickoff after persistence failure;
- disabled flags/missing secrets dispatching nothing;
- first-outstanding selection, reconciled skipping, failed-file non-retry, and concurrent-claim exclusion;
- successful result storage advancing exactly once;
- post-transmission persistence failure stopping without redispatch;
- CIS caps, hop ceiling, lease expiry, and sweep/resume;
- audit failure preventing transmission;
- safe status projection, live reading claims, opaque hold references, and transient read failure;
- CIS-only polling/termination, old response-shape compatibility, and unchanged bank/card categorisation;
- parsed CIS figures never entering recompute or prepared-return inputs;
- parsed CIS figures entering recompute/PDF only after a durable customer confirmation snapshot;
- migration, privacy/erasure, route, component, and browser-flow behavior.

The runtime verification must use `npm test`, `npm run typecheck`, `npm run lint`, migration tests, `npm run build`, `npm run preview`, and relevant Playwright/browser checks. The real-browser flow must upload CIS-only documents, observe waiting/reading/terminal success and failure, refresh/reopen the token, verify no admin action is needed, and verify bank/card work independently.

## Boundaries

- **Always:** preserve bank pipeline invariants, fail closed on audit/read/cap failures, keep kickoff non-fatal to uploads, avoid sensitive logging, and use tests before implementation changes.
- **Ask first:** broad changes to bank pipeline tables, tax/recompute behavior, new dependencies, or changing the customer-safe state vocabulary.
- **Never:** put tokens/document ids/storage paths in customer-authoritative requests, store raw model responses, retransmit failed CIS files automatically, silently alter customer declarations, or add CIS to expense categorisation.

## Success criteria

1. Every supported customer CIS upload path schedules each newly persisted file without an admin click.
2. At most one model call occurs per worker invocation, with audit-before-transmit and durable result-before-next-hop ordering.
3. Reconciled files are never automatically retransmitted; failed files require deliberate manual intervention; stalled runs recover through lease expiry and sweep.
4. Token review exposes truthful per-file CIS progress and safe closed-set outcomes, including opaque customer holds, while preserving old response compatibility and independent bank/card status.
5. Reconciled CIS figures appear as a reviewable draft, and only confirmed values reach recompute, authorisation, and the generated PDF; unreviewed/new files block the return.
6. Customer-confirmed materials are the only CIS-document-derived expense amount that can reach box 20; unconfirmed materials never do.
7. Full unit, typecheck, lint, migration, build, preview, and real-browser verification provide evidence for the customer flow.

## Open questions

None. The customer hold behavior is approved: CIS failures support “Carry on without it” through an opaque token-scoped reference resolved server-side.
