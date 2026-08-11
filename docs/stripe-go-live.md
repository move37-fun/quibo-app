# Stripe go-live — Allen Living

The manual, non-code steps that turn the shared **Allen Living** Stripe account into one
that can take a real payment from a subbie. Each step has a named owner. Claude Code does
not do any of the entity, bank or card work here — see [Boundaries](#boundaries).

The code side is already built and dark: `BILLING_ENABLED` in
[config/billing.ts](../config/billing.ts) is `false`, and `isBillingEligible(cohort)`
refuses every cohort but `test-2`, so the free First-20 can never be charged.

Design behind this document:
[docs/superpowers/specs/2026-08-11-stripe-account-go-live-design.md](superpowers/specs/2026-08-11-stripe-account-go-live-design.md).

## Status

**Live-mode activation: NOT YET VERIFIED** as of 2026-08-11.

Since 10 Aug the plan has rested on Rich's "There is a live stripe account". On 11 Aug we
established that David's and Paul's products are in **sandbox**, not live — so it is likely
that no real payment has ever been taken on this account, and possible that live mode was
never activated. Stripe requires a completed business profile and an attached payout bank
account before it accepts live charges, which would make §2 and §3 the blocker rather than
later paperwork.

Run the check in [§0](#0-verify-live-mode-activation-do-this-first) and record the verdict
here before actioning §2–§5.

## 0. Verify live-mode activation (do this first)

**Owner: Gabriel.** Read-only; no Stripe object is created or changed.

Access is a **restricted read-only live key** (`rk_live_…`) — Read on account information,
webhook endpoints, products, prices, payment intents and balance; Write on nothing. Register
it as the `stripe` MCP server in the git-ignored `.mcp.json`, at project scope alongside the
Supabase servers:

```json
"stripe": {
  "command": "npx",
  "args": ["-y", "@stripe/mcp", "--tools=all", "--api-key=rk_live_…"]
}
```

`--tools=all` exposes write tools; the restricted key rejects them at Stripe's end. The key
is the guard, not the tool list.

Three live-mode reads, recorded verbatim rather than summarised:

| Read | What it settles |
| --- | --- |
| The account object | `charges_enabled`, `payouts_enabled`, `details_submitted`, `requirements.currently_due` / `past_due` / `disabled_reason`, `default_currency`, and the profile's legal name — re-confirming Allen Living from the API rather than from a dashboard reading |
| Webhook endpoints (live) | Whether anything of David's or Paul's is already registered, and that nothing of ours is |
| Charges, `limit=1` (live) | Turns "no real payment has ever been taken on this account" from an inference into a fact |

If the MCP has no account-read tool, or the restricted key returns 403 on the account
object, fall back to `curl` — with the key in an environment variable, never inline:

```sh
# STRIPE_READONLY_KEY sourced from .dev.vars; never pasted into the command
curl -s https://api.stripe.com/v1/account \
  -H "Authorization: Bearer $STRIPE_READONLY_KEY"
curl -s "https://api.stripe.com/v1/webhook_endpoints?limit=10" \
  -H "Authorization: Bearer $STRIPE_READONLY_KEY"
curl -s "https://api.stripe.com/v1/charges?limit=1" \
  -H "Authorization: Bearer $STRIPE_READONLY_KEY"
```

If both routes fail, read the activation state from the dashboard — that one field only.

The verdict is one of three, and is reported to Gabriel and Rich **whichever way it comes
out**:

- **Fully activated** — `charges_enabled` and `payouts_enabled` both true, nothing due. §2
  and §3 are already done; the remaining work is ours.
- **Activated with outstanding requirements** — `requirements.currently_due` names exactly
  what Stripe wants. Those items are **Rich's**, as director and UBO.
- **Not activated** — this is the real blocker behind the September plan, and it is a Rich
  task, not a build task.

## 1. Entity confirmation — DONE

Verified by Gabriel on 11 Aug 2026: the account is registered to **Allen Living**.

**Allen Living Limited**, registered in England & Wales, Companies House number
**14787139**, ICO registration **ZC177345**.

Not Move37, not Rich personally, and not the existing TaxBrain account. Entity cleanliness
is a hard constraint: subbie card payments sit under Allen Living.

## 2. Business profile — Rich

Stripe will not accept live charges without this.

- Legal business name: **Allen Living Limited**
- Registered address: **C/O ABLM Associates Ltd, Regus Stuart House, St Johns Street,
  Peterborough PE1 5DD**
- Companies House number: **14787139**
- ICO registration: **ZC177345**
- Support contact: the Quibo support email and phone
- **Statement descriptor: `QUIBO`**

The descriptor is not cosmetic. It is the one piece of our configuration a customer
actually sees, and on a shared account the default could read as Allen Living or as one of
David's or Paul's product names. An unrecognised name on a card line is a chargeback.

## 3. Payout bank account — Rich

Allen Living's own account. Rich sets or verifies this as director and UBO. Claude Code
never touches it, and neither does anyone who is not Rich.

## 4. Live API keys — Gabriel

Production only. Staging keeps **test** keys.

```sh
# In a REAL terminal — see the warning below.
npx wrangler secret put STRIPE_SECRET_KEY --env production
```

`STRIPE_PUBLISHABLE_KEY` is **not** a secret and goes in `wrangler.jsonc` as a production
`var`. It must be **added** — the production `vars` block does not contain it today; the
comment at lines 79–82 says Gabriel/Rich add it manually at go-live. (Staging's is present
but still `pk_test_REPLACE_ME`, so Stripe is unwired in test mode too.) The key reaches the
browser through the setup-intent route's response rather than a `NEXT_PUBLIC_` build-time
var, because this app reads env at runtime on the Worker.

> ⚠️ **Run `wrangler secret put` in a real terminal.** With no TTY it reads the value from
> **stdin**, uploads an **empty string**, and still prints `✨ Success! Uploaded secret`.
> The name then appears in `wrangler secret list` and the binding in `wrangler versions
> view`, so everything looks configured while the value is `""`. Afterwards, an **empty**
> key yields the unconfigured response (503 — `readEnv` requires `length > 0`) and a
> **wrong** key yields the auth failure, which is how you tell them apart. Alternatively
> pipe the value: `npx wrangler secret put NAME --env production < value.txt`.

> Each `secret put` publishes a new Worker version and takes ~60–90s to propagate across
> colos, so probes flap between versions. `wrangler deployments list` showing one version
> at 100% does not mean the edge has caught up. Wait, then require a *consistent* result.

## 5. Webhook endpoint — Gabriel

- URL: **`https://quibo.co.uk/api/stripe/webhook`**, registered in **live** mode.
- Name it **`quibo-production`**. Namespacing matters because the account is shared, and it
  stops mattering only for as long as nothing of theirs runs in live mode.
- Events: **`payment_intent.succeeded`** and **`payment_intent.payment_failed`** only.

That event list is read off the handler's `switch` in
[app/api/stripe/webhook/route.ts](../app/api/stripe/webhook/route.ts), which acknowledges
(200) and ignores everything else. It is not minimalism for its own sake:
[lib/billing/charge.ts](../lib/billing/charge.ts) retrieves the payment method from the
SetupIntent directly and says so in a comment — "so we don't need a setup_intent webhook to
learn the payment method". Registering `setup_intent.*` would deliver events we silently
drop.

Then set the signing secret, in a real terminal per §4:

```sh
npx wrangler secret put STRIPE_WEBHOOK_SECRET --env production
```

Staging's equivalent endpoint is `https://staging.quibo.co.uk/api/stripe/webhook` and stays
on **test** mode.

## 6. Shared-account hygiene — Gabriel and Rich

The account holds David's and Paul's products as well as ours.

- Everything we create is Quibo-namespaced: `quibo-production` for the endpoint, a `QUIBO`
  descriptor, Quibo-prefixed product and price names.
- We never modify or delete their objects, in either mode.
- Sandbox is theirs. Our test-mode work belongs on staging keys.
- Their products being in sandbox is what makes configuring live low-risk today. That
  changes the moment one of them ships to live, so the namespacing above is not optional.

## 7. The move to a fresh Ltd — a constraint, not a task

Rich's stated plan is that once there are customers, everything moves to a fresh Ltd. This
account is the proving ground, not the final home. When that move happens, these must be
re-created on the new account:

- Live API keys
- The webhook endpoint **and a new `whsec_` signing secret**
- The product and price catalogue

**Saved cards do not come with it.** The built flow saves a card mandate (`SetupIntent` with
`usage: "off_session"`, then an off-session PaymentIntent at filing), and Stripe payment
methods are scoped to the account that collected them. Moving them to another Stripe account
needs a Stripe-assisted migration; the alternative is asking a real customer to re-enter
their card.

This has no build implication today and must not delay September. It is written down because
the moment before the first live mandate is taken is the only moment it is cheap to know.

## 8. Go-live gate — Gabriel

`BILLING_ENABLED` in [config/billing.ts](../config/billing.ts) flips only once §2–§5 are
green.

**That is necessary and still not sufficient.** The charge step is blocked on Rich choosing
a pricing shape. He has described two incompatible axes — bands by claim size (£49 under a
£2,000 claim, £99 at or above) and separately cheap-year-one-plus-extra-for-the-other-three
— and was asked on 11 Aug which one holds. `QUIBO_FEE_AMOUNT` is still a placeholder.

**This document does not authorise the flip.** It gets the account ready; the flip waits on
pricing.

## Boundaries

What Claude Code does not do here, and why this is a human task:

- Never enters entity, bank or card details, and never creates the account.
- Never flips `BILLING_ENABLED`.
- Never writes to the Stripe account — the restricted read-only key makes this a mechanism
  rather than a promise.
- Never places live keys in the repository or in the staging environment.
- Never modifies David's or Paul's Stripe objects, in either mode.
