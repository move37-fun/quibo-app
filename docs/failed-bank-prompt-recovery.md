# Failed bank prompt recovery

Publishing a bank prompt leaves existing batch pins unchanged. The bank batch review
page offers an audited recovery operation when `BANK_PROMPT_RECOVERY_ENABLED=true`.
The flag defaults closed. Recovery changes only the bank pin and recovery generation;
it retains documents, all previous attempts, other prompt pins, and processing history.
It does not send a document, categorize transactions, or contact a customer.

## Operator workflow

1. Open the lead's bank batch review. Select **Review prompt recovery**.
2. Inspect the previous/published versions and exact document ID/SHA-256 manifest.
3. Enter a reason describing the reviewed evidence, then select **Use published bank prompt**.
4. Return to the lead and use the existing parse controls, then categorize only reconciled results.
5. Verify durable per-document outcomes and the Questions readiness gate. A failed reconciliation
   remains a failure; never edit balances or loosen checks to complete recovery.

Eligibility requires a live, unsuperseded, bank-only batch whose documents all failed,
with no reconciled history or proposals. Holds, unused retry permissions, uncertain
transmissions, active claims/admissions/executions, authorized or paid returns refuse.
Changed evidence returns a conflict and requires another review. Unfinished execution
records have no age-based override: inspect request/result correspondence first.

## Deployment sequence

Apply the additive migration before deploying the registration-aware Worker with recovery
closed. Live bank parsing must register before fetching a document or resolving a prompt.
Request admission and saved attempts carry the execution identity. SQL checks generation,
canonical document/hash, and prompt identity under the same batch lock as recovery.
Legacy callers remain compatible on generation zero and refuse after recovery.

Before enabling the flag through a reviewed deployment, verify terminal request/attempt
correspondence and absence of claims, holds and unfinished executions. Exercise a wholly
synthetic non-test staging batch through the live admin path, including audit and other-pin
preservation. Corpus test runs deliberately bypass the live execution registry, so both
checks are required. Run the complete 22 current-year bank fixtures before production.

The mutation and `bank_prompt_recovered` audit row commit atomically. SQL resolves the
current administrator; request bodies cannot choose the actor. RPCs are service-role only.
Production recovery uses the admin UI, never a direct database update.

## Verification

`npm test -- test/bank-prompt-recovery-migration.test.ts` executes the SQL with the existing
claim, admission and transmission functions. `node scripts/ai-corpus/verify-bank-recovery-races.mjs`
requires the isolated `quibo-bank-recovery-postgres` PostgreSQL 17 container bound only to
127.0.0.1:55442. It creates a temporary database, exercises independent-session races,
and removes that database. It never accepts a remote database URL.
