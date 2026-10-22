# Bank prompt publication and pinned-batch recovery

**Date:** 22 October 2026
**Status:** Design for review

## Purpose and observed failure

Restore the staging Documents journey for the case identified by the user-provided private link, and prevent a code-only bank prompt change from being mistaken for a live prompt change. The case has thirteen bank PDFs in one active batch: four reconciled and nine failed with `transactions[0] had neither moneyIn nor moneyOut`. Questions remains disabled. A single authorized admin retry of the first failed file on 22 October failed with the same error.

The active staging `bank_parse` prompt is published version 8, SHA-256 `e2849ab622247a15325f765813dfd05fdf3f6208ec42c53391c654a2e2b4db76`. The batch pins that version. The corrected `buildBankStatementPrompt()` in code hashes to `2351e0284d0d9ce83aef53c1a75cfcc2301861096c603db9350020f0c1a6f56e`, but live parsing resolves `ai_prompt_versions` through `document_batches.prompt_version_ids`, not that builder. The retry persisted the old prompt hash. This proves why retrying unchanged could not exercise the corrected instructions; it does **not** prove that the new prompt will reconcile every file. The lead is not marked as a test case, and the stored PDF hashes do not match the checked-in synthetic fixtures.

Success means a reviewed bank prompt is published in staging, the nine failed files can be deliberately reprocessed under that one newly published version without retransmitting the four successful files, and the complete bank batch passes its existing reconciliation and categorization gates. The original attempts, batch pin, and successful four-file evidence remain available. No customer statement is copied into an AI test case.

## Prompt validation and publication

Create a bank prompt draft from the corrected code-built text. Keep the existing prohibition on disclosing the reconciliation equation and the existing JSON schema. Run the draft against the checked-in twelve-PDF balance-forward corpus and compare every parsed payment and balance with its oracle; require all twelve to reconcile and inspect any mismatch before publication. The corpus spans 1 April 2025 through 31 March 2026, so passing it does not establish full 2025/26 tax-year coverage through 5 April 2026.

Use the existing governed publication flow. Its database comparison contract requires both baseline and draft to reconcile every document in the comparison manifest, so use a separate, small synthetic case that passes under both versions for the required saved-run comparison, acknowledgment, and publication. The twelve-PDF draft run supplies the regression evidence; the smaller paired run satisfies publication control. If either gate fails, revise and retest the draft rather than bypassing the contract. Publication changes the active staging prompt for newly pinned batches only. Do not update the existing batch's `prompt_version_ids` or publish directly through SQL.

The admin prompt view and developer documentation must state plainly that code-built prompts seed or suggest drafts, while `ai_prompt_versions` is the live source. Show the active published version and its hash beside the local candidate hash so a future code change cannot silently appear deployed when it is not.

## Recovery of an existing pinned batch

Add an admin-only, audited recovery operation scoped to one active bank batch and an explicit set of stable document IDs. The server accepts only documents whose latest attempt is failed, that are still in that batch and not removed, superseded, held, or under a live parse claim. It refuses any already reconciled document. The operation stores the chosen active published bank prompt version ID and content hash once, the selected document IDs and their storage fingerprints, the initiating admin, timestamp, and a reason. Concurrent or duplicate recovery requests for a document are refused. Its selected version is immutable even if another publication occurs while the operation is in progress.

The existing one-file-at-a-time admin parser handles each recovery step with a narrowly scoped recovery ID. It resolves the operation's bank prompt version instead of the batch's original pin only for a selected failed document. Every other parse path keeps using the batch pin. Preserve the current audit-before-transmission check, provider request ledger, spending limits, claim exclusion, response validation, and append-only parse attempts. Record the recovery ID and actual prompt version ID with each new attempt; the existing prompt hash remains part of its evidence. A failed or uncertain attempt stops the operation and leaves that document failed or held for staff review, never an automatic resend loop. A reload resumes only work that has not already produced a durable result. The original batch pin stays unchanged as historical evidence. Mixed prompt versions in this batch are an explicit, auditable recovery exception, and the same schema and independent reconciliation rules check every file.

Offer this through the admin document view as “Retry failed files with published prompt.” Its confirmation names the selected files, old and target version/hash, and that their contents will be sent again to Anthropic. The action processes sequentially, reports each outcome, and stops on the first failure. The customer Documents page continues to use existing processing statuses; it never offers this admin action or exposes prompt metadata.

After all nine reconcile, rerun the existing whole-batch chain assessment and categorization path against the complete current manifest. Preserve prior proposals for audit, but make the customer read only the newest complete categorization attempt for this manifest; do not merge an old partial verdict into it or duplicate its payment groups. Only then should Questions become available if every other journey gate passes. If a file still fails, retain the precise operator diagnostic and customer-safe reason, and do not mark the batch complete.

## Data and API boundaries

An additive, service-role-only recovery table holds the immutable operation identity, batch, selected document IDs and fingerprints, target prompt version/hash, actor, reason, and lifecycle timestamps. Add nullable `recovery_id` and `prompt_version_id` references to append-only `document_parse_attempts`; existing rows remain valid and keep their hashes. The admin API creates an operation and advances one selected document per request. Both calls require the existing admin session and recheck current batch/document state server-side. Database constraints or a transactional claim prevent two recoveries or a normal parse from transmitting the same file concurrently. The API never trusts a client-supplied prompt text, storage path, lead ID, or force flag for this action.

No token or customer-facing route may select a prompt override. The operation and audit records store identifiers, hashes, and status, not document bytes, model response text, payment values, or customer contact details. The normal parser continues to store only its current sanitized failure detail on a live attempt.

## Verification and rollout

First, add tests that fail under the current code for the recovery eligibility, pinned-version override, one-file serialization, audit-before-send, repeat/race refusal, unchanged successful files, and durable resume. Test the prompt builder's balance-marker rule without exposing the reconciliation equation. Exercise the draft on the twelve synthetic PDFs and inspect the exact oracle diff; then use the existing paired-run review to publish in staging. Run the repository's required tests, lint, typecheck, build, and Cloudflare preview before deploying runtime changes.

In staging, verify the first authorized failed file reconciles under the new prompt version and inspect its persisted attempt hash and actual transaction count. Continue through the remaining eight only while results stay correct. Check the complete batch chain, categorization, customer Documents progress, and Questions navigation in Edge at desktop and mobile widths; capture review screenshots without the private link or customer data. A failure at any step stops further transmissions and leaves a visible admin recovery state. Production prompt publication and recovery are separate decisions and are outside this rollout.

The operator must explicitly authorize each live recovery operation before the first retransmission. The user authorized reprocessing these nine staging PDFs in this conversation; that authorization does not cover the four successful PDFs or other cases.
