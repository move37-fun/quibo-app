-- Enquiries captured from the Contact Us page (app/contact/page.tsx).
-- Writes happen server-side via the Supabase service-role key (see
-- lib/contact/store.ts + app/api/contact/route.ts), which bypasses RLS. RLS is
-- enabled with NO policies so anon/authenticated clients cannot read or write —
-- the table is server-only by design, exactly like public.leads. Pure capture
-- for now: no email notification is sent (that comes later).

create table if not exists public.contact_enquiries (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  name        text not null,
  email       text not null,
  phone       text,                   -- optional contact number
  trade       text,                   -- trade id (e.g. "plumber") or "other"; nullable
  message     text not null,
  consent     boolean not null default false,
  consent_at  timestamptz             -- form submission time, set by the app
);

alter table public.contact_enquiries enable row level security;

-- Most reporting is by recency (newest enquiries first).
create index if not exists contact_enquiries_created_at_idx on public.contact_enquiries (created_at desc);

comment on table public.contact_enquiries is 'Contact Us enquiries. Server-only: written via the service role; RLS on with no policies blocks client access.';
comment on column public.contact_enquiries.phone is 'Optional phone number the enquirer left so we can call back.';
comment on column public.contact_enquiries.trade is 'Trade the enquirer selected (trade id such as plumber/electrician, or "other"); nullable.';
comment on column public.contact_enquiries.consent is 'Explicit consent to use the details to reply; required to capture.';
comment on column public.contact_enquiries.consent_at is 'Exact moment the user gave contact consent (UK GDPR), set to the form submission time by the app. Null if not captured.';
