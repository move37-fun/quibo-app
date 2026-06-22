-- Leads captured from the per-trade CIS calculators ("want the exact figure?").
-- Writes happen server-side via the Supabase service-role key (see
-- lib/leads/store.ts + app/api/leads/route.ts), which bypasses RLS. RLS is
-- enabled with NO policies so anon/authenticated clients cannot read or write —
-- the table is server-only by design.

create table if not exists public.leads (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  product     text not null,          -- trade id, e.g. "plumber"
  source      text not null,          -- originating calculator slug
  name        text not null,
  mobile      text not null,
  email       text not null,
  consent     boolean not null default false,
  ref         text                    -- ?ref= attribution, if present
);

alter table public.leads enable row level security;

-- Useful for de-duping / reporting by recency and channel.
create index if not exists leads_created_at_idx on public.leads (created_at desc);
create index if not exists leads_product_idx on public.leads (product);

comment on table public.leads is 'CIS calculator leads ("want the exact figure?"). Server-only: written via the service role; RLS on with no policies blocks client access.';
comment on column public.leads.product is 'Trade id the lead came from (e.g. plumber, electrician).';
comment on column public.leads.source is 'Originating calculator slug, e.g. plumber-tax-calculator.';
comment on column public.leads.consent is 'Explicit consent to be contacted; required to capture.';
comment on column public.leads.ref is 'Marketing attribution captured from ?ref= on the URL, if present.';
