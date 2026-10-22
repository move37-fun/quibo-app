# Bank prompt publication and staging batch recovery

**Date:** 22 October 2026
**Status:** Revised design approved in conversation

## Failure

The staging case has thirteen bank PDFs. Four reconciled and nine failed with `transactions[0] had neither moneyIn nor moneyOut`, leaving Questions unavailable. One explicitly authorized retry of the first failed PDF returned the same error. The lead is not marked as a test case, and its PDFs do not match the checked-in synthetic fixtures.

Live parsing reads the published `bank_parse` prompt from `ai_prompt_versions`, pinned in `document_batches.prompt_version_ids` on first use. This batch pins published version 8 with SHA-256 `e2849ab622247a15325f765813dfd05fdf3f6208ec42c53391c654a2e2b4db76`. The corrected code-built prompt hashes to `2351e0284d0d9ce83aef53c1a75cfcc2301861096c603db9350020f0c1a6f56e`. The retry stored the old hash, proving it did not use the corrected instructions. It does not prove the new prompt will succeed.

## Revised scope

Gabriel confirmed there are no users yet and authorized the quickest functional staging recovery, including destructive changes if needed. This supersedes the earlier proposed reusable recovery table, API, and UI. The current task is an operator-run repair for this one staging batch, followed by verification of the customer journey. Production and other cases are outside scope.

## Prompt publication

Create a draft from the corrected code-built bank prompt. Run it on the twelve checked-in synthetic balance-forward PDFs and compare parsed payments and balances with the oracle; require all twelve to reconcile and inspect discrepancies. The corpus covers 1 April 2025 to 31 March 2026, not the last five days of tax year 2025/26.

Publish through the existing governed flow. Its SQL contract requires both baseline and draft runs to reconcile every document in the comparison manifest, so use a separate small synthetic case that passes under both versions for the required comparison, acknowledgment, and publication. Do not bypass the publication contract or directly edit `ai_prompt_versions`. Confirm that the active staging `bank_parse` version and hash match the draft after publication.

## One-batch repair

Use a one-time, reviewed SQL transaction against staging. Before changing anything, read and record the batch's current pin, exact thirteen-document manifest and fingerprints, latest attempts, active published prompt, and any live parse claims. Abort if the batch is superseded or paid, the manifest changed, the nine target documents are not all currently failed, the other four are not reconciled, a target is held or removed, any relevant live claim exists, or the prompt is not the reviewed published version.

Update **only** the `bank_parse` entry of this batch's `prompt_version_ids` to the new published version ID. Leave the other prompt kinds, all prior attempts, and all four reconciled documents untouched. Save a durable operator audit entry with the old and new version IDs and hashes, the batch ID, the nine stable document IDs, and the reason; store no document contents or figures. The SQL must be idempotent or fail closed on a second run, and must be executable as a transaction so a failed check changes nothing. This is an explicit exception to normal pin immutability, confined to this staging repair.

After the transaction, use the existing admin one-file parser to retry only the nine failed documents, serially. Inspect the first file's transaction count, reconciliation and stored prompt hash before proceeding. Stop immediately on any failed result or unexpected status; do not start an automatic resend loop. The previous four reconciled attempts remain the current results for their documents.

## Completion

Run the existing whole-batch chain check and categorize the complete manifest through the existing admin path. Check that the current proposal set covers every current merchant exactly once and that customer Questions becomes available only when all journey gates pass. If categorization has a prior attempt, use the existing explicit admin force path only after checking that this is necessary, and inspect the resulting current proposals. Preserve old parse/proposal evidence for diagnosis.

Verify staging in Edge at desktop and mobile widths with customer data redacted from review screenshots. Run relevant repository checks before any runtime deployment. If the corrected prompt or a retried PDF still fails, stop and diagnose; do not declare the case fixed. No production prompt publication is authorized by this design.

Gabriel explicitly authorized retransmission of the nine failed staging PDFs to Anthropic. That authorization does not cover retransmitting the four already reconciled PDFs or other cases.

## Staging execution, 22 October 2026

Published bank prompt v9 (`5f8e66ab-e0ff-4133-b362-d8c732eee491`, SHA-256
`2351e0284d0d9ce83aef53c1a75cfcc2301861096c603db9350020f0c1a6f56e`)
after all twelve synthetic balance-forward PDFs reconciled and the required
paired comparison was acknowledged. A guarded, audited transaction repinned
only the target batch. All nine failed PDFs then saved reconciled results under
v9; the other four retained their earlier reconciled results. The whole-batch
chain check returned `reconciled` with no unparsed files. Customer Documents
shows all thirteen bank files read and checked. After Gabriel's `Retry`
instruction, the existing admin categorization route stored 31 current
proposals for 31 unique merchant keys (18 proposed, 10 personal, 3
unplaceable). Edge then showed `Continue to Questions` enabled, and the token
Questions page loaded.

An independently deployed guarded-send migration created `uncertain_ai` holds
between the repin and retry. Each held file's earlier provider request had
completed HTTP 200 with `end_turn` and a saved invalid response under v8. The
normal admin hold route could not schedule a retry while the durable Queue flag
was off. The operator used the existing audited hold-resolution database
function to issue one single-use permit per exact file, then ran the existing
admin one-file parser. Every permit was consumed and every new parse persisted.
This differs from the planned direct admin retry, but preserved the guarded
send and append-only audit evidence.

Final review found that the held-file check did not lock the independently
keyed `statement_file_decisions` table against a concurrent insert. The
checked-in operator script now locks that table for the transaction. A linked
CLI execution has no authenticated app-admin actor, so its audit actor columns
stay null while metadata names the agent execution and Gabriel's authorization.
An initial append-only supplement incorrectly used the related browser admin
as actor. A further append-only event corrects that attribution, leaving both
historical rows intact. The batch was not repinned again.

A separately reported staging upload had one bank PDF with ten pending model
request records, no saved parse, and an active `uncertain_ai` hold. Its automatic
queue row was blocked to prevent further sends. The repeated ten-minute claim
expiries and unfinished HTTP-200 requests are consistent with a long-running
transport stall; publishing the prompt alone cannot fix it. The later staging
Worker deployment contains the durable Queue binding and enabled gate.
Gabriel's `Retry` instruction authorized one controlled
resend. The audited admin hold route returned `scheduled: true` and the durable
Queue started one new provider request. That request completed and saved a
reconciled 141-transaction parse. The automatic successor categorized 66 unique
merchant groups, and no active hold remains. Edge shows the file read and
payments categorized. `Continue to Questions` remains disabled because this
May–August 2024 statement does not cover the required 2025/26 months. The
original “Waiting to be read” defect is resolved; the separate coverage gap
requires statements for the selected tax year.
