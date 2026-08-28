# Stripe ↔ Supabase linkage — design

**Date:** 2026-08-21
**Status:** design approved 2026-08-21; not yet planned or built
**Prompted by:** Gabriel, after the first live authorisation and the first live £10 charge — "should we at least link the customer ID in Stripe to our Supabase database? … we're not sending extra information, such as the display name or email."

---

## 1. What is already true

The premise that started this — "we don't keep track of anything Stripe-related" — is not the case, and the design only makes sense against what exists.

**Supabase → Stripe.** `public.payments` holds `stripe_customer_id` (NOT NULL), `stripe_setup_intent_id`, `stripe_payment_method_id`, `stripe_payment_intent_id` (UNIQUE, so a repeated webhook maps to one row), `amount_pence`, `currency`, `status`, `last_error`, `cohort`, `lead_id` (ON DELETE SET NULL, so the financial record survives lead deletion), and timestamps.

**Stripe → Supabase.** `createCustomerAndSetupIntent` puts `metadata.leadId` and `metadata.cohort` on the Customer, and `metadata.leadId` on the SetupIntent.

**Status is kept current.** `POST /api/stripe/webhook` is signature-verified and handles `payment_intent.succeeded` / `.payment_failed`, writing back through `PaymentStore.updateChargeStatus`.

**A charge cannot silently double.** `chargeFilingFee` passes the stable idempotency key `filing-fee-<paymentId>`, so Stripe dedupes a replay — **for 24 hours**, which is the cache lifetime and therefore the real bound. PR #366 added an independent guard refusing a record already at `succeeded` or `charge_pending`.

So the join exists in both directions and money state is already synchronised. Three things are genuinely missing, and one of them was a security hole rather than a modelling gap.

---

## 2. Decisions taken

| # | Decision | Rationale |
| --- | --- | --- |
| D1 | **Stripe is the ledger.** Supabase holds id references and the link, never a mirror of financial state. | One copy cannot disagree with itself. A webhook-fed mirror makes delivery load-bearing: today a missed event leaves a status stale (cosmetic), in a mirror it means a wrong number on a customer's screen. |
| D2 | **Identity on a Stripe Customer is the verified session email, and nothing else.** No name, no phone. | Data minimisation against a US subprocessor. `profiles.email` is magic-link-verified; `leads.name` is typed at capture and never verified, so sending it would put an unverified real name in a third-party system and would require updating `config/subprocessors.ts` data categories. |
| D3 | **One Stripe Customer per person, keyed on `profiles.id`** — not per mandate, not per lead. | Adoption is by verified email and one person can hold several leads across tax years. Per-mandate keying mints a duplicate Customer on every new lead or post-decline retry. |
| D4 | **`payment_events` (append-only audit ledger) is designed here and NOT built.** | `payments` already carries `disposition: "retain"` in `lib/privacy/erasure-map.ts`, so the financial record survives erasure today and nothing is lost by waiting. Build trigger in §6. |
| D5 | **Customer-facing billing history is designed here and NOT built.** | Nobody has any history to show: one payment exists on quibo-live. Building the read model before there is a reader is how it ends up half-finished. |

### Already shipped out of this design

Section 2 of the original discussion was split into **PR #369** because it was a live auth hole in front of ad spend, and is therefore *not* part of the remaining work:

- `POST /api/billing/setup-intent` had **no session check**: `leadId` came from the body, so anyone holding a lead id (they travel in `?case=` URLs) could mint a Customer, a SetupIntent and a `payments` row against someone else's case — and attaching a card flipped that lead's `needsCard` to false, so the real customer reached authorise carrying a mandate they had never seen. Now reads `getCurrentProfile()` and re-derives ownership via `findAdoptableCases`; 404 rather than 403 for a lead the session does not own.
- `POST /api/billing/charge` had no session check either, and it charges a card. First gated behind `requireAdminApi()`, then **deleted outright** once that was confirmed — see §9.
- `email` was **removed from the setup-intent contract** and is taken from `profile.email`. Because `AuthorisationFlow` never passed the `CardMandateForm` prop, nothing ever supplied one, so **every live Stripe Customer to date was created anonymous** — which is what made the gap visible.

---

## 3. Architecture

```
CardMandateForm ──POST /api/billing/setup-intent──▶ createMandate(profileId, leadId, claimPence)
   (no identity)        (session-gated;                   │
                         email from profile)              ├─▶ PaymentStore.customerForProfile(profileId)
                                                          │        └─ hit  ─▶ reuse cus_…
                                                          │        └─ miss ─▶ createCustomerAndSetupIntent
                                                          └─▶ INSERT payments (profile_id, lead_id, …)

POST /api/dashboard/authorise ──▶ chargeFilingFee(paymentId) ──▶ Stripe PaymentIntent
                                                                      │
POST /api/stripe/webhook ◀── payment_intent.succeeded/.payment_failed ┘
        └─▶ PaymentStore.updateChargeStatus   (and, when built, append payment_events)
```

Unchanged by this design: the cohort resolution path, `feeToChargePence`, the `isBillingEligible` gate, and the rule that the charge fires at handover inside the authorise route.

---

## 4. Data model changes

### 4.1 `payments.profile_id` (the only migration in scope)

```sql
alter table public.payments
  add column if not exists profile_id uuid references public.profiles(id) on delete set null;

create index if not exists payments_profile_id_idx on public.payments (profile_id);

comment on column public.payments.profile_id is
  'Signed-in person this payment belongs to (public.profiles). ON DELETE SET NULL so the financial record survives account deletion, exactly like lead_id. Keyed on the PERSON rather than the lead so one human reuses one Stripe Customer across leads and tax years.';
```

Additive and nullable, matching the repo's migration style (see `20260709120000_create_payments.sql`): RLS already enabled with no policies, `anon`/`authenticated` grants already revoked, so no grant changes are needed. `ON DELETE SET NULL` rather than `CASCADE` for the same reason `lead_id` uses it — a deleted account must not erase a financial record.

**Backfill:** one live row exists. Resolve it by hand — `payments.lead_id → leads.email`, case-folded to `profiles.email → profiles.id` — and record the statement in `docs/stripe-go-live.md` §8 like the other hand-run changes (the `supabase-live` MCP is read-only). If that lookup returns anything other than exactly one profile, leave the row NULL rather than guessing: a wrong `profile_id` would hand one person's Stripe Customer to another, which is worse than no reuse. One row makes a migration-time backfill not worth writing.

**Erasure map:** `payments` already sits under `disposition: "retain"`, so adding a column changes nothing there. The `linkedBy` note should be updated to `"lead_id (SET NULL), profile_id (SET NULL)"` so the map does not imply the lead is the only link.

### 4.2 `payment_events` — designed, NOT built (D4)

```sql
create table if not exists public.payment_events (
  id           uuid primary key default gen_random_uuid(),
  payment_id   uuid not null references public.payments(id) on delete restrict,
  -- Stripe's own event id, so a redelivered webhook cannot append twice.
  stripe_event_id text unique,
  kind         text not null,   -- mandate_created | mandate_saved | charge_attempted
                                -- | charge_succeeded | charge_failed | refunded
  amount_pence integer,
  detail       jsonb,           -- Stripe decline code, failure message. NEVER card data.
  occurred_at  timestamptz not null default now()
);
```

Append-only by convention and by absence of an update path in `PaymentStore` — there is no `updateEvent`. `ON DELETE RESTRICT` rather than `SET NULL`: an event with no payment is unreadable, and the parent is retained anyway. `stripe_event_id UNIQUE` is what makes webhook redelivery safe.

This does **not** make Supabase the ledger — it is written on webhook and never read to display a figure. Under D1, customer-facing numbers come from Stripe.

---

## 5. Code changes in scope

**`lib/billing/store.ts` — `PaymentStore`**

- `createMandate` insert gains `profile_id`.
- New: `customerForProfile(profileId: string): Promise<string | null>` — the `stripe_customer_id` of that profile's most recent payment row (`order by created_at desc limit 1`, the same ordering `latestMandateForLead` uses), or `null`. Selects **only** that one column, mirroring `cohortFor`'s discipline so a billing lookup cannot pull PII into the charge path.
- **Fails closed:** a read error returns `null`, which means "mint a new Customer". The failure mode is a duplicate Stripe Customer, which is untidy; the alternative (throwing) blocks a customer from paying. Untidy beats blocked.

**`lib/billing/mandate.ts` — `createMandate`**

- Input gains a required `profileId`. Required, not optional: the route always has a session now (PR #369), and an optional field would let a future caller silently re-create the per-mandate-customer bug.
- Before creating a Customer, call `customerForProfile`. On a hit, reuse the id and create only the SetupIntent against it; on a miss, create both as today.
- `metadata` on both Customer and SetupIntent gains `profileId`, so Stripe → Supabase resolves to a person as well as a lead.

**`lib/billing/stripe-transport.ts`**

- Split `createCustomerAndSetupIntent` into `createCustomer` and `createSetupIntentForCustomer`, so the reuse path does not have to call a function whose name promises a Customer it is not creating. The module stays ungated and un-`server-only`, taking the Stripe client as an argument, exactly as now.
- `createCustomerAndSetupIntent` is called only from `lib/billing/mandate.ts`, so the split touches one caller — plus `lib/billing/stripe-transport.test.ts`, whose existing assertions must be redistributed across the two new functions rather than deleted. In particular the `allow_redirects: "never"` assertion moves to `createSetupIntentForCustomer` and must not be dropped: it is load-bearing (a redirect-based method cannot be charged off-session later, which is the whole premise) and was found by a real sandbox probe, not by reasoning.

**`app/api/billing/setup-intent/route.ts`**

- Pass `profileId: profile.id` to `createMandate`. No contract change — the route already resolves the profile.

---

## 6. Deferred work, and what triggers it

| Deferred | Build when |
| --- | --- |
| `payment_events` ledger | The first payment dispute or chargeback, **or** an accountant asking for a movement history Stripe's dashboard cannot answer. Whichever comes first. |
| Customer-facing billing history | A customer asks what they paid, or the second charge is taken from a person who already has one — i.e. the first time there is a history to read. Reads live from Stripe per D1; needs a loading and an error state, because a Stripe outage must not break the dashboard. |
| Refunds in-app | Only if the money-back promise is ever built. It is currently unbuilt and unworded (`config/billing.ts`), so there is nothing to implement against. |

Explicitly **not** planned: a Supabase reporting layer for revenue. Accounting exports from Stripe, where `metadata.cohort` already allows the split by cohort.

---

## 7. Testing

**`customerForProfile`**
- Returns the newest `stripe_customer_id` for the profile; `null` for an unknown profile.
- A read failure returns `null` (fails toward a new Customer, never toward blocking a payment).
- Selects one column only — asserted on the query builder, as `cohortFor`'s test does.

**`createMandate`**
- Second mandate for the same `profileId` **reuses** the Customer id and does not call `createCustomer`.
- Second mandate for a *different* profile creates a new Customer, even when the lead's email matches.
- `metadata.profileId` reaches both Customer and SetupIntent.
- A `profileId` with no prior payment creates a Customer exactly as today (no regression on the first-mandate path).

**Route**
- `profile.id` is passed through; a body-supplied `profileId` is ignored (there should be no such field, and adding one must not work).

**Migration**
- The column is nullable and additive: existing rows survive with `profile_id` NULL, and a NULL `profile_id` still charges (it must, or the one live row becomes unchargeable).

---

## 8. Risks

**A duplicate Stripe Customer on a failed lookup.** Accepted, per §5 — the alternative blocks a payment. Detectable later by grouping live Customers on `metadata.profileId`.

**`profiles.id` is not stable across account deletion and re-signup.** A customer who deletes and re-signs-up gets a new profile and therefore a new Stripe Customer. Correct behaviour, not a bug: the old Customer belongs to an account that no longer exists.

**The one live row has a NULL `profile_id` until backfilled**, so it will not benefit from reuse. Harmless — it already has a Customer.

**Two open PRs touch `.claude/rules/billing.md`** (#366, #369). This spec touches no code, so it cannot conflict with either, but the eventual implementation PR will want to land after both.

---

## 9. `POST /api/billing/charge` — DELETED

Settled 2026-08-21 (Gabriel): the route is **deleted**, not staff-gated.

It was briefly put behind `requireAdminApi()` in PR #369 as the conservative
holding position, because removing a route is not reversible from a caller's
side. With that confirmed, deletion is the stronger answer: nothing in the
customer journey called it, and it was the only surface from which a fee could be
taken **without** an authorisation behind it — which is precisely what the design
says must not be possible. Guarding a surface leaves it; removing it ends the
question.

`chargeFilingFee` itself stays. It is the function the authorise route calls at
handover, and it keeps its own already-charged guard from PR #366.

An ops retry ("their card declined, try again") therefore has no HTTP surface. If
one is ever wanted it should be an **admin action scoped to a lead**, resolved
server-side the way the rest of the admin surface works — not a route that takes
a bare `paymentId` and charges it.
