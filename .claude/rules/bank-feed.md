---
paths:
  - "lib/bank-feed/**"
  - "config/bank-feed.ts"
  - "app/api/bank-feed/**"
  - "app/connect/**"
  - "scripts/truelayer-sandbox-probe.mts"
  - "docs/bank-feed-*.md"
---

# Bank feed (UK Open Banking / TrueLayer) — built, default OFF

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.
> **Scoped:** the `paths` frontmatter means this file loads only when Claude works with the
> matching files, instead of in every session.

A **single attended pull** of up to 24 months of transactions at connect time, then nothing — no background refresh, no 90-day consent renewal, no token-refresh scheduling. If you find yourself adding any of those, re-read the header block in [config/bank-feed.ts](config/bank-feed.ts). The flow is **built end-to-end** (ops mints a link → `/connect/[token]` → consent → attended pull → persisted) but **dark in every environment**, and nothing in the customer journey links to it. The manual bank-statement upload remains the shipping intake path.

- **Two gates, deliberately separate.** `BANK_FEED_ENABLED` in [config/bank-feed.ts](config/bank-feed.ts) is the **product** gate — defaults **false** (one-line flip, mirrors `BILLING_ENABLED`), stays false until TrueLayer confirms the data-recipient model **in writing** ([docs/bank-feed-application-pack.md](docs/bank-feed-application-pack.md), Steps 3 and 6), and drives `isBankFeedEnabled()` → `getBankFeedProvider()`. `areBankFeedRoutesEnabled({hasCredentials, sandbox, provingOverride})` is the narrower **routes** gate → `getBankFeedProviderForRoutes()`, which every `/api/bank-feed/*` handler uses: open when the product gate is on **or** when this is a sandbox environment with `BANK_FEED_SANDBOX_ROUTES_ENABLED="true"`. Without the second gate the flow is **unprovable** — all three routes 404 everywhere, including the sandbox they were built against. The `sandbox &&` term is the safety property: the override is **inert against live TrueLayer**, so proving the plumbing can never become a back door to real customer bank data.
- **Three-file split, deliberate.** [truelayer-protocol.ts](lib/bank-feed/truelayer-protocol.ts) = pure URLs/scopes/lookback/mapping; [truelayer-transport.ts](lib/bank-feed/truelayer-transport.ts) = the `fetch` calls, credentials passed as args; [truelayer.ts](lib/bank-feed/truelayer.ts) = `server-only`, reads env, binds creds to the transport. The first two are importable outside Next, which is what lets the sandbox probe exercise the **real** code path rather than a copy. `offline_access` is deliberately **not** requested.
- **Proving it** — `npm run probe:truelayer` ([scripts/truelayer-sandbox-probe.mts](scripts/truelayer-sandbox-probe.mts)) runs the whole flow against the TrueLayer **sandbox** (consent link → local callback with `state` check → token exchange → accounts → transactions) and prints the history depth each account actually returned. It bypasses `getBankFeedProvider()` **on purpose** so a green run can never be mistaken for — or cause — a go-live, and it refuses to run when `TRUELAYER_ENVIRONMENT=live`. Runbook: [docs/bank-feed-sandbox-proof.md](docs/bank-feed-sandbox-proof.md).
- **Redirect URI is one constant** — `BANK_FEED_CALLBACK_PATH` (`/api/bank-feed/callback`), so the URI registered in TrueLayer Console, the consent link and the token exchange match by construction (TrueLayer rejects a mismatch of even a trailing slash). Same reasoning as [lib/whatsapp/webhook-url.ts](lib/whatsapp/webhook-url.ts).
- **Routes** — `POST /api/bank-feed/link` (ops-only, Bearer `CIS_OPS_TOKEN`) mints a connect link for a lead; `GET /api/bank-feed/start?token=` validates it, mints a **short-lived** OAuth state (`OAUTH_STATE_TTL_MINUTES`, deliberately NOT the days-long `CONNECT_LINK_TTL_HOURS` link token) and 302s to consent; `GET /api/bank-feed/callback` claims the state **atomically in SQL** (`claim_bank_feed_state` — a replayed callback loses the race, which is why it is not re-implemented in TS), does the pull inline while the customer is present, persists via [lib/bank-feed/store.ts](lib/bank-feed/store.ts), and redirects to `/connect/result`. The access token is never persisted or logged.
- Env in [lib/env.ts](lib/env.ts): `TRUELAYER_CLIENT_SECRET` (secret) + `TRUELAYER_CLIENT_ID` / `TRUELAYER_ENVIRONMENT` / `BANK_FEED_SANDBOX_ROUTES_ENABLED` (non-secret; `TRUELAYER_ENVIRONMENT` absent ⇒ **sandbox**, the safe direction). `BASE_URL` must be set for `/start` — the redirect URI has to be absolute and pre-registered in Console.
