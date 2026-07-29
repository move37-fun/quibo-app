# Bank feed — proving the Plaid connect flow in the sandbox

> Runbook for `npm run probe:plaid`. The TrueLayer equivalent (fallback provider) is
> [bank-feed-sandbox-proof.md](bank-feed-sandbox-proof.md); the provider decision is
> [bank-feed-aggregator.md](bank-feed-aggregator.md).

**Nothing here switches the bank feed on.** `BANK_FEED_ENABLED` in
[config/bank-feed.ts](../config/bank-feed.ts) stays `false`, and the probe deliberately bypasses
`getBankFeedProvider()` so a green run can never be mistaken for — or cause — a go-live. Going live
needs a signed contract and a one-line code change, in that order.

## Why this exists

The Plaid integration was written against the documentation, not against a running system, because
TrueLayer declined and there was no Plaid account yet. Two assumptions in it can only be settled by a
real run, and the probe is built to answer exactly those two — loudly, with the fallback spelled out
in the failure message rather than left to be rediscovered.

| # | Question | Why it matters | If the answer is bad |
| --- | --- | --- | --- |
| 1 | Does our `?state=` survive Plaid's `completion_redirect_uri`? | It is the entire CSRF defence for the callback | Move the nonce into the path: add `/api/bank-feed/callback/plaid/[state]` and point `completionRedirectUri()` at it. Nothing else in the design changes. |
| 2 | How long does `PRODUCT_NOT_READY` last? | It sets the retry budget in [plaid-transport.ts](../lib/bank-feed/plaid-transport.ts) | **Do not just raise the timeout.** If the wait routinely exceeds a request's budget, the inline attended pull is the wrong shape and that decision has to be re-opened. |

Until this probe passes, describe the Plaid provider as **written but unproven**.

## Prerequisites

1. **A Plaid sandbox account** — [dashboard.plaid.com](https://dashboard.plaid.com). Free,
   self-serve, no card. Use a shared team account.
2. **Keys in `.dev.vars`** (see [.dev.vars.example](../.dev.vars.example)):
   ```
   PLAID_CLIENT_ID="..."
   PLAID_SECRET="..."          # the SANDBOX secret, not production
   PLAID_ENVIRONMENT="sandbox"
   ```
   The probe **refuses to run** when `PLAID_ENVIRONMENT` is `production` or `live`, because it prints
   account and transaction detail. That is fine for a mock bank and never acceptable for a real
   customer's account.
3. **Redirect URI allow-listed** — Plaid dashboard → **Developers → API → Allowed redirect URIs** →
   add `http://localhost:3000/api/bank-feed/callback`. It must match byte-for-byte; the probe and the
   app both build it from `BANK_FEED_CALLBACK_PATH` in [protocol.ts](../lib/bank-feed/protocol.ts) so
   they cannot drift.
4. **`npm run dev` NOT running** — the probe needs port 3000 for its own callback listener. Set
   `PORT` to use another (and allow-list that URI too).

## Run it

```bash
npm run probe:plaid
```

Then follow the printed link and connect the sandbox institution with Plaid's test credentials:

- username `user_good`
- password `pass_good`

## What each step proves

```
[1/6] Creating a Hosted Link session…     → /link/token/create accepted our body:
                                             GB, transactions, days_requested=730,
                                             hosted_link.completion_redirect_uri
[2/6] <link>                              → a hosted_link_url came back at all
[3/6] `state` survived the redirect ✓     → QUESTION 1 ANSWERED
[4/6] Public token read and exchanged ✓   → /link/token/get returned the session's
                                             public_token without a webhook, and
                                             /item/public_token/exchange worked
[5/6] N account(s), reading 24 months…    → per-account history depth + sign check
[6/6] Removing the Item…                  → /item/remove accepted, consent ended
```

Step **5** is the one to read carefully. For each account it prints:

```
  Everyday Current Account (GBP, Chase)
    221 transactions · 2024-08-03 → 2026-07-28 · 198 negative (money out)
```

- **The date range** is the real answer to "how much history does this bank actually give us" — the
  open question in [bank-feed-application-pack.md](bank-feed-application-pack.md), Step 6. Record it
  per institution; it varies by bank and a bank that returns only 12 months is not usable for a
  late-filed claim.
- **The negative count** sanity-checks the sign inversion on real data. Plaid reports money out as
  **positive** and this codebase stores it as **negative**, so
  [plaid-protocol.ts](../lib/bank-feed/plaid-protocol.ts) negates on the way in. If a normal current
  account shows near-zero negatives, the inversion is wrong and every expense would be booked as
  income. The unit tests cover it too, but this is the check against reality.

Success prints `✓ BANK FEED SANDBOX: PROVEN (N transactions, took Ns)`. The elapsed time is the
answer to question 2 — record it, because it is what justifies the retry budget.

## Failure modes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `PLAID_CLIENT_ID / PLAID_SECRET are not set` | No `.dev.vars`, or the probe was run from the wrong directory | Copy from `.dev.vars.example` and fill in the sandbox keys |
| `PLAID_ENVIRONMENT=production — refusing` | Pointed at real banks | Set it to `sandbox`. Do not remove the guard. |
| `port 3000 is already in use` | `npm run dev` is running | Stop it, or set `PORT` and allow-list the new URI |
| `PLAID STRIPPED OUR state…` | Question 1 answered badly | Use the state-in-path fallback the message describes |
| `Plaid session did not complete` | The hosted flow was abandoned, or failed on Plaid's side | Re-run and complete the flow; if it recurs, check the dashboard's Activity log |
| `Plaid was STILL indexing after Ns` | Question 2 answered badly | Read the guidance in the message before touching the constants |
| `accounts listed but zero transactions` | `transactions` product not enabled on the client_id | Enable it in the dashboard |
| `Plaid request failed (400: INVALID_FIELD)` etc. | A request-body mismatch | The message carries Plaid's own error code and nothing else, by design — look the code up in Plaid's docs |

Error messages deliberately carry **only** the HTTP status and Plaid's error code. Response bodies
are never included: they carry bank data. Same rule as
[truelayer-transport.ts](../lib/bank-feed/truelayer-transport.ts), and there is a unit test asserting
the secret and customer detail stay out of thrown messages.

## After it passes

1. Record the per-institution history depths in
   [bank-feed-application-pack.md](bank-feed-application-pack.md), Step 6.
2. Record the observed `PRODUCT_NOT_READY` duration against the constants in
   [plaid-transport.ts](../lib/bank-feed/plaid-transport.ts).
3. Update [bank-feed-aggregator.md](bank-feed-aggregator.md#unproven-until-the-sandbox-runs) — delete
   that section once both questions are answered.
4. **Do not** flip `BANK_FEED_ENABLED`. That still waits on a signed contract and written
   confirmation of the data-recipient model.
