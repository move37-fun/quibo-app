# Bank Prompt Staging Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Get the thirteen-file staging bank batch through parsing, categorization, and the customer Questions gate using the corrected published prompt.

**Architecture:** Publish the corrected bank prompt through the existing governed workflow, then use a guarded one-time transaction to change only this batch's `bank_parse` pin. Reuse the current admin parser and chain/categorization controls for the nine failed files; no new recovery service or UI is needed.

**Tech Stack:** Next.js 16, TypeScript, Vitest, Supabase Postgres, Anthropic, Microsoft Edge.

**Spec:** `docs/superpowers/specs/2026-10-22-bank-prompt-recovery-design.md`

## Global Constraints

- Staging only; do not publish a production prompt or repin any other batch.
- Retransmit only the nine currently failed PDFs; leave the four reconciled PDFs and all prior attempts intact.
- Keep document bytes, model responses, payment values, and customer contact data out of the repair SQL, audit metadata, logs, and screenshots.
- Preserve the existing publication comparison gate, parse audit-before-send check, provider ledger, reconciliation gate, and tax-year/Questions gates.
- Stop after the first unexpected parse, chain, or categorization result; do not start an automatic resend loop.
- Confirm the SQL connection host is the staging Supabase project `jrfyfzmvrepjnlefimwm` before executing.
- Treat categorization as a separate Anthropic disclosure. The automatic approval
  review initially stopped it; Gabriel subsequently instructed `Retry` for the
  two pending staging actions.

## Review Focus

- A document was replaced or removed after preflight: the repair transaction must reject the changed manifest before repinning.
- Another parse is running: an unexpired live claim must reject the repair; recheck claims and latest attempts before each manual retry, and keep other admin tabs idle because the current admin route has no shared claim.
- The published prompt changed between review and execution: the transaction must require the exact reviewed version ID and hash.
- A failed file was already successfully retried: the repair and operator checklist must exclude it, including after a reload.
- Existing categorization rows cover only a partial or stale manifest: Questions must stay gated until current groups have one usable current proposal each.

---

### Task 1: Validate and publish the corrected staging prompt

**Files:**
- Read: `lib/statement-parse/bank-statement.ts`, `lib/ai-testing/prompts.ts`, `supabase/migrations/20261013230000_ai_prompt_publication.sql`
- Read: `scripts/ai-corpus/validate.mts`, `scripts/ai-corpus/run.mts`, `test/fixtures/ai-intake-corpus/02-parser-formats/06-balance-forward-bank/expected.json`
- No product-code change.

**Interfaces:**
- Consumes: `buildBankStatementPrompt(): string` and the existing admin AI Testing draft/run/compare/acknowledge/publish workflow.
- Produces: reviewed staging `bank_parse` `{ id: string; content_sha256: string }`, with SHA-256 matching the draft; record the twelve-PDF oracle result and the smaller paired comparison receipt.

- [x] **Step 1: Establish the failing baseline.** Read staging's active `bank_parse` ID/hash and this batch's pin; assert they equal the old published version, while `buildBankStatementPrompt()` has hash `2351e0284d0d9ce83aef53c1a75cfcc2301861096c603db9350020f0c1a6f56e`.
- [x] **Step 2: Exercise the draft.** Save the code-built text as a bank prompt draft in staging. Run all twelve checked-in synthetic balance-forward PDFs, compare every payment and balance to `expected.json`, and require twelve reconciled with no oracle differences. If this fails, revise the draft and repeat this step.
- [x] **Step 3: Use the publication gate.** On a separate small synthetic case that reconciles under both old and draft prompts, save baseline and draft runs, review/acknowledge the comparison, and publish through the existing admin workflow. The SQL gate must pass without modification.
- [x] **Step 4: Verify publication.** Read the active staging bank prompt again and confirm its ID/hash are the reviewed draft's; save the IDs and hashes for Task 2. Confirm this batch still pins the old ID, as expected.

### Task 2: Guard and audit the one-batch repin

**Files:**
- Create: `scripts/ops/repin-staging-bank-prompt.sql` (one-time operator transaction; no hard-coded private link or PDF contents)
- Create: `supabase/migrations/20261022140000_audit_bank_prompt_staging_repin_vocabulary.sql` (extend the action-column comment)
- Modify: `lib/admin/audit.ts` (add the one-time action to `AuditAction`)
- Read: `supabase/migrations/20261013200000_ai_prompt_seed_and_pin.sql`, `supabase/migrations/20261013160000_canonical_document_pipeline.sql`, `supabase/migrations/20260728120000_admin_audit_log.sql`

**Interfaces:**
- Consumes: batch ID; exact old and new prompt IDs/hashes; thirteen stable document IDs plus SHA-256 fingerprints; nine failed document IDs; agent execution channel and Gabriel's authorization, all obtained in read-only preflight.
- Produces: unchanged batch except `prompt_version_ids.bank_parse = newPromptId`, plus one append-only `admin_audit_log` success row carrying IDs, hashes, reason, execution channel, and authorization. A linked CLI run has no app-admin actor. Abort atomically on any mismatch.

- [x] **Step 1: Write the rejection checks first.** In the SQL transaction, lock the target batch and thirteen documents; assert an active nonsuperseded/unpaid statement batch, exact manifest/fingerprints, four latest reconciled and nine latest failed, no holds/removals or unexpired live parse claims, old pin equals supplied ID, and new prompt is the exact active published ID/hash. Raise an exception before any update on failure.
- [x] **Step 2: Prove a check fails.** Run inside `BEGIN ... ROLLBACK` with a deliberately wrong expected manifest hash and confirm the transaction aborts with no changed pin or audit row. Repeat with a wrong new prompt hash and a simulated already-reconciled target. These are the Review Focus regression checks for changed input, stale publication, and repeat execution.
- [x] **Step 3: Add the minimal mutation.** Update only the `bank_parse` JSON key, with an equality guard on the old pin. In the same transaction, insert an `admin_audit_log` row with action `bank_prompt_staging_repin`, subject type `lead`, batch/lead IDs, old/new version IDs and hashes, nine stable document IDs, reason, execution channel, and authorization. Add the action to `AuditAction` and a new migration re-commenting the column vocabulary. No PDF contents or financial values. Require exactly one updated batch and one audit row.
- [x] **Step 4: Dry-run and execute once.** Re-read the staging manifest and latest attempts; run the valid transaction with rollback and inspect the expected row/audit output. Then execute the same reviewed transaction with commit. Read back the new pin, unchanged other prompt keys, unchanged thirteen attempts, and audit row. A second execution must reject the old-pin check.
- [x] **Step 5: Commit the reviewed operator script.** Stage the operator SQL, vocabulary migration, and audit type; run the repository checks required by `CLAUDE.md`, then commit as `ops: guard staging bank prompt repin`.

Final review correction: the checked-in script now takes a table lock that
blocks concurrent held-file inserts. Linked CLI execution has no app-admin
actor; its audit metadata names the agent and Gabriel's authorization. An
initial append-only supplement incorrectly used the related browser admin as
actor. A further append-only event corrects that attribution without editing
the historical rows or repinning the batch.

### Task 3: Retry only the failed files and finish the journey

**Files:**
- Read: `app/api/admin/bank-statements/[batchId]/parse/route.ts`, `app/api/admin/bank-statements/[batchId]/chain/route.ts`, `app/api/admin/bank-statements/[batchId]/categorize/route.ts`
- Read: `lib/bank-statements/parsed-status.ts`, `lib/bank-statements/proposal-status.ts`, `lib/upload/parse-progress.ts`
- No product-code change unless a newly observed failure proves it necessary; if so, stop and amend the plan before more transmissions.

**Interfaces:**
- Consumes: nine stable document IDs mapped to current file indices; existing admin `POST /parse` with `{ index }`, `POST /chain`, and `POST /categorize`.
- Produces: thirteen current reconciled documents, a ready whole-batch chain, a complete current proposal set, and an enabled customer Questions step when other gates pass.

- [x] **Step 1: First-file gate.** Resolve the first failed document ID to its current index. Submit one existing admin parse request. Check response, persisted attempt's prompt hash and transaction count, and independent reconciliation. Continue only if it used the new published hash and reconciled correctly.
- [x] **Execution deviation: resolve new safety holds.** A newer staging
  guarded-send migration held the nine old failures. For each exact file,
  verify the old provider request completed and the old invalid result was
  saved, then create an audited single-use permit through the hold-resolution
  database function before the existing admin parse request. The admin hold
  route could not schedule work before the durable Queue flag was enabled.
- [x] **Step 2: Finish the other eight serially.** Before each request re-read that stable document's latest attempt and index; send only if latest is still failed. After each response require a durable reconciled attempt with the new hash. On any failure, stop and keep its diagnostic for review. Confirm the four original reconciled documents have no new attempts.
- [x] **Step 3: Rebuild downstream results.** Run the existing whole-batch chain check. Categorize only once the chain is ready; use the current admin force path only if a prior categorization attempt blocks a necessary rerun. Check the newest current proposal coverage has no missing merchant keys or duplicate current groups, and that old proposals remain historical evidence.
- [x] **Step 4: Verify the customer path.** In Edge, check Documents progress and Questions navigation at desktop and mobile widths. Check the admin audit trail and provider ledger correspond to the nine intended PDF transmissions. No shareable screenshot was retained because this was an operational repair of private staging records, with no UI code change. Desktop and 390px Edge snapshots showed the first case categorized with Questions enabled; the second case read and categorized with Questions still gated by missing 2025/26 coverage.

### Task 4: Record the operational conclusion

**Files:**
- Modify: `docs/superpowers/specs/2026-10-22-bank-prompt-recovery-design.md` (append actual staging result and prompt IDs/hashes; omit private/customer details)
- Modify: `.claude/rules/document-intake.md` (one concise trap: code-built bank prompt changes do not publish or repin existing batches)

**Interfaces:**
- Consumes: verified output from Tasks 1–3.
- Produces: durable explanation of what was published, what was repinned, which gates passed, and any remaining failure.

- [x] **Step 1: Document verified facts.** Add the publication ID/hash, one-batch repair outcome, parse counts, chain/categorization/Questions result, and any remaining limitation; do not write a success claim for a gate that failed.
- [x] **Step 2: Verify and commit.** Run `npm test -- --maxWorkers=1`, `npm run lint`, `npm run typecheck`, and `npm run build`; run `npm run preview` if runtime code changed. Commit the documentation and any remaining reviewed changes only after the required checks pass. The full suite passed after the implementation change; a later full run had one unrelated transient filing-form failure that passed in isolation. No runtime code changed after the passing full suite.

### Follow-up: separately reported one-file staging stall

The second reported upload has ten HTTP-200-started provider requests with no
saved result and an active `uncertain_ai` hold. Its legacy automatic queue row
was blocked to stop repeated sends. The newly deployed staging Worker has the
durable Queue gate and binding enabled; the reviewed hold-resolution RPC now
rearms a blocked batch atomically with a single-use permit.

- [x] Confirm the ten pending requests remain without saved results and the
  safety hold and queue state match the exact document fingerprint.
- [x] After explicit approval for one additional PDF transmission, use the
  existing audited admin hold-resolution route with `retry: true`. Confirm it
  returns `scheduled: true` and the queue processes at most one provider send.
- [x] Check for a saved parse or a new review hold. Stop on a new hold; do not
  release it or retry again automatically. Verify customer Documents status.
  The single send saved a reconciled 141-transaction parse, and the queue
  categorized 66 unique merchant groups. Documents shows the file read.
  Questions still requires 2025/26 statement coverage; this PDF is from 2024.
