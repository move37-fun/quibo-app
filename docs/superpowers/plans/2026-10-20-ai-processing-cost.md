# Per-lead AI Processing Cost Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show each lead's recorded Claude API cost estimate in USD, explain its coverage and requests, and link to Anthropic's cost dashboard.

**Architecture:** Capture each physical API attempt with the installed SDK's per-attempt middleware and persist final usage before interpreting the response. A server-only ledger stores immutable price snapshots; a database function returns complete totals and a page of requests together. A small client card uses server-loaded initial data and an admin-only pagination endpoint.

**Tech Stack:** Next.js 16, React 19, TypeScript strict, Supabase/PostgreSQL, installed `@anthropic-ai/sdk` (^0.133.0), Vitest, existing PGlite dev dependency, shadcn Base UI, Cloudflare Workers/OpenNext.

**Spec:** [2026-10-20-ai-processing-cost-design.md](../specs/2026-10-20-ai-processing-cost-design.md)

## Global Constraints

- Display USD. Use integer USD nanodollars internally and decimal strings across SQL/JSON/React boundaries; never serialize JavaScript `bigint` directly.
- “No Anthropic Admin API key, reconciliation cron, FX service, new npm dependency, spend limit, customer-facing charge or change to tax calculation is required.”
- “Do not automatically backfill historical rows in this release.” Historical processing is always excluded explicitly.
- “If the initial ledger write fails, withhold that outbound attempt and return a safe processing error.” A finalisation failure preserves the model result and leaves unknown cost.
- “Store no prompt, statement, response text, merchant narrative, contact information, capability URL or credential in this ledger.”
- Keep streaming, SDK retry/timeout behaviour, existing feature gates, ownership proofs and pre-transmission audits. No new model or sampling parameters.
- Node `.nvmrc` = `24.15.0`; npm and the existing lockfile. Cloudflare-compatible code, with no Node-only dependency in the request path.
- British prose, American identifiers, semantic theme tokens, Base UI `render` rather than Radix `asChild`, no em dashes in UI copy.
- Work on the existing isolated branch/worktree (`docs/ai-processing-cost-design`, `/private/tmp/quibo-ai-cost-transparency`) or transfer its commits to an isolated `feature/ai-processing-cost` branch based on develop. Preserve unrelated checkout changes; never commit to develop/main.
- Tasks are implementation review boundaries, not separate deployments. Ship the additive migration before the complete Worker integration. Before each implementation commit, require `npm test` and `npm run lint` to pass; stage named task files only.

## Review Focus

1. Two concurrent SDK operations can finish in reverse order: each response must retain its own lead and attempt. Tested in Task 3.
2. A large monetary aggregate exceeds `Number.MAX_SAFE_INTEGER`: SQL, JSON and rendering must preserve every nanodollar. Tested in Tasks 2, 5 and 6.
3. Many requests share a timestamp with PostgreSQL microsecond precision: pagination must neither skip nor duplicate them. Tested in Tasks 2 and 5.
4. A slow page request completes after the user selects another lead: the new lead must never display the previous lead's requests. Tested in Task 6.
5. Files, batches or test runs are removed after processing: recorded spend must survive, without blocking existing test-case deletion. Tested in Tasks 2 and 4.

## File map and shared contracts

New domain files: `config/ai-pricing.ts`, `lib/ai-costs/types.ts`, `lib/ai-costs/pricing.ts`, `lib/ai-costs/store.ts`, `lib/ai-costs/format.ts`.
New transport: `lib/anthropic/tracked-message.ts`. It owns lifecycle observation, not prompt assembly or parsing.
New admin reader: `lib/admin/ai-costs.ts`; endpoint: `app/api/admin/leads/[id]/ai-costs/route.ts`; UI: `components/admin/AiProcessingCostCard.tsx`.
New SQL: `supabase/migrations/20261020160000_ai_api_request_costs.sql` (check the prefix is still free before writing).
Each new TS module has an adjacent `.test.ts` or `.test.tsx`; SQL execution tests live in `test/ai-costs-migration.test.ts`.

Task 1 defines these shared interfaces in `lib/ai-costs/types.ts`:

```ts
type AiStage = "bank_parse" | "card_parse" | "cis_parse" | "merchant_category";
type AiCostContext = {
  leadId: string; documentId?: string; batchId?: string; testRunId?: string;
};
type AiUsage = {
  inputTokens: number; outputTokens: number; cacheReadTokens: number;
  cacheWrite5mTokens: number; cacheWrite1hTokens: number;
};
type AiPricingProfile = {
  serviceTier: string | null; inferenceGeo: string | null;
  speed: string | null; hasServerToolCharges: boolean;
};
type AiRateSnapshot = {
  version: string; model: string; currency: "USD"; sourceUrl: string; verifiedAt: string;
  inputNanoUsd: string; outputNanoUsd: string; cacheReadNanoUsd: string;
  cacheWrite5mNanoUsd: string; cacheWrite1hNanoUsd: string;
};
type AiPriceQuote =
  | { status: "priced"; costNanoUsd: string; rates: AiRateSnapshot }
  | { status: "unavailable"; reason: "usage_unknown" | "model_unsupported" | "profile_unsupported" };
type AiCostCursor = { startedAt: string; id: string };
type AiCostSummary = {
  totalNanoUsd: string; parsingNanoUsd: string; categorizationNanoUsd: string;
  requestCount: number; pricedRequestCount: number; excludedRequestCount: number;
  lastRequestedAt: string | null;
};
type AiCostRequestView = {
  id: string; startedAt: string; stage: AiStage; model: string;
  state: "pending" | "completed" | "failed"; stopReason: string | null;
  usage: AiUsage | null; costNanoUsd: string | null;
  providerRequestId: string | null; testRunId: string | null;
};
type LeadAiCosts =
  | { status: "available"; summary: AiCostSummary;
      requests: AiCostRequestView[]; nextCursor: AiCostCursor | null }
  | { status: "unavailable" };
```

No `bigint` in the shared views. Validate token counts as nonnegative safe integers before converting to `bigint` for multiplication. Reuse `AiCostContext` everywhere; do not introduce differently named caller variants.

### Task 1: Define usage normalisation, prices and exact arithmetic

**Files:** Create `lib/ai-costs/types.ts`, `config/ai-pricing.ts`, `lib/ai-costs/pricing.ts`, `lib/ai-costs/pricing.test.ts`.

**Interfaces:** Produce `normalizeAiUsage(raw: unknown): AiUsage | null` and `quoteAiUsage(model: string, usage: AiUsage | null, profile: AiPricingProfile): AiPriceQuote` in `pricing.ts`. Define all shared contracts above in `types.ts`. `config/ai-pricing.ts` exports `AI_PRICE_VERSIONS: readonly AiRateSnapshot[]`.

- [ ] **1. Write failing tests** for a standard/global Opus 5 quote, mixed cache durations, missing usage, inconsistent cache totals, negative/unsafe counts, unknown model/profile and price snapshot stability. Use these independent expected values:

  ```ts
  // 1,000 input at $5/M + 100 output at $25/M = $0.0075.
  expect(quote.status === "priced" && quote.costNanoUsd).toBe("7500000");
  // Above plus 2,000 cache reads, 400 five-minute writes, 300 one-hour writes.
  expect(cached.status === "priced" && cached.costNanoUsd).toBe("14000000");
  expect(quoteAiUsage("unknown", usage, standard).status).toBe("unavailable");
  expect(normalizeAiUsage({ input_tokens: 1000 })).toBeNull();
  ```

  These variables are test fixtures constructed directly from the shared types; `standard` is `{serviceTier:"standard", inferenceGeo:"global", speed:"standard", hasServerToolCharges:false}`. Set unused cache counters explicitly to zero. Test aggregate cache creation matching its TTL subtotals, without charging both.

- [ ] **2. Run red:** `npm test -- lib/ai-costs/pricing.test.ts`. Expect missing modules/exports, not unrelated setup failures.
- [ ] **3. Implement the interfaces.** Pin the verified standard/global `claude-opus-5` rate version `claude-opus-5-standard-global-2026-10-20`: nanodollars/token = input `5000`, output `25000`, cache read `500`, five-minute write `6250`, one-hour write `10000`. Source: `https://platform.claude.com/docs/en/about-claude/pricing`, checked 20 October 2026. Recheck when implementing; if changed, revise the version and independently calculated expectations together. Never overwrite a saved rate snapshot.

  Strictly reject unknown token counters and nonzero aggregate cache writes without a complete matching TTL split. Only normalise documented absent-zero fields to zero, with a source-backed test for each; null/missing mandatory usage is unknown. Output usage already includes thinking. Support only the verified model ID and profile; new aliases or modifiers are unpriced until explicitly mapped. Do not change outbound requests to force a particular geography/tier.

- [ ] **4. Run green:** same targeted command, then `npm run typecheck`. Expect all price tests and type checking to pass.
- [ ] **5. Commit after the global test/lint gate:** `feat(ai-costs): add versioned USD usage pricing`.

### Task 2: Add the ledger, immutable finalisation and complete SQL aggregation

**Files:** Create `supabase/migrations/20261020160000_ai_api_request_costs.sql`, `test/ai-costs-migration.test.ts`, `lib/ai-costs/store.ts`, `lib/ai-costs/store.test.ts`. Existing reference: `test/payment-receipts-migration.test.ts` (PGlite).

**Interfaces:** Consume Task 1 contracts. Produce `AiRequestLedger` with `begin(input: BeginAiRequest): Promise<string>`, `observe(input: ObserveAiRequest): Promise<boolean>`, `finish(input: FinishAiRequest): Promise<boolean>` and `getAiRequestLedger(): AiRequestLedger`. Define these inputs alongside the shared contracts:

```ts
type BeginAiRequest = {
  id: string; operationId: string; attemptNumber: number; context: AiCostContext;
  stage: AiStage; requestedModel: string; startedAt: string;
};
type ObserveAiRequest = { id: string; httpStatus: number; providerRequestId: string | null };
type FinishAiRequest = {
  id: string; state: "completed" | "failed"; completedAt: string;
  returnedModel: string | null; messageId: string | null; stopReason: string | null;
  errorCode: "http_error" | "connection_error" | "stream_interrupted" | null;
  usage: AiUsage | null; profile: AiPricingProfile; quote: AiPriceQuote;
};
```

- [ ] **1. Write failing SQL and store tests.** Apply the actual new migration in fresh PGlite with `anon`, `authenticated` and `service_role` roles; give `service_role` `BYPASSRLS` to match Supabase. Execute SQL, not regex-only schema assertions. Assert a duplicate operation/attempt fails, duplicate non-null provider ID fails, a repeated identical finalisation succeeds without mutation, and changed final usage/attribution or a row deletion is rejected. `begin` throws a sanitised non-retryable ledger error; `observe`/`finish` catch persistence failure and return false.

  Also assert client-role table/RPC privileges are denied, service-role operations work, RLS is enabled, negative counters fail, and removing source document/batch/run records leaves cost rows intact. Model the new table's attribution IDs as UUIDs without cascading foreign keys; do not modify the existing purge RPC or block test-case deletion.

- [ ] **2. Run red:** `npm test -- test/ai-costs-migration.test.ts lib/ai-costs/store.test.ts`. Expect missing migration/module errors.
- [ ] **3. Implement the ledger and SQL functions.** Table `ai_api_requests` mirrors the spec; use `bigint` token/cost fields, explicit scalar columns, JSONB allowlisted profile/rate snapshots, fixed currency `USD`, unique `(operation_id,attempt_number)`, partial unique provider request ID, and `(lead_id,started_at desc,id desc)` index. Pending rows have unknown usage and null cost. Check constraints allow priced cost only with known usage. Freeze identity/attribution immediately; pending rows may acquire response metadata once and transition to final once. A trigger rejects deletion and any non-identical mutation to final rows.

  Expose `finalize_ai_api_request(p_id uuid,p_result jsonb) returns boolean`: lock the row, validate and update only the explicit finalisation allowlist, return true for an identical replay and false for a conflicting replay. Never accept arbitrary JSON column updates.

  Expose `read_lead_ai_costs(p_lead_id uuid,p_before_started_at timestamptz default null,p_before_id uuid default null,p_limit integer default 25) returns jsonb`: one statement snapshot returns `{summary,requests,nextCursor}`. Aggregate the whole lead before detail paging. SQL maps snake_case to the shared camelCase views; costs and aggregate sums are cast to text before JSON construction. Include pending/unknown/unpriced requests in `excludedRequestCount`; only priced rows enter totals. Order detail by `(started_at,id) DESC`, fetch `limit+1`, emit the last included row as the cursor only if another row exists. Preserve PostgreSQL timestamp text exactly; do not round through a JS `Date`. Require both cursor fields together and a page limit of 1–100.

  Use `SECURITY INVOKER`, `SET search_path = ''`, schema-qualified references, explicit function revokes from `public, anon, authenticated` and grants to `service_role`. Revoke table access from clients and table DELETE from service_role; permit service SELECT/INSERT/UPDATE subject to the trigger.

- [ ] **4. Extend execution tests and run green.** Seed 2,005 requests with cost `"5000000000000000"` each: expect total `"10025000000000000000"`, not a capped or rounded result. Verify lead B contributes nothing to lead A. Page through requests sharing `2026-10-20T12:00:00.123456Z`, asserting the concatenated unique IDs equal the seeded set. Test old schema absence as a store failure. Run targeted tests plus `npm test -- test/migrations.test.ts`.
- [ ] **5. Commit after the global gate:** `feat(ai-costs): persist immutable API request costs`.

### Task 3: Observe SDK attempts without changing request or retry behaviour

**Files:** Create `lib/anthropic/tracked-message.ts`, `lib/anthropic/tracked-message.test.ts`.

**Interfaces:** Consume Task 1 pricing and Task 2 ledger. Produce:

```ts
createTrackedMessage(input: {
  apiKey: string; context: AiCostContext; stage: AiStage;
  params: Anthropic.MessageStreamParams;
}, dependencies?: { ledger?: AiRequestLedger; fetch?: typeof fetch }): Promise<Anthropic.Message>
```

- [ ] **1. Write failing tests with the real installed SDK and fake fetch.** In the test file define a small SSE response factory producing `message_start`, text events, final `message_delta` usage and `message_stop`; use SDK event types. It must include a safe model/message ID and explicit usage/profile fields. An in-memory ledger fixture implements the Task 2 interface and records lifecycle calls. No API key or network service is needed.

  Pin these assertions: begin finishes before fake fetch is invoked; one completed stream has one row with `7500000` nanodollars; refusal and `max_tokens` also retain their final usage; a 500 followed by successful SSE produces attempts `[0,1]` and only the successful attempt is priced; a connection exception and interrupted SSE become failed/unknown; a begin rejection causes zero fetches; a finish rejection neither loses the returned message nor triggers another fetch. Use `Retry-After: 0` for retry fixtures and assert default maximum attempts is three without overriding production SDK options.

  Start two calls for different leads, delay and finish them in reverse order, and assert every begin/finish pair retains its original lead/operation/request ID. Test provider request ID absence and malformed usage without substituting a fabricated ID or zero cost.

- [ ] **2. Run red:** `npm test -- lib/anthropic/tracked-message.test.ts`. Expect missing tracked-client export.
- [ ] **3. Implement tracked streaming.** Create a fresh operation UUID and closure per invocation. Use public `Middleware` from `@anthropic-ai/sdk`; middleware runs once per physical attempt. Take the attempt index from `x-stainless-retry-count`, generate a row UUID, await `ledger.begin`, then call `next(request)` exactly once. Observe HTTP status/request ID without reading request bodies or cloning/consuming response streams. Return the original response; finalise non-2xx/connection failures as unknown without replacing the SDK error.

  Start `messages.stream(params)` and await `finalMessage()`. Associate the final message with that invocation's successful HTTP attempt; finalise usage before returning the message. Obtain model and usage from the message, request ID from response metadata, speed from the documented request default, and tier/geography/server-tool information from returned usage. Unknown or unsupported modifiers are unpriced. On stream error, finalise that attempt as failed/unknown; do not price a partial stream. Await persistence on the active request path, not an unawaited Worker promise. A post-send ledger error is logged with fixed safe codes and IDs only, then swallowed. Never log a raw SDK exception, header set or request body.

- [ ] **4. Run green:** targeted SDK tests and `npm run typecheck`. Confirm the sent request remains streaming with identical model, effort, schema, content and token ceiling; no SDK retry or timeout setting changes.
- [ ] **5. Commit after the global gate:** `feat(ai-costs): track streamed Claude API attempts`.

### Task 4: Attribute all app AI calls and preserve processing contracts

**Files:** Modify `lib/anthropic/parse-statement.ts`, `lib/anthropic/categorize-groups.ts`, `lib/bank-statements/pipeline.ts`, `lib/cis-documents/pipeline-runner.ts`, `lib/ai-testing/run-worker.ts`, `app/api/admin/cis-documents/[documentId]/parse/route.ts`; update each adjacent existing test file. Reference `lib/cis-documents/parse-target.ts` for canonical IDs.

**Interfaces:** Add optional `costContext?: AiCostContext` to both transport `SendInput` interfaces. Preserve injected `client?: MessageCreator`, the current return union and existing prompt/snapshot callbacks. With no injected client, a missing/invalid cost context returns a safe transport error before the SDK runs. Only explicit in-process test injection bypasses billing; there is no HTTP/config bypass.

- [ ] **1. Write failing tests for exact context forwarding at every caller.** Bank/card parsing passes `{leadId:batch.leadId,batchId,documentId:file.id,testRunId:testRun?.id}`; categorisation passes lead/batch/test run without a document; automatic/manual CIS passes `target.leadId`, canonical `file.id` and `file.batchId`; AI Testing CIS passes `run.testLeadId`, `file.documentId`, `file.batchId` and `run.id`. Never pass the upload-link ID (`target.documentId`) as a canonical document ID. Reject missing lead attribution rather than substituting request-body data.

  Assert audit/snapshot refusals and result reuse never invoke the tracked client; one many-merchant response invokes it once; failed validation/reconciliation/result persistence occurs after cost recording. Add an adoption/removal fixture proving the stored lead attribution remains unchanged.

- [ ] **2. Run red:** `npm test -- lib/anthropic/parse-statement.test.ts lib/anthropic/categorize-groups.test.ts lib/bank-statements/pipeline.test.ts lib/cis-documents/pipeline-runner.test.ts lib/ai-testing/run-worker.test.ts 'app/api/admin/cis-documents/[documentId]/parse/route.test.ts'`. Expect failures on the newly asserted context and tracking calls.
- [ ] **3. Wire the tracked client.** Replace only the two production `defaultClient` bodies with Task 3 calls, supplying the correct stage and context after existing request preparation. Keep successful `usage` fields on parse/proposal evidence for compatibility; admin cost totals read only the ledger. No copying ledger rows per merchant. Update local caller fixtures for the new context. Preserve all existing error response/status contracts, audit gates, pipeline leases and caps. Missing ledger schema must withhold a send without making non-AI customer pages fail.
- [ ] **4. Run green:** same caller/transport tests plus `npm test -- lib/bank-statements/proposal-reuse.test.ts test/ai-test-deletion-migrations.test.ts` and `npm run typecheck`. Inspect `rg -n 'new Anthropic|messages\.(stream|create)|sendCisStatementForParse|sendGroupsForCategorize' lib app --glob '!*.test.*'` to verify no app transport bypass remains. Offline corpus scripts remain outside coverage.
- [ ] **5. Commit after the global gate:** `feat(ai-costs): attribute processing calls to leads`.

### Task 5: Add the admin reader and authenticated pagination endpoint

**Files:** Create `lib/admin/ai-costs.ts`, `lib/admin/ai-costs.test.ts`, `app/api/admin/leads/[id]/ai-costs/route.ts`, `app/api/admin/leads/[id]/ai-costs/route.test.ts`.

**Interfaces:** Produce `loadLeadAiCosts(leadId: string, cursor?: AiCostCursor): Promise<LeadAiCosts>` using the service-role RPC from Task 2. Reader is server-only and takes a trusted caller's lead ID. Endpoint `GET /api/admin/leads/:id/ai-costs?before=<timestamp>&beforeId=<uuid>` returns `LeadAiCosts` JSON. Page size is fixed at 25; no user-selected sort or limit in this release.

- [ ] **1. Write failing tests.** Assert `requireAdminApi` runs before lead/ledger reads: flag off → 404, unauthenticated/non-admin → 403, absent lead → 404, invalid ID or cursor pair → 400, database read failure → 503, valid page → 200. Use `Cache-Control: private, no-store`. Summary remains identical across page cursors in an unchanged fixture; validate the `"10025000000000000000"` total stays a string and the `.123456Z` cursor remains byte-for-byte intact. Reject missing/invalid RPC keys instead of manufacturing an empty view.
- [ ] **2. Run red:** `npm test -- lib/admin/ai-costs.test.ts 'app/api/admin/leads/[id]/ai-costs/route.test.ts'`.
- [ ] **3. Implement the reader and route.** Use `requireAdminApi`, `fetchById("leads",id,"id")` and server-side UUID/timestamp validation before the RPC. The server reader independently checks the admin feature flag and awaits `requireAdmin()` before any service-role read; keep these checks outside its database-error catch so redirects/refusals cannot become empty data. Catch database/shape failures as `{status:"unavailable"}`; return 503 for this result at the endpoint. Initial page rendering uses the same reader and handles that union locally. Serialize only the shared request projection, never full table rows. Parameterise cursor/lead values in the RPC. Do not call Anthropic from admin reads or grant authenticated Supabase clients table access.
- [ ] **4. Run green:** targeted tests and `npm run typecheck`. Re-run the SQL pagination test from Task 2 to confirm reader expectations match the real RPC's JSON.
- [ ] **5. Commit after the global gate:** `feat(admin): expose paginated lead AI cost details`.

### Task 6: Show the cost card with reliable states and navigation

**Files:** Create `lib/ai-costs/format.ts`, `lib/ai-costs/format.test.ts`, `components/admin/AiProcessingCostCard.tsx`, `components/admin/AiProcessingCostCard.test.tsx`. Modify `app/admin/leads/[id]/page.tsx` and its existing `.test.tsx`.

**Interfaces:** Produce `formatAiCost(nanoUsd: string, detail?: boolean): string` and `AiProcessingCostCard({leadId,initialData}:{leadId:string;initialData:LeadAiCosts})`. Consume Task 5 reader/endpoint and shared views. No client module imports the server reader/store or credentials.

- [ ] **1. Write failing formatting and UI tests** with real interactions (Testing Library, as existing admin tests do):

  ```ts
  expect(formatAiCost("0")).toBe("US$0.00");
  expect(formatAiCost("7500000")).toBe("< US$0.01");
  expect(formatAiCost("14000000")).toBe("US$0.01");
  expect(formatAiCost("10025000000000000000")).toBe("US$10,025,000,000.00");
  expect(formatAiCost("7500000", true)).toBe("US$0.0075");
  ```

  Render priced, known-zero, mixed partial, all-unknown, empty, unavailable and test-run fixtures. Assert unknown rows show “Unknown”; an all-unknown set never shows a total zero. Expanding details reveals exact row amounts and request IDs. “Load more” fetches the cursor, appends unique request IDs and never recalculates totals from visible rows. On error retain loaded rows and offer Retry. Disable the button while loading; use AbortController and a lead/data-generation guard so a delayed response cannot populate a different lead. Test rerendering with lead B before lead A's request resolves.

  In the page test, start on `?tab=documents`, switch to Overview locally, and assert the cost data is present. Verify cost-read failure affects only the card.

- [ ] **2. Run red:** `npm test -- lib/ai-costs/format.test.ts components/admin/AiProcessingCostCard.test.tsx 'app/admin/leads/[id]/page.test.tsx'`.
- [ ] **3. Implement format and UI.** Use `BigInt` plus string/integer arithmetic, including monetary rounding, grouping and fractional digits; no conversion of money to `Number`. For detail amounts, round to six decimal places and show `< US$0.000001` for smaller positive amounts. Display the latest request time in the existing en-GB date format.

  Mount below `LeadJourneyCard` in Overview. Load `loadLeadAiCosts(id)` for every initial tab after resolving the lead, independently from document inventory errors. Use existing Card/Badge/Button/Collapsible/Table primitives, `AdminTable`, `AdminTableRow`, `AdminTableHeader`, `AdminTableHead` with stable column IDs, and static headers in fixed newest-first order. Contain overflow within the card; keep controls keyboard/touch accessible. Use no new custom table sorting implementation.

  Exact copy: “Recorded AI cost (USD)”, “Estimated”, “Partial”, “No AI costs recorded”, “AI cost information unavailable”, “Unknown”, “Open Anthropic cost dashboard”. Always show “Processing before cost tracking began is excluded. Estimates use published API prices and may differ from Anthropic's bill.” For excluded requests, state their count. Link to `https://platform.claude.com/cost` with `target="_blank" rel="noopener noreferrer"`; supporting text: “Shows workspace spending. This lead's recorded breakdown is shown here.” Never include a lead ID, token or fabricated filter in that URL.

- [ ] **4. Run green:** the targeted UI/page tests, `npm run typecheck`, `npm run check:no-em-dash`, `npm run check:american-identifiers`. Assert the link's exact URL, target and rel attributes in the UI test.
- [ ] **5. Commit after the global gate:** `feat(admin): display per-lead AI processing costs`.

### Task 7: Validate the assembled feature and document rollout

**Files:** Create `test/ai-costs-flow.test.ts` and `docs/ai-processing-costs.md`; update `.claude/rules/admin-dashboard.md` and the brief Anthropic transport section of `.claude/rules/document-intake.md`. Store private screenshots under `.superpowers/browser-testing/ai-costs/`, not in Git.

**Interfaces:** No new product API. Consume Tasks 1–6 and document their final behaviour, limits and operations.

- [ ] **1. Add a cross-boundary failing test** using PGlite and fake SDK SSE: one parsing request plus one categorisation request that produces several proposals → two ledger rows, correct combined SQL total; invalid/refused response retains usage; reuse adds no row; lost finalisation leaves a visible unknown; missing schema prevents fake fetch. If the assembled implementation already passes, introduce each plausible wrong implementation locally (per-merchant recording, default-zero unknown, dropped pre-validation capture) one at a time and confirm the relevant assertion fails, then restore it.
- [ ] **2. Run the assembled checks:** `npm test -- test/ai-costs-flow.test.ts test/ai-costs-migration.test.ts`; expect green. Apply the complete migration without a surrounding caller transaction in a fresh PGlite instance, then check grants and all transition tests. No shared quibo-test or production schema mutation is necessary for this check.
- [ ] **3. Write the runbook and scoped rule notes.** Document USD published-price estimates, no historical backfill, request/test coverage, pending/unknown interpretation, ledger-unavailable processing pauses, the external workspace report, migration-before-Worker order and Worker rollback preserving rows but introducing coverage gaps. Do not promise an alert, automatic repair, lifetime zero or per-lead view in Anthropic.
- [ ] **4. Run final gates in sequence:** `npm test -- --maxWorkers=2`, `npm run lint`, `npm run typecheck`, `npm run check:no-em-dash`, `npm run check:american-identifiers`, `npm run build`. Record actual counts and warnings. Run `npm run preview` and inspect the lead card plus a stubbed tracked-SDK request in Cloudflare-compatible validation; never send a paid API request to smoke-test accounting. If the preview cannot exercise a fake upstream safely, report that part as unverified rather than calling the real provider.
- [ ] **5. Perform Edge QA** following `docs/browser-testing.md`: use synthetic leads/ledger fixtures in an isolated local backend with the migration applied, the dedicated Edge profile, and a real admin session. Verify priced and partial cases, expand/collapse, load more/retry, local tab switching and the external link. Capture focused desktop (1440px) and mobile (390px) views, inspect the images and browser console/network, and include original screenshot links in the implementation handoff. If the local backend/profile is unavailable, state the exact blocker and remaining visual checks; do not apply a branch migration to the shared test project just for screenshots.
- [ ] **6. Commit documentation/tests after the global gate:** `test(ai-costs): verify cost attribution and document rollout`. Run the required branch review using the chosen execution workflow; fix material findings and rerun affected checks. Use `.claude/commands/commit-push-pr.md` for a reviewable PR into develop titled `feat(admin): show per-lead AI processing costs`. Do not merge or deploy production as part of plan execution without the established release flow.

## Dependency order and handoff

Execute Tasks 1 → 2 → 3 → 4 → 5 → 6 → 7. Tasks 3 and 4 deliberately separate the independently testable SDK lifecycle from the application wiring; do not deploy the unwired intermediate commits. Any executor must read the spec and this plan together, refresh branch state before edits, and account for later admin-page changes without overwriting them.

Plan self-review: spec requirements map to Tasks 1 (prices), 2 (ledger/SQL/retention), 3–4 (capture/coverage/failures), 5–6 (admin data/UI), 7 (rollout/evidence). Shared types, currency units and function names are consistent; each Review Focus item has an owning task and an executable assertion.

**Execution recommendation:** Native, in this session. The tasks share a small set of ledger and transport contracts, so one implementer avoids repeated context transfer; the critical SQL/SDK behaviours have explicit tests. Subagent-driven execution remains available if Gabriel prefers independent review at each task boundary. Await plan review and execution-method selection before product implementation.
