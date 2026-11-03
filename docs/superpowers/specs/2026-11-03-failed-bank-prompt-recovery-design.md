# Governed recovery of a failed bank batch

## Intent and scope

Allow an authenticated administrator to move a wholly failed bank batch from its
old pinned extraction prompt to the currently published, approved bank prompt.
Publishing alone deliberately leaves existing batch pins unchanged. The immediate
use is the already-authorized recovery of Alex's two failed statements. This is a
general admin operation, with no customer-specific IDs in product code.

The synthetic corpus and parser release are independently validated and can ship
first. Recovery is a separate additive change with its own staging and review gates.
The user has authorized the overall recovery; this document makes the newly needed
application behavior reviewable before implementation.

## Approaches

1. Ordinary force-reparse: already available, but retains the old prompt and cannot
   satisfy the recovery request.
2. Direct database repin: smaller, but bypasses the governed UI requirement and is
   excluded by the user's instruction.
3. **Recommended:** a narrow audited admin recovery control, plus execution tracking
   in the shared bank parser to prevent a concurrent parse from using stale pins.
   This is the only approach consistent with the requested workflow and existing
   immutable batch-pinning contract. It adds a small database/API/UI surface.

## User-visible behavior

The existing bank batch review screen offers “Review prompt recovery.” It displays
the pinned and active bank prompt versions, document count, and a required reason.
The administrator reviews the exact document manifest and confirms “Use published
bank prompt.” Prior attempts remain visible. Recovery itself sends no documents.
The administrator then uses the existing parse and categorize controls.

If evidence changes or the batch is ineligible, the action refuses with a clear
reason and asks the administrator to refresh. It never silently resets processing
holds, retry budgets, proposals, document identity, or another prompt-kind pin.

## Execution safety

Every live bank invocation of the shared `runParseFile` registers execution under
the batch row lock before fetching bytes or resolving its prompt. Registration
validates canonical document identity and SHA-256. A `finally` block marks execution
finished only after parse-attempt persistence has completed. Test runs and card
parsing retain their existing paths. Failure to register blocks transmission.
An abandoned registration remains a blocker; elapsed time does not prove a request
did nothing. Recovery does not provide an automatic override for that condition.

The recovery transaction takes the same batch lock and the bank prompt publication
lock. It verifies an exact sorted ID/SHA-256 manifest, old-pin compare-and-swap, and
the replacement's currently active published identity. It changes only `bank_parse`.
Locks must follow the existing publication, canonical-document and claim lock order;
implementation review must prove no inverted acquisition order.

Recovery also increments a batch recovery generation in that transaction. For a
recovered batch, database checks reject a new bank request ledger insertion or parse
attempt unless it carries the current execution's generation and prompt identity.
Cover guarded, controlled and legacy ledger paths. New versioned begin RPCs preserve
the existing admission and transmission checks; callers without generation evidence
refuse after recovery. Unrecovered batches remain compatible with older callers.
These checks serialize on the batch lock. A pre-recovery request that inserts its
pending ledger row first blocks recovery; a recovery that commits first blocks a
stale request. The attempt check separately covers responses completed but not yet
persisted. Historical rows remain unchanged.

The guarantee is precise: recovery refuses known active work; after it commits,
an invocation from an earlier recovery generation cannot authorize a new bank-document
transmission or commit a parse result. It does not claim that no old JavaScript
invocation exists. Deployment timing and idle observations alone cannot prove that.

Recovery refuses unless the batch is live, unsuperseded, bank-only, and every active
document has a latest failed attempt. It refuses any reconciled attempt, existing
categorization proposal, active or unresolved execution/claim, uncertain transmission,
prepared/transmitted/uncertain admission, unresolved processing hold, unused send permit, or authorized
or paid return. Reads that cannot establish eligibility fail closed.

The pin mutation and audit insertion are one database transaction. The audit records
the server-derived current administrator, reason, exact manifest, and old/new prompt
IDs and hashes. It contains no statement amounts or customer contact details. A
failed audit rolls back the pin change. Same-pin requests refuse without a successful
recovery audit. RPC execution is service-role only; API
requests require the existing administrator authorization guard.

## Rollout and verification

Migrate additively before deploying the app. Recovery uses a default-closed feature
flag. Enable it only after the registration-aware Worker is deployed and the target
documents' latest requests have terminal ledger evidence with corresponding durable
parse attempts, no unresolved claims, and no unfinished execution registrations.
If that correspondence cannot be established, leave recovery unavailable. A failed
attempt write is not successful completion evidence. Elapsed time alone does not
open the gate. The database generation fences protect against an old invocation
that predates registration; the registry alone does not. Record transition evidence before
enabling the flag through the normal reviewed deployment workflow.

Tests must exercise concurrent admin parsing, the interval between ledger completion
and attempt persistence, automatic claims, document removal/reupload, prompt changes
after review, audit failure, existing reconciled/proposal evidence, and preservation
of other pins, and both orderings of legacy request/attempt writes racing recovery.
Run SQL against an isolated local database, relevant unit/API tests,
the full required suite and Worker build. Review the synthetic staging UI at desktop
and mobile widths, then run the 22-fixture live corpus before production promotion.
Separately create a synthetic staging live-path batch with an old published pin and
failed attempts. Exercise the real admin eligibility, repin, audit, unchanged other
pins, retry and successful categorization. This additional test covers the execution
registry that corpus test runs deliberately bypass; never use customer documents in
staging.

After production deployment, recover only the authorized batch through the UI,
reparse both original documents, categorize reconciled rows, and verify the Questions
gate from actual saved results. Do not send WhatsApp/SMS or invent successful results
if a document still fails reconciliation.

## Design review

A fresh reviewer inspected the shared parser, pin RPC, request ledger and claim
paths. The review found that pipeline leases exclude admin requests, and AI ledger
completion precedes saved attempts. The execution registration above addresses both
windows for new invocations. A follow-up review required the database generation
fences to cover old invocations during deployment. Implementation must retain
fail-closed behavior for abandoned executions and prove both database orderings.

Status: approved by the user on 3 November 2026; implementation authorized.
