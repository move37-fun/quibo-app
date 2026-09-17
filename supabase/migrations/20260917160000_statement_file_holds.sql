-- Customer decisions to leave a failed statement out of this review.
-- Both tables are server-only, append-only evidence. Holding a file never deletes
-- its upload or parse attempts; it changes which evidence may enter the claim.

create table if not exists public.statement_file_decisions (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null,
  batch_id uuid not null,
  file_index integer not null check (file_index >= 0),
  file_path text not null,
  source_type text not null check (source_type in ('bank', 'credit_card')),
  action text not null check (action = 'hold'),
  decided_at timestamptz not null default now(),
  unique (batch_id, file_index, action)
);

create index if not exists statement_file_decisions_lead_idx
  on public.statement_file_decisions (lead_id, decided_at desc);

create table if not exists public.statement_review_completions (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null unique,
  completed_at timestamptz not null default now()
);

create or replace function public.tg_statement_review_evidence_append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'statement review evidence is append-only';
end;
$$;

drop trigger if exists tg_statement_file_decisions_append_only on public.statement_file_decisions;
create trigger tg_statement_file_decisions_append_only
  before update or delete on public.statement_file_decisions
  for each statement execute function public.tg_statement_review_evidence_append_only();

drop trigger if exists tg_statement_review_completions_append_only on public.statement_review_completions;
create trigger tg_statement_review_completions_append_only
  before update or delete on public.statement_review_completions
  for each statement execute function public.tg_statement_review_evidence_append_only();

alter table public.statement_file_decisions enable row level security;
alter table public.statement_review_completions enable row level security;
revoke all on public.statement_file_decisions from anon, authenticated;
revoke all on public.statement_review_completions from anon, authenticated;

comment on table public.statement_file_decisions is
  'Append-only customer decisions to hold a failed statement outside the current claim review.';
comment on table public.statement_review_completions is
  'Append-only marker that statement review reached a terminal state, including the all-held case with no proposals.';
