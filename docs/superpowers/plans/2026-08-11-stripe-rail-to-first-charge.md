# Stripe: from built-but-dark to the first real charge — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use
> checkbox (`- [ ]`) syntax for tracking.

**Goal:** take the billing surface from "built, unmounted, no keys anywhere" to a first real
charge on the live Allen Living account, without ever charging the free First-20 and without
charging anyone on terms we have not published.

**Architecture:** the code already exists — mandate (`SetupIntent`) → saved card → off-session
`PaymentIntent` at filing → webhook reconciliation. Nothing here rebuilds it. The work is
(a) wiring keys and *proving* the rail against a real Stripe account in test mode, (b) making
the price a function of the claim rather than a constant, (c) resolving three contradictory
statements about what we charge and when, and only then (d) mounting it.

**Tech Stack:** Stripe Node SDK pinned to `2026-06-24.dahlia` with `createFetchHttpClient()`
and `createSubtleCryptoProvider()` (Workers has no Node `http`), Cloudflare Workers via
OpenNext, Supabase `payments` table via service-role, Vitest, Stripe CLI for webhook replay.

## Global Constraints

- **The free First-20 cohort must NEVER be charged.** Every path stays double-gated by
  `BILLING_ENABLED` **and** `isBillingEligible(cohort)`. Do not weaken, bypass, or
  env-override either gate to make a test pass.
- **Live keys never enter the repository, and never enter the staging environment.** Test keys
  (`sk_test_` / `pk_test_`) for staging and local; live keys (`sk_live_`) on production only,
  set via `wrangler secret put` **in a real terminal**.
- **The Stripe account is shared** with GPSRmate (David) and Florri (Paul) and has taken live
  charges. Never edit an object we did not create, in either mode. Namespace everything we add
  (`quibo-production`, `quibo-staging`).
- **Only Gabriel flips `BILLING_ENABLED`.** Claude never does, and no task below includes it.
- **British English** in all authored prose, comments, commits and identifiers. External
  identifiers keep their source spelling (`statement_descriptor_suffix`, `authorization`).
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before every commit;
  `npm run build` before every PR. In a fresh worktree, run `npm ci` first or the build fails
  with Turbopack's "couldn't find next/package.json".
- Charge amounts are **integer pence**. Never a float, never a percentage of the refund.

---

## Read this before starting: what is actually blocking

The Stripe plumbing is the *easy* part and is nearly done. Three statements about our fee are
live in the product right now and **no two of them agree**:

| Where | What it says | Status |
| --- | --- | --- |
| [app/terms/page.tsx:102](../../../app/terms/page.tsx) §3, and §6 at [:161](../../../app/terms/page.tsx) | *"You are only charged the flat fee once HMRC has confirmed a refund and that refund is greater than the fee"*, and in bold: *"We never charge a card before those conditions are met."* | **Published. This is a contract with the customer.** |
| [lib/billing/charge.ts](../../../lib/billing/charge.ts) | Charges **at filing**. Takes no refund-confirmation input; nothing in the codebase can tell whether HMRC has paid. | Built, unmounted |
| [app/page.tsx:92](../../../app/page.tsx) | *"£99 for the last two years or £299 for the full four… It's no-win, no-fee"* | Published |
| Rich, 9 Jul (Things `59Pt8Dsbc11uFj22E7APqt`) | Flat fee **with a refund guarantee** — explicitly *"rules out no-win-no-fee"* | Decided |
| Rich, 11 Aug 14:32 | £49 under a £999 claim, £99 at or over; first 20 pay £10 | Decided, not built |

Two consequences that dictate the order of this plan:

1. **Mounting the charge as built would take money on terms we have not published.** Terms §6
   promises no card is charged before HMRC confirms a refund; the code charges at filing. One
   of the two has to move. That is not a Stripe task and not Claude's call — see **T0**.
2. **A claim-size band contradicts Terms §2** as written: *"It is the same amount whatever the
   size of your refund."* A two-band price is still not a percentage, so the *spirit* survives,
   but that sentence becomes untrue the day banding ships and must be reworded with it.

Everything in T1–T4 (keys, proof, webhook) is safe to do now and is blocked by none of this.
T5 onwards needs T0 answered.

---

## Who does what

| | Task | Owner |
| --- | --- | --- |
| T0 | Settle the charge trigger, the cohort, and the copy | **Rich** (+ Aaron on wording) |
| T1 | Test keys into `.dev.vars` | **Gabriel** |
| T2 | Split the Stripe transport out from behind the gate | Claude |
| T3 | `npm run probe:stripe` — prove the rail end to end | Claude, run by **Gabriel** |
| T4 | Prove webhook signature verification on the Workers runtime | **Gabriel** |
| T5 | Price bands + charge the amount that was authorised | Claude |
| T6 | Mount the mandate form in a cohort-aware flow | Claude |
| T7 | Live keys + the `quibo-production` webhook endpoint | **Gabriel** |
| T8 | Flip `BILLING_ENABLED` | **Gabriel** |

Maps onto the six points as: T1–T4 = point 1, T5 = point 2, T0 = point 3, T6 = point 4,
T7 = point 5, T8 = point 6.

---

### T0: Settle the trigger, the cohort, and the copy — Rich

Not code. Nothing downstream of T4 is safe to build until these are answered, and each one
changes what gets built rather than just what gets configured.

- [ ] **Q1 — When does the card get charged?** Terms §6 says only after HMRC confirms a refund
      that exceeds the fee. The built code charges at filing. Either
      **(a)** we keep the promise, and the charge needs a refund-confirmation trigger — which
      is the refund-detection mechanic already logged as the expensive half of
      `59Pt8Dsbc11uFj22E7APqt` (we are not agents, so HMRC tells us nothing; the subbie must
      prove it by uploading the HMRC letter or staying on the bank feed); or
      **(b)** we charge at filing, and Terms §3 and §6 plus the homepage no-win-no-fee line
      must be rewritten before a single card is charged.
      **(b) is far cheaper and matches Rich's 9 Jul decision** ("rules out no-win-no-fee"), but
      it is a change to published customer-facing terms, so it needs his explicit sign-off and
      Aaron's on the wording.

- [ ] **Q2 — Is "first 20 pay £10" the same 20 people as the free First-20?**
      `config/billing.ts` states as hard safety rule #1 that the First-20 cohort must never be
      charged; those 19 leads were promised a free check in exchange for a video testimonial.
      If Rich means the first 20 *paying* customers, that is a different cohort and needs its
      own tag — do not reuse `first-20`.

- [ ] **Q3 — the "usually £99" wording.** Already raised with him and awaiting a preference. A
      "usually"/"was" price must be one actually charged for a reasonable period and we have
      never sold at £99. Copy only, no code.

- [ ] **Q4 — does the other-three-years uplift sit on top of the band?** Not urgent —
      four-years-back is not built — but note `app/page.tsx:92` already advertises
      "£99 for the last two years or £299 for the full four", which is a third pricing shape
      and will contradict the band on the day it ships.

**Verification:** answers recorded in the Things log on `59Pt8Dsbc11uFj22E7APqt`, and any Terms
change opened as its own PR reviewed by Aaron before T6.

---

### T1: Test keys into `.dev.vars` — Gabriel

**Files:** `.dev.vars` (git-ignored, main checkout only — it does **not** propagate to worktrees)

- [ ] **Step 1: Switch the Stripe dashboard to test mode.** Top-left toggle. Confirm the URL
      shows the sandbox and that the account is still `Allen Living Limited` — David's and
      Paul's products live here too, so read-only discipline applies in test mode as well.

- [ ] **Step 2: Copy the test keys.** Developers → API keys. Take the **secret** key
      (`sk_test_…`) and the **publishable** key (`pk_test_…`). These are per-account, not
      per-product; you are not creating anything.

- [ ] **Step 3: Append to `.dev.vars`** in the main checkout, next to the existing
      `STRIPE_READONLY_KEY`:

```sh
# Stripe TEST mode (Allen Living account, sandbox). Local + probe only.
# Never the live keys — those go to the production Worker via `wrangler secret put`.
STRIPE_SECRET_KEY=sk_test_...
STRIPE_PUBLISHABLE_KEY=pk_test_...
```

- [ ] **Step 4: Verify without printing the values.** `readEnv` treats empty as unset, so a
      truncated paste reads as "billing unconfigured" rather than failing loudly:

```sh
grep -c '^STRIPE_SECRET_KEY=sk_test_' .dev.vars                # expect 1
grep -c '^STRIPE_PUBLISHABLE_KEY=pk_test_' .dev.vars           # expect 1
awk -F= '/^STRIPE_SECRET_KEY=/{print length($2)}' .dev.vars     # compare against the
                                                                # dashboard; must not be 0
```

**Do not** set these on staging yet. Staging's `STRIPE_PUBLISHABLE_KEY` is still
`pk_test_REPLACE_ME` in `wrangler.jsonc`; that is fixed in T3's commit once the keys are known
to work, so we never push a config referencing a key we have not exercised.

---

### T2: Split the Stripe transport out from behind the gate — Claude

**Why this exists.** `createMandate` and `chargeFilingFee` both call `isBillingEligible` on
their *first line*, so nothing can exercise the real Stripe calls while `BILLING_ENABLED` is
`false` — and it must stay `false`. A probe that duplicates the Stripe calls would prove
Stripe works, not that *our* code works, which is worthless. The repo has already solved this
shape once: [lib/bank-feed/plaid-transport.ts](../../../lib/bank-feed/plaid-transport.ts) holds
the ungated request construction and `provider.ts` holds the `BANK_FEED_ENABLED` gate above it,
which is exactly why `probe:plaid` can import the shipping modules. Mirror that.

**Files:**
- Create: `lib/billing/stripe-transport.ts`
- Modify: `lib/billing/mandate.ts`, `lib/billing/charge.ts` (gate + persistence stay put)
- Test: `lib/billing/stripe-transport.test.ts`

**Interfaces:**
- Produces:
  - `createCustomerAndSetupIntent(stripe, { email, leadId, cohort }): Promise<{ customerId: string; setupIntentId: string; clientSecret: string | null }>`
  - `resolveSetupIntentPaymentMethod(stripe, setupIntentId): Promise<string | null>`
  - `createOffSessionPaymentIntent(stripe, { customerId, paymentMethodId, amountPence, currency, idempotencyKey, metadata }): Promise<Stripe.PaymentIntent>`
- Consumes: `getStripe()` from `lib/stripe/server.ts` — the transport takes the client as an
  argument rather than calling `getStripe()` itself, so a test can pass a stub.

- [ ] **Step 1: Write the failing test** — that the transport passes the suffix and the
      idempotency key through, since those are the two details a refactor would silently drop:

```ts
it("sends the statement descriptor suffix and a stable idempotency key", async () => {
  const stripe = { paymentIntents: { create: vi.fn().mockResolvedValue({ id: "pi_1" }) } };
  await createOffSessionPaymentIntent(stripe as never, {
    customerId: "cus_1", paymentMethodId: "pm_1", amountPence: 9900,
    currency: "gbp", idempotencyKey: "filing-fee-pay_1", metadata: {},
  });
  const [params, opts] = stripe.paymentIntents.create.mock.calls[0];
  expect(params.statement_descriptor_suffix).toBe("QUIBO");
  expect(params.off_session).toBe(true);
  expect(params.confirm).toBe(true);
  expect(opts.idempotencyKey).toBe("filing-fee-pay_1");
});
```

- [ ] **Step 2: Run it and watch it fail** — `npx vitest run lib/billing/stripe-transport.test.ts`,
      expect "Cannot find module". (The PostToolUse quality hook typechecks every `.ts` edit, so
      it will flag the missing module too — that hook error *is* the red step.)

- [ ] **Step 3: Move the Stripe calls, unchanged, into the transport.** Pure extraction: no
      behaviour change, no new error handling. `chargeFilingFee` keeps its `StripeCardError`
      handling, its store writes and its gate; only the three `stripe.*` calls move.

- [ ] **Step 4: Green** — `npm test` (1735+ tests must all still pass; `charge.test.ts` proves
      the extraction preserved behaviour), `npm run typecheck`, `npm run lint`.

- [ ] **Step 5: Commit** — `refactor(billing): extract the Stripe transport so it can be probed`

---

### T3: `npm run probe:stripe` — prove the rail end to end — Claude writes, Gabriel runs

**Files:**
- Create: `scripts/stripe-test-probe.mts`
- Modify: `package.json` (add `"probe:stripe": "tsx scripts/stripe-test-probe.mts"`),
  `wrangler.jsonc` (replace `pk_test_REPLACE_ME` with the real `pk_test_`), `CLAUDE.md`
  (Essential Commands), `docs/deployment.md`

Follow `scripts/plaid-sandbox-probe.mts` exactly in shape: read `.dev.vars` directly, import
the shipping transport, print a single `STRIPE RAIL: PROVEN` on success, exit non-zero on any
failure. It must **not** be able to enable billing.

- [ ] **Step 1: The probe sequence.** Each step is one thing that could break in production:

```
1. createCustomerAndSetupIntent()               → cus_…, seti_…, client_secret present
2. confirm the SetupIntent with pm_card_visa    → succeeded, payment_method attached
3. resolveSetupIntentPaymentMethod()            → returns the pm_… (this is the step that
                                                   lets us skip a setup_intent webhook)
4. createOffSessionPaymentIntent(1_00 pence)    → succeeded  (charge £1, not £99)
5. re-run step 4 with the SAME idempotency key  → the SAME pi_… id, not a second charge
6. retrieve the charge, read the statement      → descriptor is "MOVE37 QUIBO"
   descriptor off it
7. stripe.paymentIntents.cancel / refund        → leave no dangling test charge
```

  Step 5 is the one worth the whole script: idempotency is asserted in a unit test with a mock
  today, and only a real API call proves Stripe honours the key. Step 6 confirms the descriptor
  work from PR #243 against a real account rather than against our assumption about how the
  prefix composes.

- [ ] **Step 2: Confirm the card server-side.** Use Stripe's test payment method tokens
      (`pm_card_visa`) so the probe needs no browser:
      `stripe.setupIntents.confirm(id, { payment_method: "pm_card_visa" })`. Add
      `pm_card_chargeDeclinedInsufficientFunds` as a second pass to prove `chargeFilingFee`
      returns `failed` rather than throwing.

- [ ] **Step 3: Run it** — `npm run probe:stripe`. Expected: `STRIPE RAIL: PROVEN`.

- [ ] **Step 4: Check the ledger.** In the Stripe dashboard (test mode), the payment should
      appear with the descriptor from step 6 and **exactly one** PaymentIntent for the two
      identical calls in step 5.

- [ ] **Step 5: Commit** — `test(billing): prove the Stripe rail against the test account`

---

### T4: Prove webhook verification on the Workers runtime — Gabriel

This is the single highest-risk untested line in the billing code: `constructEventAsync` with
`createSubtleCryptoProvider()` is a Workers-specific workaround, and a signature failure means
every charge outcome silently never reconciles. It has never run against a real signed event.

Prove it **locally against the Workers runtime**, not on staging — `BILLING_ENABLED` is a code
constant, so testing on staging would mean merging a flipped gate to `develop`, and that flip
would then ride into the next release to `main`. Do not do that.

- [ ] **Step 1: Install the Stripe CLI** — `brew install stripe/stripe-cli/stripe`, then
      `stripe login` (test mode).

- [ ] **Step 2: Run the app on the Workers runtime** — `npm run preview`. Note the port it
      prints (wrangler's default is 8787); `npm run dev` is **not** a valid substitute here,
      because Node's crypto would mask the exact SubtleCrypto problem this test exists to find.

- [ ] **Step 3: Forward events** — `stripe listen --forward-to http://localhost:8787/api/stripe/webhook`.
      It prints a `whsec_…`. **That secret is specific to the CLI listener** and is not the
      dashboard endpoint's secret — put it in `.dev.vars` as `STRIPE_WEBHOOK_SECRET` and
      restart `npm run preview`.

- [ ] **Step 4: Generate a *real* event** — with `stripe listen` running, run
      `npm run probe:stripe` in a second terminal. Use the probe rather than
      `stripe trigger payment_intent.succeeded`: a triggered event carries a synthetic
      PaymentIntent id that matches no row, so `updateChargeStatus` finds nothing and you learn
      only that the signature verified. The probe's own PaymentIntent exercises the whole path.

- [ ] **Step 5: Confirm both halves.** `stripe listen` shows `200`, and the `payments` row for
      the probe's PaymentIntent reads `succeeded`. A `400 Bad signature` here means the
      SubtleCrypto path is broken and T7 must not proceed.

---

### T5: Price bands, and charge the amount that was authorised — Claude

**Blocked on:** T0 Q2 (which cohort gets £10).

**There is a real defect to fix here, not just a constant to replace.** `createMandate`
persists `amountPence` on the payment row at mandate time, but `chargeFilingFee` charges
`QUIBO_FEE_AMOUNT` **read fresh from config** and never looks at `record.amountPence`
([charge.ts:98](../../../lib/billing/charge.ts)). With one flat constant those are always the
same number, so it is invisible today. The moment the price varies — by band or by cohort —
the customer is charged something other than the amount they authorised, and a later change to
the config constant would silently re-price mandates already signed. Charge the record.

**Files:**
- Modify: `config/billing.ts`, `lib/billing/mandate.ts`, `lib/billing/charge.ts`,
  `app/api/billing/setup-intent/route.ts`, `components/billing/CardMandateForm.tsx`
- Test: `config/billing.test.ts`, `lib/billing/charge.test.ts`

- [ ] **Step 1: Write the failing tests** — the band boundary, and the authorised-amount rule:

```ts
// config/billing.test.ts — the boundary Rich moved to £999 on 11 Aug.
it("charges the lower band below £999 and the higher band at £999 and over", () => {
  expect(feeForClaimPence(99_899)).toBe(4_900); // £998.99 claim → £49
  expect(feeForClaimPence(99_900)).toBe(9_900); // £999.00 claim → £99
  expect(feeForClaimPence(500_000)).toBe(9_900);
});

// lib/billing/charge.test.ts — the defect above.
it("charges the amount authorised at mandate time, not the current config value", async () => {
  h.store.get.mockResolvedValue({ ...record, amountPence: 1_000 }); // £10 mandate
  await chargeFilingFee({ paymentId: "pay_1", cohort: "test-2" });
  const [params] = h.stripeMock.paymentIntents.create.mock.calls[0];
  expect(params.amount).toBe(1_000); // NOT QUIBO_FEE_AMOUNT
});
```

- [ ] **Step 2: Run them and watch them fail** — the first with "feeForClaimPence is not a
      function", the second with `expected 1000, received 9900`. That second failure *is* the
      defect; note the received value in the commit message.

- [ ] **Step 3: Add the band to `config/billing.ts`.** Keep `QUIBO_FEE_AMOUNT` as the
      advertised reference price (`app/page.tsx`, `TrustStrip`, metadata all cite £99) and add
      the band beside it, with the boundary's provenance in the comment so nobody "tidies" it
      back to £2,000:

```ts
/**
 * Fee bands keyed to the size of the claim, in pence. NOT a percentage — Rich
 * rejected that explicitly (it reads as contingent-fee work, which we must stay
 * clear of since we are not agents). Boundary moved from £2,000 to £999 by Rich on
 * 11 Aug 2026 in response to the break-even figures: at £8.87 per lead, a £49 fee
 * needs ~18% lead-to-filed conversion against 4.3% measured.
 *
 * Highest band first — feeForClaimPence returns the first match.
 */
const FEE_BANDS = [
  { minClaimPence: 99_900, feePence: 9_900 },
  { minClaimPence: 0, feePence: 4_900 },
] as const;

/** The fee for a claim of this size, in pence. Claim size is the ESTIMATED refund. */
export function feeForClaimPence(claimPence: number): number { /* … */ }
```

- [ ] **Step 4: Thread the claim through the mandate.** `CreateMandateInput` gains
      `claimPence: number`; `createMandate` persists `amountPence: feeForClaimPence(claimPence)`;
      the setup-intent route requires it and returns the resolved `amountPence` so the form can
      display the real figure instead of importing the constant.

- [ ] **Step 5: Charge the record.** In `chargeFilingFee`, replace `amount: QUIBO_FEE_AMOUNT`
      with `record.amountPence`, and return `{ status: "failed" }` when it is null — an
      unpriced mandate must not fall back to a default. Update the module comment, which
      currently says it charges `QUIBO_FEE_AMOUNT`.

- [ ] **Step 6: Fix the form's copy.** `CardMandateForm` currently renders
      `formatGBP(QUIBO_FEE_AMOUNT / 100)` in two places including the mandate authorisation
      sentence — the one place where showing a figure other than the one to be charged is worst.
      Use the `amountPence` from the route response.

- [ ] **Step 7: Green, then commit** — `fix(billing): charge the fee that was authorised, and band it by claim size`

---

### T6: Mount the mandate form in a cohort-aware flow — Claude

**T0 Q1 and Q2 are ANSWERED** (Rich, 12 Aug 2026 — see `docs/terms-fee-wording-draft.md`).
The trigger is handover of the generated return; £10 is a review discount on a cohort that
is **not** the free First-20. What remains blocking is the Terms rewrite reaching the live
pages, because until it does the site still promises a trigger we do not honour.

- [ ] **Step 0 (NEW, from Rich's refund policy): record the download of the return.**
      He decided *"they can cancel for refund anytime before they open the file for HMRC"*.
      An *open* is not observable — a **download** is, and nothing tracks it today
      (`return_declarations` has no such column; every download-tracking path in the repo is
      admin-side and audit-gated). Without this event there is no way to tell whether a
      refund request is inside the policy, so it is part of the mount, not a follow-up.
      Refunds themselves stay **manual in the Stripe dashboard** at 20 × £10 — do not build a
      refund route yet.
- [x] **Step 1 — DONE, and it was not a "confirm": the cohort did not exist.** `leads` had no
      cohort column at all, and both billing routes read the cohort **from the request body** —
      so a caller naming `"test-2"` for a First-20 lead would have passed the gate the whole
      First-20 promise rests on. Now `leads.cohort` (nullable, no default), resolved
      server-side via `LeadStore.cohortFor(leadId)` in `createMandate` and read from
      `record.cohort` in `chargeFilingFee`. Neither accepts a cohort argument any more.
- [ ] **Step 1b:** Decide what actually WRITES `cohort = 'test-2'`. Nothing does yet, on
      purpose — so no lead is chargeable today even with the flag on. This is the remaining
      decision before a mount can charge anyone.
- [ ] **Step 2:** Render `CardMandateForm` only when `isBillingEligible(cohort)` passes, passing
      the estimated refund as `claimPence`.
- [ ] **Step 3:** Write the test that matters most — that a `first-20` lead reaches no mandate
      and no charge, asserted at the route level, not just the helper.
- [ ] **Step 4:** Remove the "BUILT BUT NOT MOUNTED" banner from `CardMandateForm.tsx` and the
      matching line in `.claude/rules/billing.md` **in the same commit** as the mount. That
      pairing is not optional: CLAUDE.md's first gotcha is a "not mounted" claim that stayed
      after wiring and misled every later reader.

---

### T7: Live keys and the production webhook — Gabriel

Only after T3 and T4 both pass. Full detail, including the empty-secret trap and the
propagation delay, is in [docs/stripe-go-live.md](../../stripe-go-live.md) §4–§5 — follow it
there rather than duplicating it here.

- [ ] Mint a **restricted** live secret key, write-scoped to Customers, SetupIntents and
      PaymentIntents only — not the read-only key used for the activation check, and not a
      full-access `sk_live_`. On a shared account holding two other businesses' revenue, the
      narrow scope is the mechanism, not the intention.
- [ ] `npx wrangler secret put STRIPE_SECRET_KEY --env production` **in a real terminal.**
- [ ] Add the live `STRIPE_PUBLISHABLE_KEY` to the production `vars` block in `wrangler.jsonc`
      (a tracked file — this is a PR, not a local edit).
- [ ] Create the live endpoint `quibo-production` → `https://quibo.co.uk/api/stripe/webhook`,
      events `payment_intent.succeeded` and `payment_intent.payment_failed` only.
- [ ] `npx wrangler secret put STRIPE_WEBHOOK_SECRET --env production` with **that endpoint's**
      `whsec_`, not the CLI listener's from T4.
- [ ] Wait 60–90s, then probe repeatedly and require a *consistent* result. 503 after setting a
      secret means it uploaded empty; 403 means wrong.

---

### T8: Flip `BILLING_ENABLED` — Gabriel

- [ ] All of T0–T7 green, and the Terms position from T0 Q1 published **before** the flip, not
      after.
- [ ] One-line change in `config/billing.ts`, its own PR, reviewed.
- [ ] First real charge is the £10 introductory price on a cohort that is not First-20.
- [ ] Watch the first one land: `payments` row `succeeded`, webhook 200, and the descriptor on
      the customer's statement reads `MOVE37 QUIBO`.

---

## Also outstanding, not on this path

- **`docs/stripe-go-live.md` §8 records the superseded £2,000 boundary** and says Rich "was
  asked on 11 Aug which one holds" — he answered that day and moved it to £999. Fix in the same
  PR as T5, so the band and the doc land together.
- **The refund guarantee** (`59Pt8Dsbc11uFj22E7APqt`) stays not-built pending Aaron on both the
  mechanic and the wording. Note it is the same mechanic T0 Q1 option (a) would need — if we
  keep no-win-no-fee, these two stop being separate pieces of work.
- **`app/page.tsx:92`'s "£99 for two years or £299 for the full four"** is a third pricing
  shape and is live. It needs to agree with the band before the band ships.
