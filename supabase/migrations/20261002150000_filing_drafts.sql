-- Filing details are saved only for the customer's current case and expire
-- independently of the six-year calculation records. Service-role access only.
create table public.filing_drafts (
  lead_id uuid primary key,
  values jsonb not null,
  review_digest text check (review_digest is null or review_digest ~ '^[0-9a-f]{64}$'),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days')
);
create index filing_drafts_expiry_idx on public.filing_drafts (expires_at);
alter table public.filing_drafts enable row level security;
revoke all on public.filing_drafts from anon, authenticated;
