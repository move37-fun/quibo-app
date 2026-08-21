-- Link a payment to the PERSON, not only to the lead.
--
-- `stripe_customer_id` has always been per payments row, so a second mandate for the
-- same human minted a second Stripe Customer — which happens the first time anyone
-- holds two leads (a second tax year) or retries after a decline. Keying on the
-- profile lets createMandate reuse the Customer it already made for them.
--
-- Why the PROFILE and not the lead: adoption is by magic-link-verified email
-- (lib/live-questions/adopt.ts), so one person legitimately owns several leads.
--
-- ON DELETE SET NULL, exactly like lead_id: a deleted account must not erase a
-- financial record. `payments` is `retain` in lib/privacy/erasure-map.ts.
--
-- RLS is already enabled on public.payments with no policies, and anon/authenticated
-- grants are already revoked (20260709120000_create_payments.sql), so adding a column
-- needs no grant or policy change.

alter table public.payments
  add column if not exists profile_id uuid references public.profiles(id) on delete set null;

create index if not exists payments_profile_id_idx on public.payments (profile_id);

comment on column public.payments.profile_id is
  'Signed-in person this payment belongs to (public.profiles). ON DELETE SET NULL so the financial record survives account deletion, exactly like lead_id. Keyed on the person rather than the lead so one human reuses one Stripe Customer across leads and tax years.';
