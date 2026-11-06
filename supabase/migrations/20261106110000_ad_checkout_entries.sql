-- Pending ad payments are distinct from upload links. Only the service role can
-- resolve payment-token hashes or bind Stripe fulfillment to a lead.
create table if not exists public.ad_checkout_entries (
  id uuid primary key default gen_random_uuid(),
  origin text not null check (origin in ('facebook', 'google')),
  offer text not null check (offer in ('upfront_49', 'guided_149')),
  lead_id uuid references public.leads(id) on delete set null,
  token_hash text unique,
  consent_version text,
  consent_at timestamptz,
  stripe_session_id text unique,
  stripe_payment_intent_id text unique,
  completed_lead_id uuid references public.leads(id) on delete set null,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ad_checkout_origin_shape check (
    (origin = 'facebook' and lead_id is not null and token_hash is not null and expires_at is not null)
    or
    (origin = 'google' and lead_id is null and token_hash is null and consent_version is not null and consent_at is not null)
  )
);

create unique index if not exists ad_checkout_facebook_lead_offer_key
  on public.ad_checkout_entries (lead_id, offer)
  where origin = 'facebook';

alter table public.ad_checkout_entries enable row level security;
revoke all on public.ad_checkout_entries from anon, authenticated;
grant all on public.ad_checkout_entries to service_role;
