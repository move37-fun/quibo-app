# Per-lead AI processing cost

Date: 20 October 2026
Status: Design direction approved; written specification awaiting review.

## Intent and agreed scope

Gabriel wants staff to see the Claude API processing cost associated with each
case or lead, understand what caused that spend, and open Anthropic's dashboard
for billing detail. The approved direction is a request-level usage ledger and an
AI processing cost card on each lead's Overview tab.

Display USD. Anthropic reports API costs in USD; converting to GBP would add an
exchange-rate assumption. Quibo shows an estimate based on recorded usage and
published prices, rather than claiming to reproduce an invoice. The existing
lead ID is the case attribution key; do not create a separate case entity.

The first release includes bank, credit-card and CIS parsing, merchant
categorisation, automatic processing, manual admin processing, and AI Testing
requests made through the app. Test runs remain attributable to their test lead
and are labelled as tests. Offline corpus commands are outside dashboard coverage.

## Feasibility and current evidence

- `lib/anthropic/parse-statement.ts` handles all three document families;
  `lib/anthropic/categorize-groups.ts` handles merchant classification. Both use
  streaming Claude Messages requests and currently pin `claude-opus-5`.
- The transports return input/output token usage only after accepting a usable
  response. Refusals, truncations and other unsuccessful responses can therefore
  lose usage despite having incurred cost.
- Parse evidence is stored in `document_parse_attempts`. Categorisation stores
  the same request's usage on each merchant proposal, so summing proposals would
  overcount. Neither table is the billing ledger.
- Stored results can be reused after document removal or batch replacement.
  Reuse does not incur another API request and must not generate another charge.
- Manual CIS, automatic CIS and AI Testing have separate callers. Instrumenting
  only the bank pipeline would miss app traffic.
- The installed Anthropic SDK retries eligible requests by default and exposes
  request IDs on its stream. A logical SDK operation is not necessarily one
  physical API request.

Anthropic's documented Cost API reports daily USD costs grouped by workspace or
description. It does not expose a Quibo lead dimension. Its console provides
broader usage and cost reporting, so the external link cannot promise a filtered
breakdown for the selected lead.

## Options and decision

1. **Request ledger, selected:** capture new request usage at the transport
   boundary and aggregate by lead. Supports failures, retries and deduplication.
2. **Sum existing processing evidence:** less work, but historical requests cannot
   always be distinguished and unsuccessful response usage is missing. Rejected
   as the primary cost source.
3. **Fetch Anthropic organisation reports:** useful for future reconciliation,
   but cannot attribute shared-key traffic to individual Quibo leads. Requires
   additional credentials and is outside this release.

## Request ledger and attribution

Add a server-only `ai_api_requests` table. Each row represents one actual HTTP
attempt to Anthropic, including an SDK retry, rather than a document, merchant or
pipeline hop. A logical operation ID groups related SDK attempts. Independent
pipeline retries receive new operation IDs because they can incur new spending.

Record the following fields:

| Group | Fields |
| --- | --- |
| Identity | UUID `id`, `operation_id`, `attempt_number`, provider request ID and message ID when available |
| Attribution | `lead_id`, optional canonical `document_id`, optional `batch_id`, optional `test_run_id` |
| Request | stage (`bank_parse`, `card_parse`, `cis_parse`, `merchant_category`), requested model, returned model, start/completion timestamps |
| Outcome | lifecycle state (`pending`, `completed`, `failed`), HTTP status, stop reason, safe error code |
| Usage | uncached input, output, cache reads, cache writes separated by five-minute/one-hour duration; nullable when unavailable |
| Pricing | currency `USD`, price-version ID, immutable rate snapshot, nullable estimated cost in integer USD nanodollars |
| Coverage | usage status (`known`, `unknown`) and pricing status (`priced`, `unavailable`) |

Constrain `(operation_id, attempt_number)` to be unique. Enforce uniqueness for
non-null provider request IDs. Finalisation is idempotent: repeating persistence
must never add a second cost. Finalised usage and price snapshots cannot be
overwritten; a new billable attempt always creates a new row. Pending rows can
be finalised once. Index lead and completion/start timestamps for aggregation.

Attribution is resolved server-side by existing ownership/document/batch loaders
and passed to the transports. A customer request cannot select an arbitrary lead
for billing attribution. All app-owned production calls require a resolved lead;
do not silently send an unattributed request. Existing guards still run before
any transmission. Attribution remains on the original lead after profile adoption
or document removal; filtering to active documents must not erase past spending.

Enable RLS with no client policies, revoke client table access, and grant only
the service role the required operations. Store no prompt, statement, response
text, merchant narrative, contact information, capability URL or credential in
this ledger. Lifecycle updates are restricted to their permitted transition.

## Capture lifecycle and failure behaviour

Add a narrowly scoped tracked client under `lib/anthropic/`; keep prompt assembly,
parsing and tax decisions in their existing modules. Both existing transports use
the tracked client. Their test injection seam remains available.

1. Resolve attribution and assemble/validate the request using the existing
   preflight and audit gates. A refusal before dispatch creates no billable row.
2. At the SDK's HTTP dispatch boundary, insert a pending row before each outbound
   attempt. Use the installed SDK's supported per-attempt middleware, without
   reading or logging the request body. Keep the SDK's existing retry policy and
   timeout behaviour. A ledger failure is a non-retryable middleware error.
3. Record response status and provider request ID. For a streaming response,
   associate the final message and usage with the HTTP attempt that produced it.
   Preserve streaming; do not buffer or duplicate the financial document.
4. Persist authoritative final usage before checking stop reason, response text,
   JSON validity or reconciliation. A refusal or truncation with usage is costed
   even though processing fails. A valid API response whose downstream database
   insert fails still retains its API cost.
5. HTTP failures and interrupted streams without authoritative final usage remain
   explicitly unknown. Do not assign zero based on status alone or extrapolate
   output tokens from response text. Prior failed SDK attempts remain separate
   from the final successful attempt and can make coverage partial.

If the initial ledger write fails, withhold that outbound attempt and return a
safe processing error. This introduces an explicit dependency: tracking storage
must be available before new chargeable app work starts. Do not classify this
local persistence error as a provider error eligible for automatic SDK retry.

If finalisation fails after transmission, retain the pending row and preserve the
existing processing result. Log identifiers and a safe diagnostic; never re-send
the model request to repair accounting. Admin treats pending rows as unknown
cost. No new alert channel or background repair job is introduced.

## Pricing and historical coverage

Keep versioned published rates in `config/ai-pricing.ts`, separate from regulated
tax figures. The calculator is pure and uses the applicable price snapshot and
the API's usage counts, including thinking already included in output usage.
Never add thinking tokens to output a second time.

Calculate using integer arithmetic in USD nanodollars and round for display only
after aggregation. Verify that each supported rate is exactly representable at
this precision; otherwise leave that rate unsupported. Cache duration subtotals
must not be added to their aggregate
again. A missing field must not become zero unless the SDK/API contract explicitly
defines its absence as zero. Preserve unknown usage instead of fabricating it.

Verify rates for the pinned model against official documentation during
implementation. Record the source and verification date in the rate version.
Use the returned model where available; accept a model alias only through an
explicitly verified mapping. Unsupported models, cache duration data or pricing
modifiers produce an unpriced record, never a fallback to another model's price.
Version the currently used standard/global, non-Batch pricing; record relevant
response/request modifiers to detect unsupported tiers, speed or geography.

Published-price estimates exclude negotiated discounts, credits, taxes and
foreign-exchange effects. Anthropic's billing report remains authoritative.

Do not automatically backfill historical rows in this release. Existing proposal
and parse records cannot prove complete or unique historical request usage.
Explain that processing before tracking began is excluded. Existing leads can
accumulate recorded costs going forward; neither their earlier spend nor a
missing ledger is displayed as a lifetime zero.

## Admin experience

Add `AiProcessingCostCard` to `/admin/leads/[id]` on Overview, using existing
shadcn components and Quibo semantic tokens. Load through a server-only admin
reader after the existing admin gate. This release adds no lead-list column or
organisation-wide cost dashboard.

The card contains:

- **Recorded AI cost (USD)**, labelled **Estimated**, summing priced requests.
- Subtotals for document parsing and merchant categorisation, request count,
  and the time of the most recent recorded request.
- A visible **Partial** state whenever requests have unknown usage, pending
  finalisation or unsupported pricing. State how many requests are excluded.
  Historical coverage text stays visible even when all recorded requests price.
- An expandable request table with timestamp, stage, model, outcome, token
  counts, estimated USD cost and provider request ID. Label test runs.
- **Open Anthropic cost dashboard**, linking directly to
  `https://platform.claude.com/cost` in a new tab with `noopener noreferrer`.
  Supporting text: “Shows workspace spending. This lead's recorded breakdown
  is shown here.” No lead data or undocumented filters go into the URL.

Show totals to two decimal places with explicit USD context; show a positive
total below one cent as `< US$0.01`. Request details may use up to six decimal
places to explain small charges. Show absent costs as **Unknown**, never `$0.00`.
No rows means **No AI costs recorded**, with the historical-coverage explanation.
A read failure means **AI cost information unavailable**, rather than the empty
state; the rest of the lead page remains usable.

Aggregate over every ledger row belonging to the lead, including removed files
and superseded batches. Perform totals server-side in SQL so Supabase row limits
cannot truncate spend. Paginate request details with stable timestamp/ID ordering;
pagination must not change totals. Follow existing admin table accessibility,
sorting and layout conventions. Load the card independently of the initial tab
query so local tab switches reveal the data correctly.

## Deployment and rollback

Ship an additive migration before the Worker that writes the ledger. The old
Worker ignores the new table. Exercise the migration and grants in an isolated
database, then use the normal develop-to-staging and release-to-production paths.
Never apply schema changes through the read-only production connector.

The new Worker encountering a missing ledger schema withholds new AI sends and
shows admin costs as unavailable. This must be tested explicitly; a missing table
must never be mistaken for no spend. Existing non-AI customer screens remain
usable. Rolling the Worker back preserves all cost rows, but requests made by an
older Worker are untracked; the UI must never promise complete lifetime coverage.

No Anthropic Admin API key, reconciliation cron, FX service, new npm dependency,
spend limit, customer-facing charge or change to tax calculation is required.

## Acceptance and verification

1. One categorisation response containing many merchants contributes one cost.
2. Real retries contribute separate rows; repeated finalisation contributes once.
   An SDK retry with unavailable usage makes the result partial without erasing
   the successful attempt's known cost.
3. Refusal, truncation, invalid JSON, failed reconciliation and failed result
   persistence retain usage when the API supplies it.
4. Interrupted streams, missing usage, pending writes and unsupported prices are
   visibly unknown. A missing ledger blocks dispatch; failed finalisation never
   causes another model call.
5. Bank/card/CIS, manual/automatic and AI Testing callers pass verified
   attribution. Reuse and preflight refusals create no additional API spending.
6. Pricing tests use independently calculated input/output/cache examples,
   sub-cent amounts and totals across enough requests to exceed normal query
   limits. Changing price configuration cannot rewrite existing snapshots.
7. Admin access remains required; direct client reads/writes are denied. The
   ledger and external URL contain no customer content or credentials.
8. UI checks cover priced, partial, empty, unavailable and historical states,
   local tab switching, pagination, and the external link. Capture desktop and
   mobile screenshots with synthetic data in the dedicated Edge profile.
9. Run `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`,
   identifier/copy checks and the applicable Cloudflare preview smoke test before
   proposing the implementation PR. Use stubbed SDK responses for verification;
   no paid API request or real customer document is needed.

## Sources

Verified against the repository and official documentation on 20 October 2026:

- [Anthropic Usage and Cost API](https://platform.claude.com/docs/en/manage-claude/usage-cost-api)
- [Anthropic API pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- [Cost and usage reporting in the Claude Console](https://support.claude.com/en/articles/9534590-cost-and-usage-reporting-in-the-claude-console)
- Installed `@anthropic-ai/sdk` source: per-attempt middleware and retry handling
  in `src/client.ts` and `src/core/middleware.ts`, request IDs in
  `src/lib/MessageStream.ts`.

## Review state

Self-review completed for placeholders, consistency, scope and ambiguity. The
next gate is Gabriel's review of this written specification. After approval,
write the implementation plan; implementation starts only after that plan is
reviewed and its execution method selected.
