# Stripe account go-live under Allen Living — design

**Date:** 2026-08-11
**Things task:** `BMi368ePYRdhW7pMWWyiqb` — "Complete manual Stripe account setup under Allen Living (post-build)"
**Status:** design approved, not yet executed

## What this is

The Stripe billing code is built and dark: `BILLING_ENABLED` in
[config/billing.ts](../../../config/billing.ts) defaults `false`, and
`isBillingEligible(cohort)` refuses everything but the `test-2` cohort. What remains is
**not a build task** — it is the entity, credentials and dashboard work that turns a
shared Stripe account into one that can take a real payment from a subbie under
**Allen Living Limited**.

This design covers two things: a **verification step** that answers a question currently
being treated as settled fact, and a **runbook** that captures the manual steps with a
named owner against each.

### The question that is not actually answered

Since 10 Aug the plan has rested on Rich's "There is a live stripe account". On 11 Aug we
established that David's and Paul's products are in **sandbox**, not live. Two consequences
follow, and the second is the one that matters:

1. The shared-account risk is **smaller** than feared — if nothing of theirs runs in live
   mode, our live keys, webhook endpoint and product catalogue do not sit alongside
   somebody else's real revenue.
2. If no product on the account has ever run in live mode, then **no real payment has ever
   been taken on it**, and live mode may not be activated at all. Stripe requires a
   completed business profile and an attached payout bank account before it accepts live
   charges. That makes steps 2 and 3 below potentially the blocker standing between us and
   the first charge, rather than paperwork for later.

So the first action is to establish the account's live-mode state from the API, and report
it either way.

## Access model

Read access comes from the **Stripe MCP server** running on a **restricted, read-only live
key** (`rk_live_…`), registered in the git-ignored `.mcp.json` at project scope alongside
the Supabase servers:

```json
"stripe": {
  "command": "npx",
  "args": ["-y", "@stripe/mcp", "--tools=all", "--api-key=rk_live_…"]
}
```

Read-only is a **mechanism, not a policy** — the same reasoning as `--read-only` on the
`supabase-live` server. The tool list may expose write tools; the key rejects them at
Stripe's end. This matters more than usual because the account is shared with two other
people's businesses.

Required scopes, all **Read**, nothing Write: account information, webhook endpoints,
products, prices, payment intents, balance.

**Fallback:** if a restricted key returns 403 on `GET /v1/account`, that one field is read
from the dashboard by Gabriel instead. The rest of the check still runs on the key.

## Part 1 — the activation check

Three live-mode reads, reported verbatim rather than summarised:

| Read | What it settles |
| --- | --- |
| The account object | `charges_enabled`, `payouts_enabled`, `details_submitted`, `requirements.currently_due` / `past_due` / `disabled_reason`, `default_currency`, and the profile's legal name — re-confirming **Allen Living** from the API rather than from a dashboard reading |
| `GET /v1/webhook_endpoints` (live) | Whether anything of David's or Paul's is already registered, and that nothing of ours is |
| `GET /v1/charges?limit=1` (live) | Turns "no real payment has ever been taken on this account" from an inference off products-in-sandbox into a fact |

The verdict is one of three, each with a named owner:

- **Fully activated** (`charges_enabled` and `payouts_enabled` both true, nothing due) —
  steps 2 and 3 are already done; the remaining work is ours (keys, webhook).
- **Activated with outstanding requirements** — `requirements.currently_due` names exactly
  what Stripe wants. Those items are **Rich's**, as director and UBO.
- **Not activated** — the real blocker behind the September plan, and a Rich task rather
  than a build task.

The verdict is reported to Gabriel and Rich, and logged on the Things task, **whichever way
it comes out**. "There is a live stripe account" has been treated as settled since 10 Aug;
if it is wrong, saying so is the whole value of this step.

## Part 2 — `docs/stripe-go-live.md`

A standalone ops document, matching how
[bank-feed-application-pack.md](../../bank-feed-application-pack.md) and
[anthropic-dpa.md](../../anthropic-dpa.md) already sit — rather than growing
`docs/deployment.md` (already ~16K, and about deploying, not company entities) or hiding a
runbook Rich needs to read inside `.claude/rules/billing.md` (path-scoped guidance for
Claude, not for humans).

It opens with the **dated verdict from Part 1**, so the document states what is true rather
than describing steps in the abstract. Then, owner-tagged:

| § | Step | Owner |
| --- | --- | --- |
| 1 | **Entity confirmation** — Allen Living Limited, Companies House 14787139. Already verified by Gabriel on 11 Aug; recorded as done, not as a to-do. | — |
| 2 | **Business profile** — legal name; registered address C/O ABLM Associates Ltd, Regus Stuart House, St Johns Street, Peterborough PE1 5DD; ICO registration ZC177345; support contact; **statement descriptor `QUIBO`**. | Rich |
| 3 | **Payout bank account** — Allen Living's. | Rich |
| 4 | **Live API keys** — production environment only. | Gabriel |
| 5 | **Webhook endpoint** — register, then wire its signing secret. | Gabriel |
| 6 | **Shared-account hygiene** — namespacing rules. | both |
| 7 | **The move to a fresh Ltd** — named constraint. | — |
| 8 | **Go-live gate** — what must be true before `BILLING_ENABLED` flips. | Gabriel |

### §2 — the statement descriptor is not cosmetic

> **Superseded on 2026-08-11, the same day.** Running the Part 1 check showed
> `statement_descriptor` is an **account-wide** setting reading `MOVE37`, so setting it to
> `QUIBO` would change what the other products' customers see. It is not ours to change and
> is **not** a Rich step. Handled in code instead — a per-payment
> `statement_descriptor_suffix` plus disclosure at card capture. The reasoning below still
> explains *why* it matters; only the mechanism was wrong. See
> [docs/stripe-go-live.md](../../stripe-go-live.md) §2.

A subbie's bank statement should read **Quibo**, not "Allen Living" and certainly not one of
David's or Paul's product names. On a shared account the descriptor is the one piece of our
configuration a customer actually sees, and an unrecognised name on a card line is a
chargeback.

### §4 — live keys, production only

- `STRIPE_SECRET_KEY` and (in §5) `STRIPE_WEBHOOK_SECRET` are **secrets**, set with
  `npx wrangler secret put <NAME> --env production`.
- `STRIPE_PUBLISHABLE_KEY` is **not** a secret and goes in `wrangler.jsonc` as a production
  `var`. It must be **added** — the production `vars` block does not contain the key today;
  lines 79–82 are a comment saying Gabriel/Rich add it manually at go-live. (Staging's is
  present but still `pk_test_REPLACE_ME`, so Stripe is unwired in test mode too.) It is
  surfaced to the browser through the setup-intent route response rather than a
  `NEXT_PUBLIC_` build-time var, because this app reads env at runtime on the Worker.
- **Run `wrangler secret put` in a real terminal.** With no TTY it reads the value from
  stdin, uploads an **empty string**, and still prints `✨ Success! Uploaded secret`. The
  name then appears in `wrangler secret list` and the binding in `wrangler versions view`,
  so everything looks configured while the value is `""`. Distinguishing symptom afterwards:
  an **empty** key yields the unconfigured response (503, because `readEnv` requires
  `length > 0`), a **wrong** key yields the auth failure. This is a documented trap in
  CLAUDE.md that has already cost a debugging session on Twilio.
- Staging keeps **test** keys. Live keys go to production and nowhere else.

### §5 — webhook endpoint

- URL: `https://quibo.co.uk/api/stripe/webhook` (production). Staging's equivalent is
  `https://staging.quibo.co.uk/api/stripe/webhook` and stays on test mode. Both are derived
  from the `routes` in `wrangler.jsonc`.
- Register in **live** mode, named `quibo-production` — namespaced, because the account is
  shared and that ceases to be harmless the moment one of their products ships to live.
- Events: **`payment_intent.succeeded` and `payment_intent.payment_failed` only.** This is
  read off the handler's actual `switch` in
  [app/api/stripe/webhook/route.ts](../../../app/api/stripe/webhook/route.ts), which
  acknowledges (200) and ignores everything else. It is not minimalism for its own sake:
  [lib/billing/charge.ts](../../../lib/billing/charge.ts) retrieves the payment method from
  the SetupIntent directly and says so in a comment — "so we don't need a setup_intent
  webhook to learn the payment method". Registering `setup_intent.*` would deliver events
  we silently drop.
- Then set `STRIPE_WEBHOOK_SECRET` (`whsec_…`) for production, in a real terminal per §4.

### §7 — the move to a fresh Ltd, and the constraint nobody has written down

Rich's stated plan is that once there are customers, everything moves to a fresh Ltd — this
account is the proving ground, not the final home. When that happens, these must be
re-created on the new account: live API keys, the webhook endpoint **and a new `whsec_`
signing secret**, and the product/price catalogue.

**Saved cards do not come with it.** The built flow stores a card mandate
(`SetupIntent` with `usage: "off_session"`, then an off-session PaymentIntent at filing), and
Stripe payment methods are scoped to the account that collected them. Moving them to another
Stripe account requires a Stripe-assisted migration; the alternative is asking a real
customer to re-enter their card.

This is recorded as a **constraint, not a decision**. It has no build implication today and
must not delay September. It is written down now because the moment before the first live
mandate is taken is the only moment it is cheap to know.

### §8 — the go-live gate does not authorise the flip

`BILLING_ENABLED` flips only once §2–§5 are green. The document states explicitly that this
is **still not sufficient**: the charge step is blocked on Rich choosing a pricing shape. He
has described two incompatible axes — bands by claim size (£49 under a £2,000 claim, £99 at
or above) and separately "cheap for year one, extra for the other 3 years" — and asked on
11 Aug which one holds. `QUIBO_FEE_AMOUNT` remains a placeholder. Tracked on
`59Pt8Dsbc11uFj22E7APqt`, and §8 exists so this runbook can never be mistaken for
authorisation to go live.

## Part 3 — `docs/deployment.md` and the Things log

`docs/deployment.md` currently contains **zero** Stripe content. The pattern is not entirely
absent — `wrangler.jsonc` lines 34–43 already list the `wrangler secret put` commands for
`STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` and say production live keys are left for
Gabriel/Rich — but it lives in a config file's comments, where a human following a runbook
will not find it, and it says nothing about the webhook URL or which events to register.
So deployment.md gains a short section: the three environment keys, which environment
gets which key mode, the webhook URL per environment, and a link to the runbook. The
detail stays in the runbook; deployment.md is the index.

The Things task gets a log entry carrying the Part 1 verdict.

## Boundaries — what Claude does not do

Not conventions, but the reason this task exists as a human task:

- Never enters entity, bank or card details, and never creates the account.
- Never flips `BILLING_ENABLED`.
- Never writes to the Stripe account — the restricted key makes this a mechanism.
- Never places live keys in the repository or in the staging environment.
- Never modifies David's or Paul's Stripe objects, in either mode.

## Verification

This is a documentation change plus read-only API calls, so there are no tests to run and
this design does not pretend otherwise. What is verified, and how:

| Claim | Verified against |
| --- | --- |
| Activation verdict | Quoted from a real API response, not summarised |
| Webhook event list | The `switch` in `app/api/stripe/webhook/route.ts`, plus the `charge.ts` comment ruling out a setup_intent webhook |
| Webhook URLs | The `routes` patterns in `wrangler.jsonc` |
| Env key names and secret/non-secret split | `lib/env.ts` |
| Entity facts (company number, registered address, ICO) | The Things task note and existing repo copy (`config/subprocessors.ts`, the privacy and terms pages) |

No engine, config or route code is touched, so `npm test`, `npm run typecheck` and
`npm run build` are unaffected by the change itself — they run anyway before the PR, per the
repo's no-green-no-commit rule.

## Out of scope

- **Proving the rail in test mode.** Registering a test-mode webhook against staging and
  driving a PaymentIntent through it would exercise the SubtleCrypto signature path on
  Workers for real. Considered and deliberately excluded: it is beyond manual account
  setup, and `CardMandateForm` is not mounted, so the payment would have to be driven by
  API rather than through the UI a customer will use.
- **Mounting the charge flow**, and the £10 First-20 change (`XkpBg167GA41DcsqBZTBcj`) —
  both blocked on the pricing decision.
- **The refund guarantee**, pending Aaron's wording sign-off.
