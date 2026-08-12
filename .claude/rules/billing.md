---
paths:
  - "lib/billing/**"
  - "lib/stripe/**"
  - "config/billing.ts"
  - "app/api/billing/**"
  - "app/api/stripe/**"
  - "components/billing/**"
---

# Billing (Stripe) — paid "test 2" cohort only

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.
> **Scoped:** the `paths` frontmatter means this file loads only when Claude works with the
> matching files, instead of in every session.

A **flat one-off fee** charged when the subbie files, via a saved-card mandate. **First-20 stays free** — the charge path can never fire for it. Everything is **TEST MODE only** until live keys are wired by hand; the live account/entity/bank setup happens outside the repo.

- **Config gate** — [config/billing.ts](config/billing.ts): `BILLING_ENABLED` (defaults **false**; one-line flip to go live, mirrors `RATES_SIGNED_OFF`), `QUIBO_FEE_AMOUNT` (pence, **placeholder** — pricing not final), `QUIBO_FEE_CURRENCY`, `PAID_COHORT = "test-2"`, and `isBillingEligible(cohort)` — the authoritative default-closed gate (`BILLING_ENABLED && cohort === PAID_COHORT`). **Never store the fee in Supabase.** The refund-guarantee / money-back promise is deliberately **not built** (pending Aaron's wording), only commented.
- **Two-step flow.** Mandate: [lib/billing/mandate.ts](lib/billing/mandate.ts) `createMandate()` creates a Stripe Customer + SetupIntent (`usage: off_session`) and returns `{ clientSecret, customerId, paymentId, publishableKey }`. Charge: [lib/billing/charge.ts](lib/billing/charge.ts) `chargeFilingFee()` creates an off-session, `confirm: true` PaymentIntent with a **stable idempotency key** (`filing-fee-<paymentId>`), returns `{ status, paymentIntentId }`, and **never throws on a declined card** (returns `failed`). Both are double-gated by `isBillingEligible`.
- **Where the Stripe calls actually live** — [lib/billing/stripe-transport.ts](lib/billing/stripe-transport.ts): `createCustomerAndSetupIntent`, `resolveSetupIntentPaymentMethod`, `createOffSessionPaymentIntent`. Deliberately **not** `server-only` and **not** gated, because `isBillingEligible` sits on the first line of `createMandate`/`chargeFilingFee` and so nothing could exercise the real Stripe path while `BILLING_ENABLED` is false — which it must stay. Safe because the Stripe client arrives as an **argument**: this module never calls `getStripe()`, so it never reads the secret. Same split, for the same reason, as [lib/bank-feed/plaid-transport.ts](../../lib/bank-feed/plaid-transport.ts) vs its gated `provider.ts`. The gate, every `PaymentStore` write, and the `StripeCardError` → `failed` mapping stay with the callers — **do not migrate them here**. `statement_descriptor_suffix` is applied inside the transport so no caller can omit it.
- **Proven against a real sandbox** — `npm run probe:stripe` ([scripts/stripe-test-probe.mts](../../scripts/stripe-test-probe.mts)) runs mandate → confirm → resolve method → off-session charge → **idempotent replay** → decline, against the **Quibo sandbox** (`acct_1U3Y6nAjf7bFK8Y0`, a *separate* account from live Allen Living). Green 2026-08-11. It refuses any key that is not `sk_test_` and asserts `livemode === false`. What it **cannot** prove is the statement descriptor a real customer sees: the sandbox's account descriptor is `QUIBO` (composed: `QUIBO* QUIBO`) while live reads `MOVE37`, so the `MOVE37 QUIBO` disclosure is only verifiable against the live account.
  - **`allow_redirects: "never"` on the SetupIntent is load-bearing.** Stripe's default (`"always"`) offers redirect-based methods (Klarna, Bancontact, Revolut Pay…); confirming one demands a `return_url` that `CardMandateForm` does not pass, so the mandate fails outright — and a redirect method could not be charged off-session later, which is the whole premise. The probe found this; a unit test now pins it.
- **Persistence** — [lib/billing/store.ts](lib/billing/store.ts) `PaymentStore` (Supabase + in-memory stub, chosen by `getPaymentStore()`), writing the `payments` table via the service-role client (explicit column inserts; RLS on, no policies; anon/authenticated grants revoked). **Stores only Stripe id references — never card data.** Client: [lib/stripe/server.ts](lib/stripe/server.ts) `getStripe()` (fetch HTTP client for Workers; `null` when unconfigured). Keys in [lib/env.ts](lib/env.ts): `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` (secrets) + `STRIPE_PUBLISHABLE_KEY` (non-secret).
- **Routes** — `POST /api/billing/setup-intent` (mandate), `POST /api/billing/charge` (hard-gated by `isBillingEligible`), `POST /api/stripe/webhook` (signature-verified with `constructEventAsync` + SubtleCrypto — required on Workers; handles `payment_intent.succeeded` / `.payment_failed`).
- **Built but NOT mounted** — [components/billing/CardMandateForm.tsx](components/billing/CardMandateForm.tsx) (Stripe Elements card capture) and the charge route are imported by nothing (like `DeclarationGate`). Wiring them into a cohort-aware filing flow is a later task — deliberately not done so First-20 can't be charged.
