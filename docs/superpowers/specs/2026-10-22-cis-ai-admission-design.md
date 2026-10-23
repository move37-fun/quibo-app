# CIS AI admission, Phase 2

## Boundary and rollout

Phase 1's four PostgreSQL AI permits and US$100 rolling 24-hour ledger ceiling
already include a reserve profile for `cis_parse`. CIS currently uses its older
claim function and global 600-steps-per-UTC-day stop. This phase gives CIS its
own default-off `CIS_AI_ADMISSION_ENABLED` gate. The 23 October staging test
request authorises an independent CIS staging rollout after Phase 1 staging
verification, while the bank/card production alert recipient remains pending.
Promote CIS to production only after both staging rollouts and the bank/card
production rollout have passed, in a later PR.
Neither phase changes the other's gate or transport flag.

## Chosen design

Use the same `statement_ai_admissions` transaction and ledger reconciliation for
all physical CIS model sends, including operator-triggered sends. A new
`claim_budgeted_cis_pipeline_file` verifies the canonical file, upload-link
ownership, payment state, existing parse and live claim, then enforces the
existing 30-step submission and 90-step per-lead UTC-day guards. In the same
transaction it reserves a physical AI slot and conservative maximum cost
before inserting a pipeline claim. The controlled CIS path does not read the
global 600-step stop. Capacity saturation writes a durable due row and creates
neither claim nor model request. Budget and provider holds write their reason
and retry time, and use the already throttled staff alert.

CIS gets a small queue table keyed by upload-link ID. Its due row survives a
lost Queue message, HTTP hop, Worker crash, or a pause before the first claim.
The scheduled sweep examines due CIS rows first, then the existing bounded
stall candidates. Rechecking a hold cannot consume a pipeline step. The row
is retired when current files are terminal or have a recorded parse failure,
so a later files-only upload on the same link can start fresh work. An
uncertain request blocks the row for staff review and cannot be recovered as
a fresh send. A successful file keeps the row due for the next file. Both
staging Queue and
production HTTP transports use the same database due state.

The SDK's CIS branch enters controlled admission only under the CIS gate. It
uses one physical attempt, the 12-minute deadline and the existing atomic
fingerprint/ledger begin. A prepared reservation is released after a no-send
refusal. A transmitted unknown outcome stays charged at its maximum and
creates the existing processing hold. No recovery path automatically resends
it. Manual retries still require the audited one-use permit. Prompt pinning,
ownership checks, reconciliation, and duplicate delivery behavior remain in
the existing parse path.

Customer and admin projections read the CIS due reason alongside file status.
Customers see capacity waiting, an active reading state, a provider or budget
hold, or a file that needs review. Staff see the exact hold reason, due time,
and recorded costs. A stale live claim does not leave a perpetual reading
state; the next sweep either recovers safe work or exposes the uncertainty
hold. Alerts remain keyed by reason and throttled in PostgreSQL.

## Alternatives considered

Using the bank/card `document_pipeline_queue` table would key CIS by batch,
although its actual work unit is an upload link that can span batches. It
would also make the bank sweep consume CIS rows as bank work. A dedicated CIS
due table is smaller and keeps ownership explicit. Cloudflare consumer limits
still cannot cover manual or HTTP sends or reserve spend with the ledger, so
PostgreSQL remains the admission authority.

## Verification

Test atomic cross-worker contention across bank/card/CIS for the fourth slot,
budget inclusion of all three families, crash and permit expiry, duplicate
Queue delivery, provider errors, missing/unknown usage, a budget hold,
automatic drain, and no second send after uncertainty. Run migration tests,
targeted unit/integration tests, the full suite, lint, typecheck, Next build,
and Cloudflare preview. On staging use synthetic CIS PDFs for a delayed
response and a burst above available concurrency; check customer and staff
states in Edge at desktop/mobile widths with screenshots. Verify actual Queue
and gate state before each rollout and monitor queue age, throughput, holds,
and ledger cost afterward. No customer document is used for control tests.
