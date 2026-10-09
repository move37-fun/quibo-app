-- A completed return is rendered before payment, held privately, and released
-- only after the existing payment-entitlement check. Expiry limits the time
-- tax identifiers and repayment bank details remain in Storage.
insert into storage.buckets (id, name, public)
values ('prepared-returns', 'prepared-returns', false)
on conflict (id) do nothing;

create table public.prepared_return_artifacts (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null,
  figure_digest text not null check (figure_digest ~ '^[0-9a-f]{64}$'),
  object_path text not null unique,
  replaces_artifact_id uuid,
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'staged' check (status in ('staged', 'ready')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days')
);

create index prepared_return_artifacts_latest_idx
  on public.prepared_return_artifacts
  (lead_id, figure_digest, status, created_at desc);
create index prepared_return_artifacts_expiry_idx
  on public.prepared_return_artifacts (expires_at);

alter table public.prepared_return_artifacts enable row level security;
revoke all on public.prepared_return_artifacts from anon, authenticated;
-- The bucket has no Storage RLS policies: only the service role can read it.

-- The authorization binds one exact file, including its identity and bank
-- fields. Nullable for existing authorizations and the signed-in dashboard.
alter table public.return_authorizations
  add column prepared_artifact_id uuid;
