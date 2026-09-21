-- Automatic CIS parsing work identity and leases.
-- One row is one automatic attempt for one CIS file. This is deliberately separate
-- from bank_statement_pipeline_steps: CIS has no balance chain or categorisation step.
create table if not exists public.cis_statement_pipeline_steps (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null,
  lead_id uuid,
  file_path text not null,
  file_index integer not null check (file_index >= 0),
  hop integer not null check (hop >= 0),
  outcome text not null check (outcome in ('claimed', 'succeeded', 'failed', 'held', 'expired', 'stopped')),
  reason text,
  created_at timestamptz not null default now(),
  claimed_at timestamptz not null default now(),
  lease_expires_at timestamptz not null,
  finished_at timestamptz
);

alter table public.cis_statement_pipeline_steps enable row level security;
revoke all on public.cis_statement_pipeline_steps from anon, authenticated;

create index if not exists cis_pipeline_steps_document_idx
  on public.cis_statement_pipeline_steps (document_id, created_at);
create index if not exists cis_pipeline_steps_stale_idx
  on public.cis_statement_pipeline_steps (outcome, lease_expires_at);
create index if not exists cis_pipeline_steps_lead_day_idx
  on public.cis_statement_pipeline_steps (lead_id, created_at);

create unique index if not exists cis_pipeline_steps_live_file_idx
  on public.cis_statement_pipeline_steps (document_id, file_path)
  where outcome = 'claimed';

comment on table public.cis_statement_pipeline_steps is
  'Automatic CIS parse claims and terminal evidence. Service-role only; contains no file bytes, model response, token or parsed figures.';
