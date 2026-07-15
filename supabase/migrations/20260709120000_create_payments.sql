-- Stripe flat-fee billing for the paid ("test 2") cohort. Records the saved-card
-- mandate (SetupIntent) and the off-session filing charge (PaymentIntent).
--
-- Writes happen server-side via the Supabase service-role key (see lib/billing/store.ts,
-- lib/billing/mandate.ts, lib/billing/charge.ts, and the /api/billing/* + /api/stripe/webhook
-- routes), which bypasses RLS. RLS is enabled with NO policies so anon/authenticated clients
-- cannot read or write — server-only by design, exactly like public.leads.
--
-- Stores ONLY Stripe id references (customer / setup-intent / payment-method / payment-intent).
-- NEVER raw card data — card details live only in Stripe. The fee amount lives in code
-- (config/billing.ts), not here; amount_pence is a per-mandate snapshot for the audit trail.

create table if not exists public.payments (
  id                        uuid primary key default gen_random_uuid(),
  -- Captured lead this payment belongs to. ON DELETE SET NULL (not CASCADE): a deleted lead
  -- must not erase the financial record.
  lead_id                   uuid references public.leads(id) on delete set null,
  cohort                    text,                              -- only the paid cohort is ever charged (config/billing.ts)
  stripe_customer_id        text not null,                     -- cus_…
  stripe_setup_intent_id    text,                              -- seti_…; resolves the saved card at charge time
  stripe_payment_method_id  text,                              -- pm_…; set once the mandate is saved
  stripe_payment_intent_id  text unique,                       -- pi_…; set at charge time (unique → dedup webhook)
  amount_pence              integer,                           -- snapshot of the fee at mint time (pence)
  currency                  text not null default 'gbp',
  status                    text not null default 'mandate_pending',
  -- status: mandate_pending | mandate_saved | charge_pending | succeeded | failed
  last_error                text,                              -- decline/error code from Stripe, when failed
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);

alter table public.payments enable row level security;

-- Harden like 20260703080845_revoke_cis_pii_public_grants.sql: there is no anon/publishable
-- Supabase client in the codebase, so anon/authenticated grants are pure surplus attack surface.
revoke all on public.payments from anon, authenticated;

-- Most lookups are by lead (a subbie's payment record) or by created_at (recency).
create index if not exists payments_lead_id_idx on public.payments (lead_id);
create index if not exists payments_created_at_idx on public.payments (created_at desc);

comment on table public.payments is 'Stripe flat-fee billing (test 2). Server-only via the service role; RLS on with no policies blocks client access. Stores Stripe id references only — never card data.';
comment on column public.payments.lead_id is 'Captured lead this payment belongs to (public.leads); ON DELETE SET NULL so the financial record survives lead deletion.';
comment on column public.payments.cohort is 'Cohort tag; only the paid cohort ("test-2") is ever charged. The free First-20 must never appear here with a charge.';
comment on column public.payments.stripe_customer_id is 'Stripe Customer id (cus_…). Reference only — never card data.';
comment on column public.payments.stripe_setup_intent_id is 'Stripe SetupIntent id (seti_…) for the saved-card mandate; used to resolve the payment method at charge time.';
comment on column public.payments.stripe_payment_method_id is 'Stripe PaymentMethod id (pm_…); set once the SetupIntent succeeds. Reference only — never card data.';
comment on column public.payments.stripe_payment_intent_id is 'Stripe PaymentIntent id (pi_…) for the off-session charge; unique so a repeated webhook maps to one row.';
comment on column public.payments.amount_pence is 'Fee snapshot in pence at mandate time (audit trail). The authoritative amount is config/billing.ts QUIBO_FEE_AMOUNT.';
comment on column public.payments.status is 'Lifecycle: mandate_pending | mandate_saved | charge_pending | succeeded | failed.';
comment on column public.payments.last_error is 'Stripe decline/error code recorded when a charge fails. No PII.';
