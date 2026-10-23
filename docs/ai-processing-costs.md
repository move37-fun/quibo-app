# AI processing costs in admin

Each lead's Overview includes **Recorded AI cost (USD)**. The figure is an
estimate from new Claude API requests recorded by Quibo and the published price
version saved with each response. Anthropic bills in USD; this view performs no
GBP conversion and excludes discounts, credits and taxes.

## Reading the card

- **Estimated** is the priced sum of all recorded requests for this lead,
  including unsuccessful responses and real retries. Parsing and categorisation
  have separate subtotals. Removed documents and superseded batches still count.
- **Partial** means some requests have unknown usage, pending finalisation or
  unsupported pricing. Those requests are excluded from the priced sum. Their
  count is visible; their detail cost is **Unknown**. If none can be priced, the
  total itself is **Unknown**.
- **No AI costs recorded** means the ledger has no rows for this lead. It does
  not assert that processing was free. There is no historical backfill: usage
  from before this release is excluded.
- **AI cost information unavailable** means the accounting read failed. The
  remaining lead detail remains usable.
- **Request details** shows each attempt's stage, model, outcome, token counts,
  estimate and provider request ID. AI Testing calls belong to the test lead and
  carry a **Test run** label. Reusing a saved result creates no new cost row.
- **Open Anthropic cost dashboard** opens the workspace report at
  `https://platform.claude.com/cost`. Anthropic does not provide a Quibo lead
  filter. Detailed lead attribution is shown within Quibo; the external report
  remains the source for invoiced spending.

The sum is computed in PostgreSQL across the whole ledger, independently of the
25-row detail pages. Prices and monetary totals use integer nanodollars, returned
as decimal strings. Totals are rounded for display; positive sub-cent totals
show `< US$0.01`. Request details show up to six fractional digits.

## Capture and failure behaviour

`lib/anthropic/tracked-message.ts` observes each physical HTTP attempt through
the SDK's per-attempt middleware. Controlled bank/card live requests keep the
streaming request but use one physical attempt and a twelve-minute deadline.
Its callers provide server-resolved lead, canonical document, batch and test-run
IDs. The ledger stores usage and safe
accounting metadata only, never documents, prompts, responses or credentials.

The pending row must persist **before** a new request is sent. An unavailable
ledger therefore pauses new AI processing with a safe transport error. No paid
request is made to test whether accounting works.

Final usage is saved before stop-reason or downstream parsing checks. A refusal,
token-ceiling truncation, invalid response or failed reconciliation can still
cost money. A disconnected stream has unknown final usage. When finalisation
fails after a model call, its pending row remains visible as unknown; the model
result is preserved and is never re-sent to repair accounting. An operator can
use the request ID and timestamp when investigating Anthropic's report. There
is no automatic repair job. Budget and provider holds send a database-throttled
staff SMS at most once per reason per rolling day; unknown SMS outcomes are not
resent automatically.

## Bank and card admission

The bank/card admission gate uses PostgreSQL as the authority for four concurrent
AI request slots and a reviewed US$100 rolling 24-hour ceiling. Before each live
model send it reserves a conservative maximum: US$11.60 for a statement parse or
US$10.40 for merchant categorisation. The bound uses the pinned Opus 5 model,
one million input tokens priced at the one-hour cache-write rate, and the
configured maximum output tokens. A changed model, token ceiling, premium speed,
or server tool request fails closed until the bound is reviewed.

The ledger finalisation replaces each reserve with a priced actual cost. A
pending, failed or unpriced request retains its maximum for the rolling window.
The activation timestamp in `statement_ai_budget_policy` excludes earlier
unreserved requests from the new ceiling; they remain in the ledger and visible
as unknown costs. Unreserved live requests after activation, including CIS
while its own gate is still off, count toward the bank/card ceiling.

Capacity waits have a durable queue due time and use no model request or
pipeline claim. A budget hold rechecks every five minutes, and a provider hold
rechecks after its cool-down. Staff see those reasons beside recorded costs;
customers see a saved-document waiting state. A category request with an
earlier send requires a staff reason in the append-only audit log. The database
binds that approval to one new physical request. An uncertain parse still uses
the existing document hold and one-use audited retry permit.

## CIS admission (separate gate)

`CIS_AI_ADMISSION_ENABLED` defaults off independently of the bank/card gate.
When enabled, CIS uses the same four physical permits and US$100 rolling
ledger ceiling. Its controlled claim reserves US$11.60 before inserting a
pipeline step. It preserves the 30-step submission and 90-step per-lead UTC-day
guards; the former blocks for staff review and the latter writes a due row for
the next UTC day. The old 600-step global stop applies only to the fallback
path. A `cis_pipeline_queue` row keyed by upload link makes capacity, budget,
provider, and daily allowance waits recoverable by the scheduled sweep in
either Queue or HTTP transport. A recorded parse failure retires the due row
so a later upload can proceed. An uncertain parse blocks the row for staff
review. The ledger and existing processing hold prevent an uncertain
request from being sent again automatically. An audited staff retry inserts a
one-use permit and rearms the matching CIS due row in the same database
transaction; a missing live document rejects the approval.

The bank/card and CIS gates are released independently. The CIS migration is
additive, and a Worker with the CIS gate off continues through the old claim
and guarded ledger path. Check the actual deployed Worker flags, Queue binding,
and applied migrations before enabling either gate in each environment.

## Schema and rollout

1. Apply `20261020160000_ai_api_request_costs.sql` through the normal deployment
   flow before shipping the Worker. It adds `ai_api_requests`, immutable evidence
   guards, idempotent `finalize_ai_api_request`, and `read_lead_ai_costs`.
2. Browser roles have no table or RPC permissions; the server's service role
   reads and writes the ledger. Attribution IDs have no cascading foreign keys,
   so deleting a source or test case does not erase the accounting evidence.
3. Deploy the complete reader/writer change to staging, then promote through the
   established release flow. No new secret or external integration is required.
   Never use the read-only production connector for migrations.
4. If the new Worker encounters an old schema, it withholds AI sends and shows
   unavailable costs. Other customer screens remain compatible.
5. Worker rollback preserves the additive table and existing evidence, but
   requests made by an older Worker are untracked. Do not describe totals as
   complete lifetime spending after a rollback or mixed-version interval.

## Price changes and validation

`config/ai-pricing.ts` contains versioned rates with source and verification date.
Add a new version when prices change; never rewrite an existing version or saved
snapshot. Unsupported model IDs, service tiers, geography or speed are unpriced.
Cache-write duration subtotals are charged once, and inclusive output usage is
not increased again for thinking tokens.

Verification uses fake upstream SSE with the real SDK and an isolated PGlite
database. Run `npm test -- test/ai-costs-flow.test.ts test/ai-costs-migration.test.ts
lib/anthropic/tracked-message.test.ts`, then the repository's full test, lint,
type, copy, build and Cloudflare preview checks. UI fixtures and screenshots must
use synthetic data; no paid request or customer statement is needed.

Sources: [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing),
[Usage and Cost API](https://platform.claude.com/docs/en/manage-claude/usage-cost-api).
