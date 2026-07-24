-- One-shot PaymentIntent billing (paid "test 2" cohort).
--
-- Moves public.payments off the SetupIntent / saved-card mandate model onto a
-- single in-session PaymentIntent (see lib/billing/create-payment-intent.ts,
-- components/billing/CardPaymentForm.tsx, POST /api/billing/create-payment-intent).
-- Legacy mandate_* / charge_pending statuses remain readable for any historic rows;
-- new rows use pending → succeeded | failed.
--
-- stripe_setup_intent_id is retained (nullable) for old rows but is unused by the
-- one-shot flow. The fee amount still lives in config/billing.ts; amount_pence is
-- a per-payment snapshot for the audit trail.

-- Default status for new inserts.
alter table public.payments
  alter column status set default 'pending';

comment on table public.payments is
  'Stripe flat-fee billing (test 2). One-shot PaymentIntent confirmed in-session. Server-only via the service role; RLS on with no policies blocks client access. Stores Stripe id references only — never card data.';

comment on column public.payments.lead_id is
  'Captured lead this payment belongs to (public.leads); ON DELETE SET NULL so the financial record survives lead deletion.';

comment on column public.payments.cohort is
  'Cohort tag; only the paid cohort ("test-2") is ever charged. The free First-20 must never appear here with a charge.';

comment on column public.payments.stripe_customer_id is
  'Stripe Customer id (cus_…). Reference only — never card data.';

comment on column public.payments.stripe_setup_intent_id is
  'Legacy Stripe SetupIntent id (seti_…) from the retired saved-card mandate flow. Unused by the one-shot PaymentIntent path; retained for historic rows.';

comment on column public.payments.stripe_payment_method_id is
  'Stripe PaymentMethod id (pm_…), when known. Reference only — never card data. Optional on the one-shot path (Elements holds the PM during confirmPayment).';

comment on column public.payments.stripe_payment_intent_id is
  'Stripe PaymentIntent id (pi_…) for the one-shot flat-fee charge; unique so a repeated webhook maps to one row. Set when the intent is minted.';

comment on column public.payments.amount_pence is
  'Fee snapshot in pence at PaymentIntent mint time (audit trail). The authoritative amount is config/billing.ts QUIBO_FEE_AMOUNT.';

comment on column public.payments.status is
  'Lifecycle for new rows: pending | succeeded | failed. Historic rows may still show mandate_pending | mandate_saved | charge_pending.';

comment on column public.payments.last_error is
  'Stripe decline/error code recorded when a charge fails. No PII.';

comment on column public.payments.currency is
  'Charge currency (GBP). Snapshot alongside amount_pence.';

comment on column public.payments.created_at is
  'When the payment row was inserted (Customer + pending PaymentIntent mint).';

comment on column public.payments.updated_at is
  'Last status or PaymentIntent attachment update.';
