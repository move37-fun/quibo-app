# Stripe go-live — Allen Living

The manual, non-code steps that turn the shared **Allen Living** Stripe account into one
that can take a real payment from a subbie. Each step has a named owner. Claude Code does
not do any of the entity, bank or card work here — see [Boundaries](#boundaries).

The code side is built and, as of 13 Aug 2026, **armed**: `BILLING_ENABLED` in
[config/billing.ts](../config/billing.ts) is `true`. ⛔ **As of 19 Aug 2026 the cohort gate no
longer holds anything back for NEW leads:** `isBillingEligible(cohort)` admits `first-20` as
well as `test-2`, because Rich priced the launch cohort at **£10** rather than free, and
`resolveCohortForLead` assigns `first-20` to every new lead. So the next new customer to reach
the authorise step saves a card. The older reassurance here — "the free First-20 can never be
charged … nothing can be charged at all yet" — is gone.

**The 28 July 2026 Meta leads are NOT that population**, and an earlier version of this
paragraph wrongly said they were. They were moved to `first-20-free` on 19 Aug 2026 and are
unchargeable — see [§8](#8-go-live-gate--gabriel--flipped-13-aug-2026), which is also where to
find what is actually left.

Design behind this document:
[docs/superpowers/specs/2026-08-11-stripe-account-go-live-design.md](superpowers/specs/2026-08-11-stripe-account-go-live-design.md).

## Status

**Live-mode activation: FULLY ACTIVATED.** Verified against the live Stripe API on
2026-08-11 with a read-only restricted key. Account `acct_1T6DGUAnoseFtqQt`.

| Field | Value |
| --- | --- |
| `charges_enabled` | `true` |
| `payouts_enabled` | `true` |
| `details_submitted` | `true` |
| `requirements.currently_due` / `past_due` | `[]` / `[]` (`disabled_reason: null`) |
| `card_payments` capability | `active` |
| `company.name` | **Allen Living Limited** (`private_corporation`, tax id provided) |
| `country` / `default_currency` | `GB` / `gbp` |

**So §2 and §3 are already done, and nothing here is blocked on Rich.** The business profile
is complete, a payout bank account is attached, and the account can take live charges today.

**Two things this check disproved**, both of which had been treated as settled:

1. **The account is not dormant.** It has taken **5 live charges** (3 succeeded, £99.97
   gross, 2026-03-02 to 2026-08-11 — the most recent on the day of the check), with £19.49
   pending. It also has **5 live webhook endpoints**, four enabled, belonging to
   `gpsrmate.com` (×3) and `getflorri.com` (disabled), plus a Supabase edge function. Our
   payments will sit beside another product's live revenue, paying out to the same bank
   account. See [§6](#6-shared-account-hygiene--gabriel-and-rich) — that risk is real, not
   theoretical.
2. **The account presents as MOVE37, not Quibo or Allen Living.** `business_profile.name`
   and `settings.dashboard.display_name` are both `move37.fun`, the account email is
   `payment-account-contact@example.com`, MCC is 5817, and the statement descriptor is **`MOVE37`**. The
   legal entity underneath is still Allen Living Limited. See
   [§2](#2-business-profile--done-nothing-for-rich).

The earlier reading — that everything on the account was in sandbox, so no real payment had
ever been taken and live mode might not be activated — came from switching the dashboard to
sandbox to find the other products, then treating what sandbox showed as evidence about live
mode. Worth not repeating.

**Rich's decision** (11 Aug, in reply to the email raising this): use the Allen Living
account, run the old and new accounts in parallel through any migration, and treat the
recurring-card churn as answering the saved-card constraint in [§7](#7-the-move-to-a-fresh-ltd--a-constraint-not-a-task).

## 0. Verify live-mode activation (do this first)

**Owner: Gabriel.** Read-only; no Stripe object is created or changed.

> **Already run once — 2026-08-11, verdict in [Status](#status).** Kept here because it is
> the procedure for re-checking after any account change, and because it must be re-run in
> full against a new account if billing ever moves (§7). One finding from that run: a
> **restricted key can read `GET /v1/account`** — all four reads returned 200 — so the
> dashboard fallback below was not needed.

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
is a hard constraint: subbie card payments sit under Allen Living. Confirmed from the API on
11 Aug 2026 (`company.name`), not just from a dashboard reading.

> ⚠️ **Address discrepancy, unresolved.** The Stripe account's registered company address
> reads **Balm Road, Peterborough PE1 5DD**, while §2 below and the Things task say **C/O
> ABLM Associates Ltd, Regus Stuart House, St Johns Street, Peterborough PE1 5DD**. Same
> postcode, different street — so one of them is wrong. Companies House is authoritative;
> settle it before the registered address is quoted anywhere customer-facing.

## 2. Business profile — DONE (nothing for Rich)

`details_submitted` is `true` and there are no outstanding requirements, so Stripe has
everything it needs to accept live charges. Recorded for reference:

- Legal business name: **Allen Living Limited** (`company.name` on the account)
- Registered address: **see the discrepancy warning in §1**
- Companies House number: **14787139**
- ICO registration: **ZC177345**
- Business profile display name: **`move37.fun`** — the account is branded for Move37, not
  Quibo or Allen Living

### The statement descriptor is NOT a step here

An earlier version of this runbook said to set the descriptor to `QUIBO` and tagged it to
Rich. **That was wrong, and doing it would have been harmful.** `statement_descriptor` is an
**account-wide** setting, currently `MOVE37`; changing it would change what GPSRmate's and
Florri's customers see on their statements. It is not ours to change.

The descriptor still matters — it is the one piece of our configuration a customer actually
sees, and an unrecognised name on a card line is a chargeback rather than a support call. So
it is handled **in code, not in the dashboard**, in two halves that only work together:

- `statement_descriptor_suffix` on the PaymentIntent puts `QUIBO` on the line
  ([lib/billing/charge.ts](../lib/billing/charge.ts), value in
  [config/billing.ts](../config/billing.ts)).
- The card-capture form **tells the customer what they will see**
  ([components/billing/CardMandateForm.tsx](../components/billing/CardMandateForm.tsx)).

Both are needed because `settings.card_payments.statement_descriptor_prefix` is unset on the
account, so Stripe derives the card prefix from `MOVE37` — the line reads `MOVE37 QUIBO`,
never `QUIBO` alone. The suffix makes the charge recognisable; the disclosure is what removes
the chargeback risk. Don't remove one and keep the other.

## 3. Payout bank account — DONE (nothing for Rich)

`payouts_enabled` is `true` and the account carries `external_accounts`, so a payout
destination is attached and verified. Nothing to action.

Note it is **the shared account's** payout destination: Quibo's fees will land in the same
bank account as the other products' revenue (see §6). If that is not acceptable for
bookkeeping, that is an argument for the dedicated account in §7 — not something to fix by
editing this account's payout settings, which are not ours. Claude Code never touches payout
settings either way.

## 4. Live API keys — Gabriel

Production only. Staging keeps **test** keys.

### The exact sequence

Everything below runs from the repo root, in a **real terminal** (not an agent shell, not
`!`-prefixed) for the reason in the warning further down. Nothing in §4 itself enables
charging — it wires keys. `BILLING_ENABLED` was flipped separately in §8.

**4.1 — Mint a RESTRICTED live key.** Stripe dashboard in **live** mode → Developers → API
keys → *Create restricted key*. Name it `quibo-production-charge`, and grant **Write** on
exactly three resources, leaving every other permission at *None*:

| Resource | Permission | Why it is needed |
| --- | --- | --- |
| Customers | Write | `createCustomer` creates the Customer |
| SetupIntents | Write | creates it, and reads the saved method back off it |
| PaymentIntents | Write | the off-session charge itself |

This is **not** the `rk_live_` read-only key used for the activation check — that one cannot
write and the charge would fail. It is also deliberately **not** a full-access `sk_live_`:
the account holds two other businesses' live revenue, so the narrow scope is the mechanism.
Refunds are done by hand in the dashboard, so they need no API permission.

**4.2 — Upload it.** The prompt does not echo; paste and press return once.

```sh
npx wrangler secret put STRIPE_SECRET_KEY --env production
```

**4.3 — Confirm the name landed** (this proves the name exists, **not** that the value is
non-empty — §5's probe is what proves that):

```sh
npx wrangler secret list --env production | grep STRIPE
```

**4.4 — The publishable key is a `var`, not a secret**, so it goes in `wrangler.jsonc`'s
production `vars` block and needs a **PR** — it is a tracked file. It also only takes effect
on the next production **deploy**, so it goes live with the release, not immediately.

`STRIPE_PUBLISHABLE_KEY` is **not** a secret and lives in `wrangler.jsonc` as a production
`var`. **DONE, 13 Aug 2026** — `pk_live_51T6DGUAnoseFtqQt…` is in the production `vars`
block; the `51T6DGUAnoseFtqQt` fragment is the account id, so a key from the wrong account
shows up on inspection. It reaches the browser through the setup-intent route's response
rather than a `NEXT_PUBLIC_` build-time var, because this app reads env at runtime on the
Worker.

**Staging carries the sandbox publishable key too, as of 13 Aug 2026** —
`pk_test_51U3Y6nAjf7bFK8Y0…`, the **Quibo sandbox** (`acct_1U3Y6nAjf7bFK8Y0`), which is a
different account from live and is the same one `npm run probe:stripe` exercises. The two
environments point at two accounts on purpose; the `51U3Y6n…` / `51T6DGU…` fragments are how
you tell at a glance which is which.

Staging's rail is **half-wired**: `createMandate` needs the secret key as well, and
`STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` are still unset on `--env preview`, so a
mandate there still refuses with "Billing is not configured". The test keys are in
`.dev.vars` (that is how the probe runs); to finish staging, set both **from a real
terminal** — see the TTY warning below, which is exactly the trap this step walks into:

```bash
npx wrangler secret put STRIPE_SECRET_KEY     --env preview   # sk_test_… from .dev.vars
npx wrangler secret put STRIPE_WEBHOOK_SECRET --env preview   # whsec_… for the staging endpoint
```

The webhook secret is **per endpoint**, so it is not the production one: it comes from a
*test-mode* endpoint pointed at `https://staging.quibo.co.uk/api/stripe/webhook` (create it
in the sandbox dashboard with the same two `payment_intent` events). Until then the webhook
route 503s on staging, which is harmless while nothing charges.

None of this makes staging able to charge: `BILLING_ENABLED` is `false` there too, so
finishing the rail only buys the ability to exercise the mandate flow end-to-end in a
browser before it matters.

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
- Name it **`quibo-production`**. Namespacing is not optional: as of 11 Aug 2026 the account
  already carries **five live endpoints**, four enabled, for `gpsrmate.com` (×3),
  `getflorri.com` (disabled) and a Supabase edge function. Ours has to be identifiable at a
  glance among theirs, and theirs must never be edited by us.
- Events: **`payment_intent.succeeded`** and **`payment_intent.payment_failed`** only.

That event list is read off the handler's `switch` in
[app/api/stripe/webhook/route.ts](../app/api/stripe/webhook/route.ts), which acknowledges
(200) and ignores everything else. It is not minimalism for its own sake:
[lib/billing/charge.ts](../lib/billing/charge.ts) retrieves the payment method from the
SetupIntent directly and says so in a comment — "so we don't need a setup_intent webhook to
learn the payment method". Registering `setup_intent.*` would deliver events we silently
drop.

### The exact sequence

**5.1 — Create the endpoint.** Stripe dashboard in **live** mode → Developers → Webhooks →
*Add endpoint*. URL `https://quibo.co.uk/api/stripe/webhook`, description `quibo-production`,
and add **only** the two events above.

**5.2 — Reveal that endpoint's signing secret** (*Reveal* under Signing secret) and upload it.
It must be **that endpoint's** `whsec_`, not the one `stripe listen` printed during local
testing — those are different secrets and the CLI's will fail every real event:

```sh
npx wrangler secret put STRIPE_WEBHOOK_SECRET --env production
```

**5.3 — Verify BOTH secrets with one probe.** Each `secret put` publishes a new Worker
version and takes ~60–90s to propagate, so wait first, then require a *consistent* answer
across several requests:

```sh
sleep 90
for i in 1 2 3 4 5; do
  curl -s -o /dev/null -w "%{http_code}\n" -X POST https://quibo.co.uk/api/stripe/webhook
done
```

Read the result from [the handler](../app/api/stripe/webhook/route.ts) — it checks its
configuration *before* it checks the signature, which is what makes an unsigned POST a
complete test of both secrets:

| Five identical results | Meaning |
| --- | --- |
| **`400`** | ✅ **Both secrets are set and non-empty.** The route got past its config check and rejected the missing signature, which is exactly right. |
| `503` | ❌ `STRIPE_SECRET_KEY` **or** `STRIPE_WEBHOOK_SECRET` is missing or an **empty string** — almost always an empty upload from a non-TTY shell. Re-run the `secret put` in a real terminal. |
| mixed `400`/`503` | Propagation is still in flight across colos. Wait and repeat; do not conclude anything from a flapping result. |

This probe is safe to run repeatedly: it creates nothing, charges nothing, and an unsigned
request can never be mistaken for a Stripe event.

Staging's equivalent endpoint is `https://staging.quibo.co.uk/api/stripe/webhook` and stays
on **test** mode.

### After both steps

The secrets are live immediately (each `put` publishes a version), but the **publishable
key** from §4.4 is a `var` and only ships on the next production deploy. So the last action
is a release. `BILLING_ENABLED` is now `true` (§8), so the keys wired here are live keys on
an armed rail — and what still stops a charge is the **cohort gate alone**. The customer
dashboard is no longer the second brake this line used to claim: `CUSTOMER_DASHBOARD_ENABLED`
is `"true"` in both wrangler environments and on `main` (see §8).

## 6. Shared-account hygiene — Gabriel and Rich

The account holds David's and Paul's products as well as ours, **live and taking money
today** — 5 live charges to 11 Aug 2026, and four enabled live webhook endpoints for
`gpsrmate.com` and a Supabase edge function. This is not a dormant account we are the first
to use.

- Everything we create is Quibo-namespaced: `quibo-production` for the endpoint,
  Quibo-prefixed product and price names, `QUIBO` as the per-payment descriptor suffix.
- We never modify or delete their objects, in either mode. That specifically includes the
  **account-wide statement descriptor** (§2) and the **payout settings** (§3) — both look
  like ours to configure and are not.
- Sandbox is theirs. Our test-mode work belongs on staging keys.
- Read access is a **restricted, read-only key**. That is a mechanism rather than a promise,
  and on an account carrying someone else's live revenue it is the whole point — the same
  reasoning as `--read-only` on the `supabase-live` MCP server.
- Consequences of sharing, worth being clear-eyed about: our fees pay out to the same bank
  account as their revenue, disputes and refunds sit in one dashboard, and a chargeback
  pattern on any product affects the standing of the account all of us depend on.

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

**Rich has decided, 11 Aug 2026** — use the Allen Living account now, and *"we can keep these
customers on allen living and run them both together while we migrate, people will want
accounts every 3 months so need change cards anyhow"*. So: no migration of saved cards is
planned; the two accounts run in parallel, and the recurring-membership card churn is
expected to re-collect cards anyway. For a membership product that largely does answer the
constraint. It does **not** answer it for a subbie who pays a one-off filing fee and is then
sold the other three years — that upsell is exactly the case where we would want a card we no
longer hold, so keep the parallel-running promise in mind when that flow is built.

Note the descriptor problem in §2 was found **after** he decided, and was deliberately not
re-opened with him: it is solved in code rather than by choosing a different account.

## 8. Go-live gate — Gabriel — FLIPPED 13 Aug 2026

`BILLING_ENABLED` in [config/billing.ts](../config/billing.ts) is **`true`** as of 13 Aug
2026, on Gabriel's explicit instruction. §2–§5 are green and the pricing shape that used to
block this is settled: two bands by claim size, £49 under a **£999** claim and £99 at or
above (Rich, 12 Aug — he moved the boundary down from £2,000 on the acquisition economics).
`QUIBO_FEE_AMOUNT` is no longer a placeholder. ⚠️ **`INTRODUCTORY_PRICING_ACTIVE` no longer
means "every eligible charge is £10"** — as of 19 Aug 2026 it means the **launch cohort** is
chargeable at £10, while the paid cohort always pays its band. Turning it off makes `first-20`
free again; it does not move them onto £49/£99.

### The flag is necessary, and NOTHING else is left standing

Flipping it did not start charging anyone at the time. This section used to say three
independent things would each still have to change first. **Two lapsed by 18 Aug 2026**, and on
19 Aug 2026 two further changes landed *the same day, pointing opposite ways*: the £10 launch
price made money movable (removing the cohort brake), while `PAID_COHORT_ASSIGNMENT_ENABLED`
closed the promotion to the bands. **Net: £10 is the only price currently reachable, and nothing
stops it being charged.** The table keeps the wrong claims visible on purpose, because they were
repeated in `config/billing.ts` and CLAUDE.md and a reader who remembers them will otherwise
assume defence-in-depth that is not there:

| # | Claimed brake | Status on 18 Aug 2026 | Where |
| --- | --- | --- | --- |
| 1 | `CUSTOMER_DASHBOARD_ENABLED` is unset in **both** wrangler environments, so `/dashboard` and `/dashboard/questions` 404, putting the mandate form and the authorise route out of reach. | ❌ **LAPSED.** It is `"true"` in **both** environments ([wrangler.jsonc](../wrangler.jsonc):104 production, :303 preview) and on `main` — staging in #289, production in #306. The mandate form and the authorise route **are** reachable in production. | [wrangler.jsonc](../wrangler.jsonc), [config/customer-dashboard.ts](../config/customer-dashboard.ts) |
| 2 | `leads.cohort` and `return_authorisations` **do not exist on quibo-live** (verified 13 Aug), so `servedClientCount()` errors, `resolveCohortForLead` returns `null` and `isBillingEligible` refuses — failing closed. | ❌ **LAPSED.** Both exist on live; the 12 Aug migrations shipped with release #305 on 14 Aug. `resolveCohortForLead` still fails closed **as a design property**, but that path can no longer trigger, so it is protecting nobody. | [lib/billing/cohort.ts](../lib/billing/cohort.ts) |
| 3 | Twenty clients must be served — distinct `lead_id` in `return_authorisations` — before `cohortForServedCount` returns the paid cohort at all. | ⚠️ **HOLDS AS A COUNTER, BUT IS NOT A BRAKE ON CHARGING (19 Aug 2026).** The counter is **0** (0 rows in `return_authorisations`), so every lead resolves to `first-20` — but `first-20` is now chargeable at **£10**, so what this decides is the **price** (£10 versus £49/£99), not whether a card can be taken. | [config/billing.ts](../config/billing.ts) |
| 4 | `PAID_COHORT_ASSIGNMENT_ENABLED` must be `true` before the paid cohort is handed out at all, whatever (3) counts. | ✅ **HOLDS — added 19 Aug 2026**, closing the open question the previous version of this section flagged. Crossing 20 is now permission, not the trigger. ⚠️ Note what it does and does not buy: it stops the **bands** reaching anyone, not the £10 — the cohort it keeps assigning is chargeable. | [config/billing.ts](../config/billing.ts) |

**What is left, in full:** `isBillingEligible` refusing cohorts we have not priced (NULL
included — that still covers the 3 NULL live leads and any `resolveCohortForLead` outage);
`INTRODUCTORY_PRICING_ACTIVE`, the one-line rollback that makes `first-20` free again; and the
absence of a saved mandate. `payments` on quibo-live was **0 rows** when this shipped, so no
card had yet been saved and no charge attempted — but the next customer through the authorise
step will be asked for one, with no further deploy. That is also why the Stripe entry in
[config/subprocessors.ts](../config/subprocessors.ts) moved from `planned` to `active` in the
same change: this was the last deploy able to disclose it.

Nothing in the lapsed rows above was an incident — they were documentation defects on money
code, which matters because these docs are what the next person reads before deciding
something is safe to touch.

### What to watch — the release has landed, so watch the counter

The develop→main release the older version of this section was waiting for **has happened**
(#305 on 14 Aug carried the migrations; #306 set the production dashboard var), so (1) and (2)
are spent and there is no second half of this go-live left to perform. What protects the free
cohort now is `isBillingEligible` plus the served-count resolution in
[lib/billing/cohort.ts](../lib/billing/cohort.ts) — one mechanism, exactly as that file's
HARD SAFETY RULE 1 warns.

### Crossing 20 now needs a deliberate flip — decided 19 Aug 2026

The open product question the previous version of this section raised — *"whether crossing 20
should require a deliberate flip rather than happening by counter"* — has been **answered yes**.
`PAID_COHORT_ASSIGNMENT_ENABLED` in [config/billing.ts](../config/billing.ts) is `false`, and
`resolveCohortForLead` passes it into `cohortForServedCount`, so the served count now decides
**when we may** start charging and never **that we do**.

Why the counter was not fit to be the trigger on its own:

1. **It is an interpretation, with a known undercount.** "Served" means a distinct `lead_id` in
   `return_authorisations`, and that table did not exist when the first Facebook client was
   served, so he is missing from it. Fine for measuring free work done; not fine as the thing
   that starts taking money.
2. **Nothing watches it.** There is no alert on the 20th authorisation, so the first real charge
   would have been found afterwards, in Stripe. `resolveCohortForLead` now `console.warn`s once
   per assignment when the count has crossed but the gate is shut, so the crossing is at least
   visible in Worker logs.
3. **Charging is not only a counting question.** The money-back guarantee the marketing copy
   implies is still **not built** (pending Aaron's wording), and the charge lands on a statement
   as `MOVE37` before `QUIBO` on a shared account. A row count knows neither.
4. **Every other consequential transition in this repo is a human flip** — tax bands, the SA110
   pages, the SA103S overlay, the expense taxonomy, second-check flags, the bank feed, billing
   itself. The served counter was the only one that opened itself.

**Which way it fails.** Forgetting to flip it means new leads keep being assigned the launch
cohort at £10, and because that assignment is write-once they keep that price even after the
gate opens — real revenue, permanently forgone, though £89 a head rather than the whole fee.
That is deliberate, and it is the direction the codebase already chooses:
`LAUNCH_COHORT_ALLOWANCE` says "undercounting hands out more discounted work, never a £99
charge to someone owed the discount". Charging a subbie more than they expected costs trust and
invites a chargeback against an unrecognisable descriptor; under-charging one costs £89.

**To open it:** re-run the queries below by hand, confirm the count, then flip the line in a PR —
in the **same PR** that moves Stripe to `"active"` in [config/subprocessors.ts](../config/subprocessors.ts),
since that flip is once again the deploy this disclosure can hang on.

### The 3 formerly NULL-cohort leads were ours — labelled `internal` on 19 Aug 2026

They were **not customers**: two are Aaron (`accountant@example.com`, the accountant) and one is
Gabriel, all three `plumber-tax-calculator` submissions on 31 Jul 2026 within three and a half
minutes, with no documents and no follow-through. They were the only rows the
`20260812130000_leads_cohort` backfill left NULL, because it keyed on `campaign =
'Quibo_UK_First20_Leads'` and these came through the web form.

They carry `internal` (`INTERNAL_COHORT`) rather than `first-20`, and pricing the launch cohort
at £10 turned that from tidiness into money: `first-20` would have spent a launch place on
ourselves **and** tried to charge us £10. `isBillingEligible` enumerates the priced cohorts, so
`internal` has no route to a charge.

Labelling them was not cosmetic. NULL is refused by `isBillingEligible`, but NULL is **not a
resting state**: `resolveCohortForLead` *assigns* a cohort to any lead that lacks one, from the
count at that moment — and after #336 that cohort is the £10 launch cohort. Left NULL, one of
those three re-entering the flow would have been asked to save a card.

✅ **APPLIED 19 Aug 2026**, and verified afterwards against quibo-live: those 3 ids carry
`internal`, the 28 Meta `first-20` rows were untouched, and **no lead is NULL**. Run by hand in
the Supabase SQL editor, **not** as a migration — the `supabase-live` MCP server is
`--read-only` by design, and a one-off correction to three staff rows is not schema. Recorded
here because that means it exists in no migration history:

```sql
-- Scoped by campaign IS NULL so it could never touch a Meta First-20 lead, and by
-- date so a future real web-form lead with a NULL cohort would not be swept up.
-- Verified as a SELECT first: matched exactly 3 rows, exactly the 3 expected ids.
update public.leads
   set cohort = 'internal'
 where cohort is null
   and campaign is null
   and source = 'plumber-tax-calculator'
   and created_at::date = '2026-07-31'
returning id, email, cohort;
```

⚠️ **This is now a no-op** — it matches nothing, because `cohort is null` no longer holds for any
row. Kept as the record of what was run. A future web-form lead landing with a NULL cohort is a
**different** situation and wants its own look, not a re-run of this.

### Splitting the 28 July Meta leads out of the £10 launch cohort — DONE 19 Aug 2026

**The problem.** #336 priced `LAUNCH_COHORT` (`"first-20"`) at £10. But `resolveCohortForLead`
assigns that **same** cohort to every NEW lead — the served count is 0, so `cohortForServedCount`
returns it — so one stored string came to mean two different populations:

| who | promised | should pay |
| --- | --- | --- |
| the 28 July 2026 Meta leads (`campaign = 'Quibo_UK_First20_Leads'`) | a launch offer we **cannot reconstruct** | nothing, until that is settled |
| every lead acquired from now on | nothing in particular | £10 |

Charging the second group is uncontroversial. Charging the first might be charging on a promise we
made and cannot produce: `lead_import_batches.consent_statement` is NULL, `consent_statement_source`
is `not_captured`, and the batch note says the verbatim wording shown to those leads "is not
recoverable from what we hold". Two readings of Rich's messages coexist — "the £10 for first 20
customers" (11 Aug) against a review-conditional discount that left the existing cohort free
(12 Aug).

**The decision (Gabriel, 19 Aug 2026).** Split them, rather than wait on an answer. Those 28 are a
month old with 0 authorisations and will "probably never reply"; the leads that matter are new ones,
which keep `first-20` and its £10. `LEGACY_FREE_COHORT = "first-20-free"` is **not** in
`ChargeableCohort`, so `isBillingEligible` refuses it by construction and `feeToChargePence` will not
type-check against it. This makes the unanswerable question **moot** instead of resolved.

It does **not** interact with `LAUNCH_COHORT_ALLOWANCE`: that counts authorised returns in
`return_authorisations`, not rows in any cohort, so moving these 28 frees no launch place and
consumes none. If one of them ever does come back and is served, they are served free.

✅ **APPLIED 19 Aug 2026.** Run by hand against quibo-live in the Supabase SQL editor, because the
`supabase-live` MCP is `--read-only` — so, like the `internal` backfill above, it exists in **no
migration history** and this section is the only record of it. Verified as a SELECT beforehand
(exactly 28 rows, one `consent_method`, 11–20 Jul 2026) and re-counted afterwards: the census now
reads **28 `first-20-free` + 3 `internal`, with 0 `first-20` and 0 NULL**.

```sql
-- Keyed on the import campaign, so it can only ever touch the July Meta cohort:
-- new web-form leads carry campaign IS NULL and keep 'first-20' (and its £10).
update public.leads
   set cohort = 'first-20-free'
 where cohort = 'first-20'
   and campaign = 'Quibo_UK_First20_Leads'
returning id, email, cohort;
```

⚠️ **This is now a no-op too** — no row carries `first-20` *and* that import campaign, so it
matches nothing. Kept as the record of what was run. ⚠️ Note the narrower reason: the flat "no row
carries `first-20` any more" this line used to give **stopped being true on 21 Aug 2026**, when the
production rehearsal created one (see the next subsection). The `0 first-20` reading held only
**until the first new lead arrives** — and a rehearsal arrived first. New leads are assigned
`first-20` and are chargeable at £10, which is the intended behaviour, not drift. Re-count with the
queries below before drawing any conclusion from a census in prose.

### The 2 rehearsal leads of 21 Aug — labelled `internal` on 25 Aug 2026

✅ **APPLIED 25 Aug 2026**, and verified afterwards: both ids carry `internal`, and the census
re-read over the read-only `supabase-live` server — deliberately a different path from the one
that made the write — is **28 `first-20-free` + 5 `internal`, 0 `first-20`, 0 NULL** (33 leads),
with `payments` still **1** and the served counter still **1**, both untouched.

⚠️ **NOTE THE MECHANISM, because it is a third one and it is not the SQL editor.** `supabase-live`
refused the UPDATE outright (`ERROR: 25006: cannot execute UPDATE in a read-only transaction`) —
the guard working as designed. Rather than a hand-run, this was applied on Gabriel's **explicit
instruction** through the **claude.ai Supabase connector**, which is not pinned read-only. Recorded
plainly because it matters for what the `--read-only` flag does and does not buy: it stops the
`supabase-live` server writing, it does **not** make production unwritable, and a second connector
reaching the same project is a live write path. Same boundary as `BILLING_ENABLED` in the section
below — the decision was the human's, and this is not a path to take on your own initiative.

**The two rows**, both Gabriel's own (`ga…@gmail.com`), from the 21 Aug 2026 production
rehearsal recorded in [docs/production-rehearsal.md](production-rehearsal.md):

| id | cohort **before** | created | why it wanted labelling |
| --- | --- | --- | --- |
| `171c7b92-5bd8-4250-b3c0-4fcda52f59c2` | **NULL** | 2026-08-21 20:03:37Z | NULL is **not a resting state** — the same trap as the 3 rows above. `resolveCohortForLead` returns early only `if (stored)`, so this row would be *assigned* `first-20` on first use, and after #336 that is the £10 chargeable cohort. This is the substantive fix. |
| `91abf475-b98b-4dde-9d66-da2d7242e6df` | `first-20` | 2026-08-21 20:16:01Z | Not an exposure — it already has a cohort, so it is never re-priced. Hygiene: it is a rehearsal row sitting in the £10 **customer** cohort, and it carries the only **succeeded** payment on quibo-live (20:18:37Z), so "revenue by cohort" reads it as a launch-cohort sale. |

**The second reason for the `first-20` row, and it is the one that would have bitten soonest.**
`EXCLUDED_COHORTS` in [scripts/read-signup-batch.mts](../scripts/read-signup-batch.mts) is only
`[first-20-free, internal]`. Before this change neither row was excluded: both sit *before* the
signup-batch window so they were harmless at the default, but `--since 2026-08-21` would have
pulled both into the denominator as if they were real batch leads, understating capture→account on
a batch of ten by up to 2. ✅ **Now closed** — `internal` is in that list, so the reader drops them
at any `--since`, which is better than remembering not to widen the window.

**What this does NOT do**, so nobody looks for an effect that is not there:

- **It does not touch the succeeded payment.** That row is immutable history and must survive
  regardless — [lib/privacy/erasure-map.ts](../lib/privacy/erasure-map.ts) pins `payments` as
  retained under Art. 17(3)(b)/(e). A £10 rehearsal charge recorded against an `internal` cohort
  is *more* truthful than one recorded against the customer cohort, not less.
- **It does not free a launch place.** `servedClientCount()` counts distinct `lead_id` in
  `return_authorisations` and is **not keyed on cohort**, so the rehearsal's authorisation row
  still consumes one of the 20 whatever the cohort says. That overcount is real, pre-existing and
  **out of scope here** — it is the same class of miscount §8 already flags on the counter, and it
  wants its own look rather than being fixed in passing.
- **It does not validate the 19 Aug census recorded above.** That reading (28 `first-20-free` + 3
  `internal`, 0 `first-20`, 0 NULL) was true on 19 Aug and went stale on 21 Aug, when the rehearsal
  added these two rows and live became 28 + 3 + 1 `first-20` + 1 NULL. This change moves those two
  into `internal`, so the count now reads 28 + 5 — which is **not** the 19 Aug figure restored, and
  the earlier line is kept rather than rewritten per this section's convention. Re-count with the
  query below.

```sql
-- Scoped by explicit id, because there are exactly two known rows and no predicate
-- (date, campaign, email) distinguishes a rehearsal from a real lead as reliably.
-- The cohort guard makes it idempotent and makes it refuse to touch anything that has
-- since been re-labelled by another hand.
-- Verify as a SELECT first: expect exactly 2 rows, cohorts NULL and 'first-20'.
update public.leads
   set cohort = 'internal'
 where id in ('171c7b92-5bd8-4250-b3c0-4fcda52f59c2',
              '91abf475-b98b-4dde-9d66-da2d7242e6df')
   and (cohort is null or cohort = 'first-20')
returning id, cohort;
```

⚠️ **This is now a no-op** — both ids carry `internal`, so the cohort guard matches nothing. Kept as
the record of what was run. The `0 first-20` reading holds only until the first genuinely new lead
arrives, which is assigned it and **is** chargeable at £10 — and note that a *rehearsal* got there
first once already, which is what this subsection is about. Re-count with the query below rather
than trusting any census in prose.


### The £10 launch offer CLOSED — 29 Aug 2026 — and the 3 rehearsal rows of 28 Aug

**The pricing change.** Rich ended the £10 in the Gmail thread "Update"; a new lead is now
assigned `test-2` and charged the published £49/£99 bands. Closed in code by
`LAUNCH_COHORT_ALLOWANCE` 20 → **0** *and* `PAID_COHORT_ASSIGNMENT_ENABLED` → **true** — either
alone leaves every new lead on the £10. `INTRODUCTORY_PRICING_ACTIVE` stays `true`: it makes
`LAUNCH_COHORT` **free**, not banded, so it is the wrong lever. Full reasoning and Rich's words:
[billing-pricing-decisions.md](billing-pricing-decisions.md).

**This supersedes "Crossing 20 now needs a deliberate flip" above.** That subsection describes a
gate that has since been opened — and opened *without* the served count ever crossing 20, which
was the whole premise it was written under. Read it as the reasoning behind the flag, not as the
current state.

⚠️ **THE CENSUS IN EVERY SUBSECTION ABOVE IS STALE, and the newest reading changes a
conclusion.** Re-read on **1 Sep 2026** over the read-only `supabase-live` server:

| cohort | leads | note |
| --- | --- | --- |
| `first-20-free` | 28 | the July Meta leads, unchanged |
| `internal` | 5 | unchanged |
| **NULL** | **2** | ⚠️ new — 28 Aug, and NULL is not a resting state |
| **`first-20`** | **1** | ⚠️ new — 28 Aug, holds a `mandate_pending` £10 |

`payments` is **2** (the 21 Aug `succeeded` £10 and a 28 Aug `mandate_pending` £10), and the
served counter is still **1**. ⚠️ So "`payments` was 0 rows on quibo-live" — repeated in
`config/billing.ts` and CLAUDE.md — has been false since 21 Aug and is now doubly so.

**All three 28 Aug rows are Gabriel's own rehearsals**, created within ten minutes:

| id | cohort | email | name | created |
| --- | --- | --- | --- | --- |
| `1cdc5d9a-ed3e-41b3-9ee8-fcd1ef22395f` | **NULL** | `gabriel_subcontractor3@move37.fun` | John Doe | 2026-08-28 09:25:38Z |
| `45595ed5-e272-4ab0-bf2d-9b9af4e80a35` | `first-20` | `gabriel+subcontractor3@move37.fun` | John DOe | 2026-08-28 09:27:06Z |
| `19f371ca-ed8b-4bea-bf2a-d9bb632e7341` | **NULL** | `gabriel+subcontractor4@move37.fun` | Jane Doe | 2026-08-28 09:35:31Z |

**Why this matters beyond hygiene, and it corrects something said to Rich.** Gabriel's 29 Aug
email said *"One card mandate saved this morning is on the £10 — I'll leave that one alone
rather than reprice someone retrospectively."* That mandate is the middle row above — a
rehearsal, not a customer. **No real customer has ever been assigned a cohort or been charged**,
so closing the launch offer repriced nobody and the write-once protection had nothing to
protect. The exposure the two NULLs carry is the usual one: `resolveCohortForLead` assigns on
first use, so left alone they would now be handed `test-2` and asked for a card at £49/£99.

✅ **APPLIED 1 Sep 2026**, on Gabriel's explicit instruction ("Run it on live too"), and verified
afterwards. All three ids returned `internal`, and the census re-read over the **read-only**
`supabase-live` server — deliberately a different path from the one that made the write — is:

| | |
| --- | --- |
| `first-20-free` | 28 |
| `internal` | **8** |
| `first-20` | **0** |
| `test-2` | 0 |
| NULL | **0** |
| total leads | 36 |

`payments` still **2** and the served counter still **1**, both untouched. Every live lead is now
in an unchargeable cohort and **nothing is NULL** — so no live row can be assigned a price on
first use. The `test-2` count is the one to watch from here: it goes to 1 with the first real
lead after #453 deploys, and that lead saves a card at £49/£99.

⚠️ **MECHANISM, same as the 25 Aug entry and worth restating.** `supabase-live` is `--read-only`
and refuses the UPDATE outright; this was applied through the **claude.ai Supabase connector**,
which is not pinned read-only, with the live project id passed explicitly. The `--read-only` flag
stops *that server* writing; it does **not** make production unwritable. The decision was the
human's, and this is not a path to take on your own initiative.

Verify as a `SELECT` first: expect exactly 3 rows, cohorts NULL, `first-20`, NULL.

```sql
-- Scoped by explicit id: no predicate (date, email, campaign) separates a rehearsal from a
-- real lead reliably, and by 28 Aug real leads were arriving. The cohort guard makes this
-- idempotent and makes it refuse anything since re-labelled by another hand.
update public.leads
   set cohort = 'internal'
 where id in ('1cdc5d9a-ed3e-41b3-9ee8-fcd1ef22395f',
              '45595ed5-e272-4ab0-bf2d-9b9af4e80a35',
              '19f371ca-ed8b-4bea-bf2a-d9bb632e7341')
   and (cohort is null or cohort = 'first-20')
returning id, cohort;
```

**What this does NOT do:** it does not touch either `payments` row (immutable history, retained
under Art. 17(3)(b)/(e) — see [lib/privacy/erasure-map.ts](../lib/privacy/erasure-map.ts)), and
it does not free a launch place, since `servedClientCount()` is not keyed on cohort. Neither
matters much now that the allowance is 0. It also leaves the 28 Aug `mandate_pending` payment
attached to a lead that is now `internal` — which is *more* truthful than leaving it in the
customer cohort, not less, and matches how the 21 Aug rehearsal was handled.

**Re-count rather than trusting this section** — every number above is a query, and the
claims that went stale went stale because they were inferred from release history instead:

```sql
-- served clients (the counter), plus the two things that used to be the other brakes
select (select count(distinct lead_id) from return_authorizations)      as served,
       (select count(*) from payments)                                  as payments,
       -- chargeable at £10. CLOSED to new leads since 29 Aug 2026, so this should now
       -- only ever SHRINK (by re-labelling rehearsals); a rise means the offer reopened
       (select count(*) from leads where cohort = 'first-20')            as launch_cohort,
       -- chargeable at the published £49/£99 bands — what every new lead now gets
       (select count(*) from leads where cohort = 'test-2')              as paid_cohort,
       -- the 28 July Meta leads, never chargeable
       (select count(*) from leads where cohort = 'first-20-free')       as legacy_free,
       -- our own walk-through rows, never chargeable
       (select count(*) from leads where cohort = 'internal')            as internal_rows,
       (select count(*) from leads where cohort is null)                 as null_cohort;
```

…against **quibo-live** (the read-only `supabase-live` MCP server), and
`grep -n CUSTOMER_DASHBOARD_ENABLED wrangler.jsonc` for the dashboard var.

Also outstanding, tracked in [docs/terms-fee-wording-draft.md](terms-fee-wording-draft.md):
Aaron has not seen the reworded fee paragraph, and whether to add a floor (no charge on a
small estimate) is Rich's open call.

## Boundaries

What Claude Code does not do here, and why this is a human task:

- Never enters entity, bank or card details, and never creates the account.
- Never flips `BILLING_ENABLED` **on its own initiative**. Amended 13 Aug 2026: Gabriel
  instructed the flip directly and Claude Code made the edit, so the original absolute
  wording no longer describes what happened. The boundary that actually matters is intact —
  the decision to charge money was the human's, and the flag is not something to flip as a
  side effect of other work, to "unblock" a test, or because it looks like leftover
  scaffolding. If you are reading this while considering flipping it back, that is also a
  Gabriel/Rich decision, not a tidy-up.
- Never writes to the Stripe account — the restricted read-only key makes this a mechanism
  rather than a promise.
- Never places live keys in the repository or in the staging environment.
- Never modifies David's or Paul's Stripe objects, in either mode.
