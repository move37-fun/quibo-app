# Bank feed — proving the connect flow in the TrueLayer sandbox

How to get sandbox credentials and prove the Open Banking connect flow end-to-end, using
`npm run probe:truelayer`.

This is Step 1 of [bank-feed-application-pack.md](bank-feed-application-pack.md) turned into a
runbook. The commercial thread (Step 0) is the long pole and runs in parallel — none of it blocks
what is below.

## What a pass does and does not mean

**Proves:** the credentials work; the consent link is built with scopes TrueLayer accepts; the
callback and its CSRF `state` check behave; the token exchange succeeds; `/data/v1/accounts` and
`/data/v1/accounts/{id}/transactions` return data our mappers understand; and how much history the
bank actually returns.

**Does not prove, and must not be read as:**

- **Production readiness.** Sandbox credentials are separate from live ones and the mock bank is not
  a real bank. Per-bank history depth in production is still an open written question (application
  pack, Step 6).
- **That the feature is on.** `BANK_FEED_ENABLED` in [config/bank-feed.ts](../config/bank-feed.ts)
  stays `false` until TrueLayer confirms the data-recipient model in writing (Step 3). The probe
  deliberately bypasses `getBankFeedProvider()` so that a green run cannot be mistaken for a
  go-live, and so running it can never switch anything on.
- **That the app can connect a bank.** There is still no connect route, no callback route and no UI
  — the probe is the only thing that exercises the flow. Wiring it into the product is a later
  slice.

## Step 1 — Create the sandbox app (human, ~5 minutes)

Sign up at [console.truelayer.com](https://console.truelayer.com). Free, no card, no contract.

Two gotchas from TrueLayer's own docs, both irreversible-ish:

- **The login method is permanent** — SSO vs email+password. Pick deliberately.
- **Use a shared team account, not a personal one.** Whoever creates it owns the production
  application later.

Confirmation email comes from `@truelayer.com` — check spam.

## Step 2 — Configure the app in Console

| Setting | Value | Why |
| --- | --- | --- |
| Redirect URI | `http://localhost:3000/api/bank-feed/callback` | Must match **exactly**, including protocol and path. It is `BANK_FEED_CALLBACK_PATH` in [lib/bank-feed/truelayer-protocol.ts](../lib/bank-feed/truelayer-protocol.ts), so the eventual app route reuses this same registration. |
| Scopes | `info`, `accounts`, `transactions` | The data calls 403 without `accounts`/`transactions` regardless of what the consent link asks for. |

Do **not** enable `offline_access`. Quibo does one attended pull and then stops
([config/bank-feed.ts](../config/bank-feed.ts)); a refresh token is durable access we never use.

Add other origins (e.g. the staging URL) as additional redirect URIs when the flow is wired into
the app — the probe only needs localhost.

## Step 3 — Drop the credentials in

Copy the sandbox `client_id` / `client_secret` from Console into `.dev.vars` (gitignored — see
[.dev.vars.example](../.dev.vars.example)):

```sh
TRUELAYER_CLIENT_ID="sandbox-yourapp-abc123"
TRUELAYER_CLIENT_SECRET="..."
TRUELAYER_ENVIRONMENT="sandbox"
```

`TRUELAYER_ENVIRONMENT` defaults to sandbox when absent, and the probe **refuses to run** when it is
`live` — it prints account detail, which is fine for a mock bank and never acceptable for a real
customer's account.

## Step 4 — Run the probe

Stop `npm run dev` first (the probe needs port 3000 to serve the callback; `PORT=…` overrides it,
but then the redirect URI changes and Console must know about that one too).

```sh
npm run probe:truelayer
```

It prints a consent link. Open it, pick **Mock Bank**, and sign in with username `john`, password
`doe` (full list: [docs.truelayer.com/docs/mock-users](https://docs.truelayer.com/docs/mock-users)).
The browser returns to the local callback and the terminal finishes the run.

A pass ends with:

```
✓ BANK FEED SANDBOX: PROVEN (137 transactions)
```

and exit code 0. Anything else exits non-zero with a single-line reason.

**Record the transaction date range it prints per account** in the application pack, Step 6 — the
earliest timestamp actually returned is the real answer to "how much history do we get", which is
otherwise a claim rather than a measurement.

## Step 5 — Prove the in-app flow

The probe proves the protocol. The routes prove it on the runtime the product actually uses.

Every `/api/bank-feed/*` route gates on `getBankFeedProviderForRoutes()`, which is **default-closed**:

```
routes serve IF credentials exist AND (
     BANK_FEED_ENABLED            // the code flip — still false
  OR (sandbox AND BANK_FEED_SANDBOX_ROUTES_ENABLED="true")
)
```

The `sandbox AND` term is why the override is safe to leave set in a test environment: against live
TrueLayer it is ignored, so reaching real bank data still requires the deliberate code change. With
neither condition met all three routes 404 — which is also why the flow could not be exercised at all
before this override existed.

Set `BANK_FEED_SANDBOX_ROUTES_ENABLED="true"` in `.dev.vars`, make sure `BASE_URL` matches the
redirect URI registered in Console, and run `npm run dev`. Then:

```sh
# 1. Ops mints a connect link for a lead (Bearer is CIS_OPS_TOKEN)
curl -X POST http://localhost:3000/api/bank-feed/link \
  -H "Authorization: Bearer $CIS_OPS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"lead_id":"<uuid>"}'
# -> 201 {"ok":true,"link":"http://localhost:3000/connect/<token>"}

# 2. Open that link and press the button, or go straight to:
#    /api/bank-feed/start?token=<token>   -> 302 to auth.truelayer-sandbox.com
# 3. Sign in to the Mock Bank; TrueLayer returns to /api/bank-feed/callback,
#    which claims the state, pulls, persists, and lands on /connect/result.
```

Check the outcome in `public.bank_feed_connections`: `status` becomes `connected` with
`account_count` / `transaction_count` populated, or `failed` with a short `error_code`. `consumed_at`
on the state proves the nonce was burned — replaying the same callback URL must fail.

## Error decoder

| Symptom | Meaning |
| --- | --- |
| `token exchange failed (400: invalid_client)` | Client authentication refused — usually a wrong or truncated `client_secret`, or a live credential against the sandbox host. **Careful:** TrueLayer's sandbox returns this identical body for a bogus/expired `code` and for an unknown `client_id` too (verified), so it does not on its own tell you which is at fault. Re-copy the secret from Console before digging further. |
| `token exchange failed (400: invalid_grant)` | Code already used or expired (they are single-use and short-lived), or `redirect_uri` differs by even a trailing slash from the one in the consent link. |
| `request failed (403: ...)` on accounts | The `accounts`/`transactions` scopes are not enabled on the app in Console. |
| `state mismatch on callback (possible CSRF)` | The callback's `state` did not match. Expected if you replayed an old link; investigate otherwise. |
| `port 3000 is already in use` | `npm run dev` is running. |
| `no callback within 5 minutes` | Consent was not completed in time. Just rerun. |
| `accounts listed but zero transactions` | Consent granted but the transactions scope is missing, or the mock user has no data in the window. |

## Beyond local: staging

The probe is a **local** tool and needs no deployed environment. When the flow is wired into the app
and needs proving on staging, set the secrets with `wrangler secret put` — and read the CLAUDE.md
gotcha first: **without a TTY it silently uploads an empty string** and still prints
`✨ Success!`. Run it in a real terminal, or pipe the value:

```sh
wrangler secret put TRUELAYER_CLIENT_SECRET --env preview < secret.txt
```

`TRUELAYER_CLIENT_ID` and `TRUELAYER_ENVIRONMENT` are non-secret and belong in `wrangler.jsonc` vars
per environment.

## What the probe actually runs

It imports the shipping modules rather than reimplementing the flow, so a pass is evidence about the
real code path:

- [lib/bank-feed/truelayer-protocol.ts](../lib/bank-feed/truelayer-protocol.ts) — URLs, scopes,
  lookback window, response mapping (pure, unit-tested).
- [lib/bank-feed/truelayer-transport.ts](../lib/bank-feed/truelayer-transport.ts) — the HTTP calls,
  shared with the app's provider (unit-tested with a stubbed `fetch`).

The only thing the app adds on top is [lib/bank-feed/truelayer.ts](../lib/bank-feed/truelayer.ts),
which reads the credentials from the environment and binds them to the same transport. That module
is `server-only` and therefore cannot be imported by a CLI script — hence the split.
