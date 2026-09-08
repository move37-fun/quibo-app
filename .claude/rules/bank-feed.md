---
paths:
  - "lib/bank-feed/**"
  - "config/bank-feed.ts"
  - "app/api/bank-feed/**"
  - "app/connect/**"
  - "scripts/plaid-sandbox-probe.mts"
  - "scripts/truelayer-sandbox-probe.mts"
  - "docs/bank-feed-*.md"
---

# Bank feed (UK Open Banking / Plaid primary, TrueLayer fallback) — built, default OFF

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.
> **Scoped:** the `paths` frontmatter means this file loads only when Claude works with the
> matching files, instead of in every session.

A **single attended pull** of up to 24 months of transactions at connect time, then nothing — no background refresh, no 90-day consent renewal, no token-refresh scheduling. If you find yourself adding any of those, re-read the header block in [config/bank-feed.ts](config/bank-feed.ts). The flow is **built end-to-end** (ops mints a link → `/connect/[token]` → consent → attended pull → persisted → teardown) but **dark in every environment**, and nothing in the customer journey links to it. The manual bank-statement upload remains the shipping intake path.

- **Plaid is primary; TrueLayer is a kept fallback.** TrueLayer **declined** Quibo's application in July 2026 and **gave no reason**, so Plaid (Plaid Financial Ltd, FCA AISP+PISP, **FRN 804718**) took over ([docs/bank-feed-aggregator.md](docs/bank-feed-aggregator.md)). TrueLayer's implementation still works and is deliberately NOT deleted: it is FCA-authorised and cheaper, and `BANK_FEED_PROVIDER` in [config/bank-feed.ts](config/bank-feed.ts) is a one-line switch back. Plaid's flow is **sandbox-proven** — `npm run probe:plaid` went green on 2026-07-29 (6 accounts, 114 transactions, 10s), confirming that `?state=` survives the completion redirect (so the state-in-path fallback is NOT needed) and that the sign inversion is right on real payloads. ⚠ It did **not** prove history depth: the sandbox returned ~1 month against a 730-day request, because its synthetic data is thin. Whether a real bank returns 24 months is still unknown and is a written question to Plaid, not something a green probe answers.
- **Two gates, deliberately separate.** `BANK_FEED_ENABLED` is the **product** gate — defaults **false**, stays false until the provider confirms the data-recipient model **in writing** ([docs/bank-feed-application-pack.md](docs/bank-feed-application-pack.md), Steps 3 and 6), and drives `isBankFeedEnabled()` → `getBankFeedProvider()`. `areBankFeedRoutesEnabled({hasCredentials, sandbox, provingOverride})` is the narrower **routes** gate → `getBankFeedProviderForRoutes()`, used by every `/api/bank-feed/*` handler: open when the product gate is on **or** when this is a sandbox environment with `BANK_FEED_SANDBOX_ROUTES_ENABLED="true"`. Without the second gate the flow is **unprovable** — all three routes 404 everywhere, including the sandbox they were built against. The `sandbox &&` term is the safety property: the override is **inert against real bank data**. Sandbox-ness is resolved **per provider** in [provider.ts](lib/bank-feed/provider.ts), because each has its own env var; reading `TRUELAYER_ENVIRONMENT` while running on Plaid would decide the gate from a variable nobody set.
- **Three-file split per provider, deliberate.** `*-protocol.ts` = pure URLs/bodies/mapping; `*-transport.ts` = the `fetch` calls, credentials passed as args; `plaid.ts` / `truelayer.ts` = `server-only`, read env, bind creds. The first two are importable outside Next, which is what lets the sandbox probes exercise the **real** code path rather than a copy. Provider-neutral helpers (callback path, redirect URI, lookback window) live in [protocol.ts](lib/bank-feed/protocol.ts) — they were moved out of `truelayer-protocol.ts` so Plaid does not appear to depend on TrueLayer.
- **The seam is `beginAuth` / `completeAuth` / `teardown`, not `buildAuthUrl` / `exchangeCode`.** It was reshaped when Plaid landed, because the original had been extracted from TrueLayer alone and encoded its assumptions. TrueLayer is a plain OAuth redirect (`?code=`); Plaid is Hosted Link — `POST /link/token/create` server-side, hosted page, **no code on return**, then `/link/token/get` → `/item/public_token/exchange`. So `beginAuth` is async and may return a `sessionRef`.
- **⚠ Plaid's amount sign is INVERTED.** Plaid reports money out as **positive**; `BankTransaction.amount` and `bank_feed_transactions.amount` are **negative** for money out. [plaid-protocol.ts](lib/bank-feed/plaid-protocol.ts) negates on the way in. A field-for-field copy would turn every expense on a tax return into income. It also **drops `pending` transactions**, because Plaid re-issues a settled one under a different `transaction_id` and the unique index would not catch the duplicate.
- **⚠ `days_requested` is fixed at Item creation** and cannot be raised without deleting the Item. Max 730 days = exactly the 24-month lookback, with nothing spare.
- **`PRODUCT_NOT_READY` is handled by a bounded wait, not the webhook.** Plaid's documented readiness signal is `HISTORICAL_UPDATE`, which Quibo cannot use: acting on it means storing the access token, which the schema forbids outright. [plaid-transport.ts](lib/bank-feed/plaid-transport.ts) retries a fixed number of times and then raises `TransactionsNotReadyError` → the callback records `transactions_not_ready` (distinct from `provider_pull_failed`, because the fix is "re-mint a link", not "debug"). **If that wait stops being enough, re-open the inline-vs-async decision — do not quietly lengthen the timeout.**
- **Teardown is not optional under Plaid.** A Plaid Item keeps a live consent and stays billable until `/item/remove`; TrueLayer's `teardown` is a documented no-op. The callback calls it in a `finally` on **both** paths, and a teardown failure never flips a successful pull to failed.
- **Three tokens, do not conflate** — `link_token` (the capability sent to the customer, DAYS, `CONNECT_LINK_TTL_HOURS`), `state` (CSRF nonce for ONE round-trip, MINUTES, `OAUTH_STATE_TTL_MINUTES`, minted at `/start`), and `provider_session_ref` (Plaid's own `link_token`, persisted at `/start`, returned by the claim RPC). The last is a session handle, **not** a bank credential, and is still never logged. Confusingly, Plaid's name for its session handle collides with our name for the connect link — the column is `provider_session_ref` for that reason.
- **Proving it** — `npm run probe:plaid` / `npm run probe:truelayer` run the whole flow against the respective sandbox and print the history depth each account actually returned. Both bypass `getBankFeedProvider()` **on purpose** so a green run can never be mistaken for — or cause — a go-live, and both refuse to run against the real environment. Runbooks: [bank-feed-plaid-sandbox-proof.md](docs/bank-feed-plaid-sandbox-proof.md), [bank-feed-sandbox-proof.md](docs/bank-feed-sandbox-proof.md). The Plaid probe exists to settle two open questions: whether `?state=` survives the completion redirect, and how long `PRODUCT_NOT_READY` lasts.
- **Redirect URI is one constant** — `BANK_FEED_CALLBACK_PATH` (`/api/bank-feed/callback`) in [protocol.ts](lib/bank-feed/protocol.ts), so the URI registered with the provider, the consent link and the exchange match by construction (both providers reject a mismatch of even a trailing slash). Same reasoning as [lib/whatsapp/webhook-url.ts](lib/whatsapp/webhook-url.ts).
- **Routes** — `POST /api/bank-feed/link` (ops-only, Bearer `CIS_OPS_TOKEN`) mints a connect link for a lead and **stamps the provider id explicitly** (the `provider` column's `'truelayer'` default was dropped — it was a lie once a second provider existed); `GET /api/bank-feed/start?token=` validates the link, mints the short-lived state, asks the provider for a session, **persists any `sessionRef` BEFORE redirecting** (a fast callback would otherwise find no handle), and 302s; `GET /api/bank-feed/callback` claims the state **atomically in SQL** (`claim_bank_feed_state` — a replayed callback loses the race, which is why it is not re-implemented in TS; it returns the session handle in the same statement so no second SELECT reintroduces the race), does the pull inline while the customer is present, persists via [store.ts](lib/bank-feed/store.ts), tears down, and redirects to `/connect/result`. The access token is never persisted or logged.
- **The customer-facing provider name comes from config** — `BANK_FEED_PROVIDER_NAME`, used by [app/connect/[token]/page.tsx](app/connect/%5Btoken%5D/page.tsx). Telling someone they are being handed to one FCA-regulated firm and sending them to another is a compliance problem, not a cosmetic one.
- Env in [lib/env.ts](lib/env.ts): `PLAID_SECRET` / `TRUELAYER_CLIENT_SECRET` (secrets) + `PLAID_CLIENT_ID` / `PLAID_ENVIRONMENT` / `TRUELAYER_CLIENT_ID` / `TRUELAYER_ENVIRONMENT` / `BANK_FEED_SANDBOX_ROUTES_ENABLED` (non-secret). Environment absent ⇒ **sandbox**, the safe direction. `isSandbox()` accepts **both** `"live"` (TrueLayer's word) and `"production"` (Plaid's) as the real environment — matching only one would make `PLAID_ENVIRONMENT="production"` silently resolve to sandbox. `BASE_URL` must be set for `/start`.


## Bank feed summary (from CLAUDE.md)

> Moved out of [CLAUDE.md](../../CLAUDE.md) on 7 Sep 2026 to get it under the ~40,000-char size at
> which a single loaded memory file warns. CLAUDE.md keeps the current state and the warnings; the
> detail lives here and loads with the code it describes.

A **single attended pull** of up to 24 months of transactions at connect time, then nothing — no background
refresh, no consent renewal, no token-refresh scheduling. Built end-to-end but **dark in every environment**:
`BANK_FEED_ENABLED` in [config/bank-feed.ts](config/bank-feed.ts) defaults **false** and stays false until
the provider confirms the data-recipient model **in writing**; nothing in the customer journey links to it.
The narrower routes gate is sandbox-only, so the override is **inert against real bank data**. The manual
bank-statement upload remains the shipping intake path.

**Two providers behind one seam.** **Plaid** is primary (FRN 804718) after **TrueLayer declined Quibo's
application in July 2026, giving no reason**; TrueLayer's implementation is kept working as the fallback, so
`BANK_FEED_PROVIDER` is a one-line switch. Plaid's flow is **sandbox-proven** (`npm run probe:plaid`, green
2026-07-29) — but that proves the plumbing, NOT that any real bank returns the 24 months the estimate needs;
the sandbox returned ~1 month and cannot answer that question.

> Full detail (flows, endpoints, stores, invariants) → [.claude/rules/bank-feed.md](.claude/rules/bank-feed.md) — loaded automatically when you work in these files.
