# Allen Living Stripe Account Go-Live Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Produce an owner-tagged runbook for the manual Stripe steps that turn the shared Allen Living account into one that can take a real payment, and establish from the API whether that account is activated for live payments at all.

**Architecture:** Documentation plus read-only API reads. Three deliverables: a standalone `docs/stripe-go-live.md` runbook, a Stripe section in `docs/deployment.md` that points at it, and a verified live-mode activation verdict logged to the Things task. No application code is modified; no gate is flipped.

**Tech Stack:** Markdown; Stripe MCP server (`@stripe/mcp`) on a restricted read-only live key, with `curl` against `api.stripe.com` as the fallback; `wrangler` for the secret-setting commands the runbook documents (documented, not executed).

**Spec:** [docs/superpowers/specs/2026-08-11-stripe-account-go-live-design.md](../specs/2026-08-11-stripe-account-go-live-design.md)

## Global Constraints

- **This is not a TDD task.** There is no code under change, so there are no unit tests to write. Every task's verification step is a source-traceability check (grep/read the file that makes the claim true) or a real API response. Do not invent tests; do not claim `npm test` validates a documentation change.
- **British English in all prose** — `organise`, `categorise`, `authorise`, `-our` (`behaviour`, `colour`), `licence` (noun) / `license` (verb), `cancelled`. This repo deliberately overrides the American-English default in `~/.claude/CLAUDE.md`. Never respell an external identifier: the `authorization` header, `unauthorized` wire codes, and Stripe's own field names (`charges_enabled`, `details_submitted`) keep their source spelling.
- **Claude never**: enters entity, bank, or card details; creates a Stripe account; flips `BILLING_ENABLED`; writes to Stripe; places live keys in the repository or in the staging environment; modifies David's or Paul's Stripe objects in either mode.
- **The Stripe key is read-only and restricted** (`rk_live_…`). Read-only is the mechanism, not a policy — the same reasoning as `--read-only` on the `supabase-live` MCP server. The account is shared with two other people's businesses.
- **Never paste the key into a shell command.** It goes in the git-ignored `.dev.vars` or `.mcp.json`; `curl` reads it from an environment variable so it never lands in the transcript or shell history.
- **Exact entity facts** (verified in repo copy — `app/privacy/page.tsx:112,115`, `app/terms/page.tsx:69`, `components/site/Footer.tsx:129`): Allen Living Limited, Companies House number **14787139**, ICO registration **ZC177345**. Registered address (from the Things task note, not in repo copy): **C/O ABLM Associates Ltd, Regus Stuart House, St Johns Street, Peterborough PE1 5DD**.
- **Exact URLs** (from `wrangler.jsonc` `routes`): production `https://quibo.co.uk/api/stripe/webhook`, staging `https://staging.quibo.co.uk/api/stripe/webhook`.
- **Exact webhook events:** `payment_intent.succeeded` and `payment_intent.payment_failed`, and nothing else.
- **Branch discipline:** work is already on `worktree-docs+stripe-go-live`, cut from `develop`. Never commit to `develop` or `main` — a PreToolUse hook blocks it. The PR title is the squashed commit message and must be a Conventional Commit.

---

### Task 1: The runbook document

**Files:**
- Create: `docs/stripe-go-live.md`

**Interfaces:**
- Consumes: nothing.
- Produces: the file `docs/stripe-go-live.md`, containing a top-level `## Status` section that Task 3 rewrites in place, and section headings `## 1.` through `## 8.` that Task 2 links to by name.

**Why the status section is not a placeholder:** it states a true fact as of the writing date — that live-mode activation has not been verified — and names the check that will settle it. If this branch merges before the restricted key exists, the document is still honest. Task 3 replaces it with the verdict.

- [ ] **Step 1: Create `docs/stripe-go-live.md` with this exact content**

````markdown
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

Run the check in [§0](#0-verify-live-mode-activation-first) and record the verdict here
before actioning §2–§5.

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
````

- [ ] **Step 2: Verify every factual claim against its source**

Each command must produce the quoted value. Do not proceed on a mismatch — correct the runbook.

```sh
# Entity facts
grep -n "14787139\|ZC177345" app/privacy/page.tsx
# Webhook events — expect exactly these two cases and no others
grep -n "case \"" app/api/stripe/webhook/route.ts
# The comment that rules out a setup_intent webhook
grep -n "setup_intent webhook" lib/billing/charge.ts
# URLs
grep -n "pattern" wrangler.jsonc
# The production publishable-key claim: expect NO match inside the production vars block
grep -n "STRIPE_PUBLISHABLE_KEY" wrangler.jsonc
# The gate's current value
grep -n "BILLING_ENABLED\|QUIBO_FEE_AMOUNT" config/billing.ts
```

Expected: `case "payment_intent.succeeded"` and `case "payment_intent.payment_failed"` only; `STRIPE_PUBLISHABLE_KEY` appearing in the general comment (line ~32) and in the **preview** vars as `pk_test_REPLACE_ME`, but **not** in the production vars block; `BILLING_ENABLED = false`.

- [ ] **Step 3: Check the relative links resolve**

`docs/stripe-go-live.md` sits in `docs/`, so `../config/billing.ts` and `../app/api/stripe/webhook/route.ts` reach the repo root, and `superpowers/specs/...` stays inside `docs/`.

```sh
ls docs/../config/billing.ts docs/../app/api/stripe/webhook/route.ts docs/../lib/billing/charge.ts
ls docs/superpowers/specs/2026-08-11-stripe-account-go-live-design.md
```

Expected: all four paths exist.

- [ ] **Step 4: Commit**

```bash
git add docs/stripe-go-live.md
git commit -m "docs(billing): runbook for the manual Allen Living Stripe setup"
```

---

### Task 2: The `docs/deployment.md` Stripe section

**Files:**
- Modify: `docs/deployment.md` — insert a new `## Billing (Stripe)` section immediately before the existing `## WhatsApp / SMS inbox (Twilio)` section (currently at line 198)

**Interfaces:**
- Consumes: `docs/stripe-go-live.md` from Task 1 — this section links to it and must not duplicate its content.
- Produces: nothing later tasks depend on.

**Why here:** the Twilio section already establishes the shape — env vars, then "Pointing the webhook (console or CLI)". Stripe is the same problem and belongs beside it, not buried. `docs/deployment.md` currently contains **zero** Stripe content; `wrangler.jsonc` lines 34–43 carry the `secret put` commands but say nothing about the webhook URL or events, and a human following a runbook will not read a config file's comments.

- [ ] **Step 1: Insert this exact section before `## WhatsApp / SMS inbox (Twilio)`**

````markdown
## Billing (Stripe)

Billing is **built and dark** — `BILLING_ENABLED` in [config/billing.ts](../config/billing.ts)
is `false`, so no mandate is created and no card is charged in any environment. The manual
account, entity and payout work is a separate, owner-tagged runbook:
**[docs/stripe-go-live.md](stripe-go-live.md)**. Do not go looking for the entity steps here.

Three environment variables, per environment:

| Variable | Kind | Production (`quibo.co.uk`) | Staging (`staging.quibo.co.uk`) |
| --- | --- | --- | --- |
| `STRIPE_SECRET_KEY` | **secret** | `sk_live_…` | `sk_test_…` |
| `STRIPE_WEBHOOK_SECRET` | **secret** | `whsec_…` from the live endpoint | `whsec_…` from the test endpoint |
| `STRIPE_PUBLISHABLE_KEY` | non-secret `var` in `wrangler.jsonc` | `pk_live_…` | `pk_test_…` |

Secrets are set per environment, **in a real terminal** — with no TTY, `wrangler secret put`
uploads an empty string and still reports success:

```sh
npx wrangler secret put STRIPE_SECRET_KEY     --env production   # or --env preview
npx wrangler secret put STRIPE_WEBHOOK_SECRET --env production   # or --env preview
```

`STRIPE_PUBLISHABLE_KEY` is not a secret because it is safe in the browser; it is still set
per environment rather than as a `NEXT_PUBLIC_` build-time var, because this app reads env at
runtime on the Worker. It reaches the client through the setup-intent route's response.

Absent keys are not an error state: `getStripe()` returns `null` when `STRIPE_SECRET_KEY` is
unset, and the webhook route answers 503, mirroring `SUPABASE_SERVICE_ROLE_KEY`.

### Pointing the webhook

| Environment | Endpoint URL | Stripe mode |
| --- | --- | --- |
| Production | `https://quibo.co.uk/api/stripe/webhook` | **live** |
| Staging | `https://staging.quibo.co.uk/api/stripe/webhook` | **test** |

Subscribe each endpoint to **`payment_intent.succeeded`** and
**`payment_intent.payment_failed`** only — that is exactly what
[app/api/stripe/webhook/route.ts](../app/api/stripe/webhook/route.ts) handles; every other
event type is acknowledged with a 200 and dropped. A `setup_intent` webhook is deliberately
not needed: [lib/billing/charge.ts](../lib/billing/charge.ts) retrieves the payment method
from the SetupIntent directly.

Signature verification uses `constructEventAsync` with a SubtleCrypto provider — required on
the Workers runtime, where the synchronous `constructEvent` throws — and reads the raw body
verbatim, so anything that re-parses the request body breaks it.

The Stripe account is **shared** with two other businesses, so name our endpoint
`quibo-production` (or `quibo-staging`) rather than accepting a default.
````

- [ ] **Step 2: Verify the section's claims and its placement**

```sh
# Section landed in the right place, before the Twilio section
grep -n "^## " docs/deployment.md
# The 503-when-unconfigured claim
grep -n "503\|Not configured" app/api/stripe/webhook/route.ts
# The getStripe() null claim
grep -n "return null\|STRIPE_SECRET_KEY" lib/stripe/server.ts
# The link target exists and resolves from docs/
ls docs/stripe-go-live.md
```

Expected: `## Billing (Stripe)` appears immediately before `## WhatsApp / SMS inbox (Twilio)`; the webhook route returns 503 with "Not configured."; `lib/stripe/server.ts` returns `null` when the key is absent.

- [ ] **Step 3: Commit**

```bash
git add docs/deployment.md
git commit -m "docs(deployment): document the Stripe env keys and webhook endpoints"
```

---

### Task 3: Run the activation check and record the verdict

**BLOCKED** until Gabriel mints the restricted read-only `rk_live_…` key, adds the `stripe` server to `.mcp.json`, and the session reconnects so the tools load. Tasks 1 and 2 do not depend on it.

**Files:**
- Modify: `docs/stripe-go-live.md` — replace the `## Status` section written in Task 1

**Interfaces:**
- Consumes: `docs/stripe-go-live.md` §0 from Task 1, which defines the three reads.
- Produces: the verdict string that Task 4 logs to Things — one of `fully activated`, `activated with outstanding requirements`, or `not activated`.

- [ ] **Step 1: Read the account object**

Use the Stripe MCP's account-retrieval tool. If it has none, or the restricted key 403s, fall back to `curl` with the key in an environment variable — never inline:

```sh
curl -s https://api.stripe.com/v1/account -H "Authorization: Bearer $STRIPE_READONLY_KEY"
```

Record verbatim: `charges_enabled`, `payouts_enabled`, `details_submitted`,
`requirements.currently_due`, `requirements.past_due`, `requirements.disabled_reason`,
`default_currency`, `business_profile.name`, `settings.dashboard.display_name`.

- [ ] **Step 2: Read the live webhook endpoints and the most recent charge**

```sh
curl -s "https://api.stripe.com/v1/webhook_endpoints?limit=10" -H "Authorization: Bearer $STRIPE_READONLY_KEY"
curl -s "https://api.stripe.com/v1/charges?limit=1" -H "Authorization: Bearer $STRIPE_READONLY_KEY"
```

An empty `data` array on charges is the fact that settles "no real payment has ever been taken on this account". Note any endpoint belonging to David or Paul; **do not modify any of them**.

- [ ] **Step 3: Replace the `## Status` section with the verdict**

Write what the API returned, not a paraphrase — the field values, the date, and the owner of whatever remains. Keep the paragraph explaining why the question was open (the sandbox finding), because that is what stops it being re-assumed. Then, for the verdict that came back:

- *Fully activated* — state that §2 and §3 need no action, and that §4–§5 are now unblocked.
- *Activated with outstanding requirements* — list `requirements.currently_due` verbatim, assign it to Rich, and state that §4–§5 can proceed in parallel.
- *Not activated* — state plainly that this is the blocker behind the September plan, that it is Rich's to action via §2 and §3, and that §4–§5 cannot complete until it clears.

- [ ] **Step 4: Verify the runbook no longer claims the state is unverified**

```sh
grep -n "NOT YET VERIFIED" docs/stripe-go-live.md
```

Expected: no matches.

- [ ] **Step 5: Commit**

```bash
git add docs/stripe-go-live.md
git commit -m "docs(billing): record the verified live-mode state of the Allen Living account"
```

---

### Task 4: Log the verdict to Things and open the PR

**Files:**
- No repository files. This task updates the Things task and ships the branch.

**Interfaces:**
- Consumes: the verdict from Task 3 (or, if Task 3 is still blocked, the fact that it is blocked and why).
- Produces: nothing.

**Decision point:** if Task 3 is still blocked when Tasks 1–2 are done, **ship anyway**. The runbook is honest in that state — its `## Status` section says the activation state is unverified and names the check. Tasks 3 and 4 then become a follow-up on the same Things task. Do not hold a finished runbook hostage to a key that has not been minted.

- [ ] **Step 1: Read the Things task in full before writing to it**

```
mcp__things__search_todos with query "Complete manual Stripe account setup", full: true
```

Task UUID is `BMi368ePYRdhW7pMWWyiqb`.

> ⚠️ **`notes` replaces rather than appends.** Writing a new note without merging destroys the existing log — and that log is the record of what Rich said and when. Read with `full: true`, append your entry to the existing text, and write the whole merged body back. If the body still carries a truncation sentinel, the write is refused; re-read with `full: true` first.

- [ ] **Step 2: Append a dated log entry to the existing notes**

Under the existing `## Log`, append an entry dated `2026-08-11` covering: the verdict with its field values (or that the check is blocked on the key); that `docs/stripe-go-live.md` now holds the owner-tagged steps; which steps are Rich's; that saved card mandates cannot move to the fresh Ltd; and that the `BILLING_ENABLED` flip remains blocked on pricing (`59Pt8Dsbc11uFj22E7APqt`).

- [ ] **Step 3: Run the pre-PR checks**

No application code changed, so these confirm nothing was broken rather than validating the change:

```sh
npm test
npm run typecheck
npm run lint
```

If a `useContext` null cascade appears in the component tests, suspect a leftover worktree under `.claude/worktrees/` contributing a second copy of the suite rather than a real failure.

- [ ] **Step 4: Push and open the PR**

```bash
git push -u origin worktree-docs+stripe-go-live
gh pr create --base develop \
  --title "docs(billing): runbook for the manual Allen Living Stripe account setup" \
  --body "..."
```

The title is a Conventional Commit because the repo squash-merges and the PR title becomes the single commit on `develop`. The body should state what is verified, what is still owned by Rich, and that no gate was flipped.

---

## Self-Review

**Spec coverage.** Spec Part 1 (activation check) → Task 3, with its definition also written into the runbook's §0 so the check survives independently of this plan. Part 2 (`docs/stripe-go-live.md`, §1–§8) → Task 1. Part 3 (deployment.md section, Things log) → Tasks 2 and 4. Boundaries → the Global Constraints block and the runbook's own Boundaries section. Verification table → the per-task grep steps. Out-of-scope items (test-mode rail proving, mounting the charge flow, the refund guarantee) get no task, correctly.

**Placeholders.** None. The runbook's `## Status` section is a true dated statement plus a named check, and Task 3 replaces it. The `rk_live_…` and `whsec_…` forms are redactions of real credentials, not unfilled blanks. The `--body "..."` in Task 4 Step 4 is the one exception and is described in the sentence beneath it, because its content depends on Task 3's verdict.

**Type and name consistency.** `docs/stripe-go-live.md` is the filename throughout. Section numbering `§0`–`§8` matches between the runbook, Task 2's link text and the Things log entry. `quibo-production` is the endpoint name in both Task 1 §5 and Task 2. The event pair is identical in the runbook, the deployment section and the Global Constraints. Environment names are `production` and `preview` for wrangler, `production` and `staging` for prose, matching the repo's existing split.

**One thing this plan deliberately does not do:** no step flips `BILLING_ENABLED`, adds a live key, or registers a webhook endpoint. Those are Gabriel's and Rich's actions, performed by following the runbook — the plan's job is to produce the runbook and the verdict, not to perform them.
