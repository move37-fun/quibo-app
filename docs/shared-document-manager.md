# Shared document manager

Approved design: September 24, 2026.

Documents and AI Review render the same account groups and inline uploaders.
Each account has one upload action below all its batches. Both pages allow new
bank and credit card accounts, as well as more CIS statements. Empty uploaders
start open on Documents and closed on AI Review. Questions remains read-only.

Each send stores its own batch and receipt timestamp. Processing still reconciles
each batch independently. The account grouping is for upload ownership and
presentation; it does not join reconciliation chains or change tax calculations.

## Account identity

Migration `20260924120000_statement_accounts.sql` adds server-only account records
and separate bank/card references on upload batches. Separate references preserve
older batches containing both document families. Composite foreign keys bind each
account reference to the batch's lead.

The token upload route accepts either an existing `accountId` or a fresh
`newAccountId`. The store resolves the token to its lead before resolving the
account, and rejects another lead's account or the wrong document family before
uploading bytes. New-account UUIDs survive retries within the uploader. Numbering
is allocated under a database lock so simultaneous tabs cannot reuse a label.

Historical batches with matching labels retain their existing grouping within
the same lead and family. Unlabeled batches remain separate and explicitly
unlabeled. Their actual account cannot be inferred. Other upload clients that
omit account identity remain supported as legacy batch-only uploads.

## Rollout

The migration has been applied and recorded on the test project used by localhost.
Production has not been changed. Deploy the migration before this application
code: batch reads now join the account records. An application rollback can leave
the additive schema in place. Do not drop it while the new application is serving.

The status endpoint keeps its non-distinguishing null response. Only the
authenticated server page can authorize displaying an initially empty manager.
Documents retains its bank-and-CIS requirement for continuing; each upload can be
saved independently. Existing file links, failure explanations and receipt times
are shared across both steps.


## Exact-file duplicate prevention

Migration `20260924140000_document_fingerprints.sql` adds a server-only SHA-256
registry scoped to the authenticated lead. All Supabase bank/card upload doors and
all CIS upload doors use it. Filenames, upload dates, account choice and document
family do not change content identity. Different claims never share lookups.

Before staging files, older stored files of a matching size are fingerprinted as
needed. Size is an optimization only; equality always requires the SHA-256 of the
actual bytes. Historical CIS bucket-only manifests are preserved with a conditional
write before further appends. A failed history read refuses the upload rather than
silently disabling duplicate prevention.

The database commits fingerprints and accepted file metadata together. Concurrent
uploads receive duplicate receipts without creating another batch or triggering
another parse. Mixed submissions accept new files and skip duplicates. New CIS
objects use immutable nested paths, and the atomic append preserves concurrent
uploads of different files. Existing duplicate batches are not deleted or merged.

The shared uploader reports skipped files with the previous account and receipt
time where available. Digests, storage paths and lead IDs are not added to these
receipts. Matching statement periods in PDFs with different bytes is outside this
exact-file check. The fingerprint migration is applied on the test project only.

## Documents URL

The stepped journey uses `/upload/[token]/documents` for the Documents page. The previous `/cis` URL validates the token and redirects to `/documents`; it does not record a station visit. Both routes remain gated by `TOKEN_JOURNEY_STEPPED`. With the flag off, the Documents page remains at `/upload/[token]`. No database migration is required for this route change.

## Bank/card processing allowance

The three-upload limit is replaced with 87 processing reservations per lead in a rolling 24-hour window. Parsing a file and categorizing a batch each consume one reservation. Failed and expired reservations count; duplicate uploads rejected before the pipeline do not. Account labels and upload batching do not create fresh allowances. The 29-step batch limit, 300-step global daily limit, lease expiry and chain-depth limits remain. These are operation limits, not a precise currency budget. CIS retains its separate limits.

Migration `20260924160000_bank_pipeline_budget.sql` serializes budget checks and claim insertion with a transaction advisory lock. The RPC derives lead ownership from the batch. The 29/87/300 limits in SQL must stay synchronized with `config/auto-pipeline.ts`. Tables and functions are service-role only. The migration was applied to quibo-test on 2026-09-24; production has not been changed.

Only upload kickoff or token-authorized recovery enrolls a batch in `bank_statement_pipeline_queue`. The sweep includes enrolled uploads that never started and durable budget pauses, without enrolling unrelated historical uploads. Due queue entries are considered oldest-first, followed by legacy stalls. A processing reservation and its completion refresh recovery timing; unsuccessful dispatches do not extend the 30-minute recovery window. Budget pauses wait until enough reservations leave the rolling window, then receive a fresh dispatch window. Failed processing reservations stop automatic recovery rather than resending a possibly transmitted document.

The status response exposes only pause timing for the authorized claim, with per-file pause markers. Paused files use a static icon and saved-document copy. An open browser can sleep until the next eligible retry; deployed recovery also uses the existing scheduled sweep. `next dev` does not run Cloudflare cron, so localhost needs an open/reopened page or an explicit sweep to recover after the browser closes.

Regression fixtures cover the RPC and attempt-count boundary. The full test suite,
lint, type checking, Next production build and Cloudflare Worker build passed before
this work was committed.

## Sorting status and explicit technical retries

Sorting is derived per upload: waiting for documents, queued, actively categorizing,
completed, paused, blocked, or unknown. A live categorization lease is required
for the spinning sorting indicator. Completed batches alongside blocked batches
show “Available payments categorized. Some documents need attention.”

Migration `20260924170000_bank_parse_retry.sql` provides one customer-requested
retry per file for an invalid AI response. The token and opaque file reference
resolve ownership server-side. Held files, document-kind mismatches, exhausted
batches, and batches with existing proposals cannot request this retry. The
request is consumed atomically with the next processing reservation; all existing
29/87/300 limits still apply. No failed file is automatically retried. This
migration is applied to quibo-test only.

The Questions pages and their answer/disposition endpoints may use completed
batches while terminal failures remain disclosed. This opt-in does not apply to
return preparation, preview, or authorization: those retain the incomplete-batch
gate. Pending document parsing still waits as before.

Set-aside documents are acknowledged exclusions, not unresolved sorting failures.
The remaining documents must still form a valid statement chain. If an exclusion
leaves a gap, that upload reports that its remaining statements do not join up and
its payments are not included; the summary distinguishes this from unreadable files.
