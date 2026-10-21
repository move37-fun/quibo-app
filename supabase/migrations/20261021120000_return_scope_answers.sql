-- Post-payment evidence must not enter question_submissions: its paid-revision
-- triggers reject out-of-draft inserts and invalidate calculated source versions.
create table public.return_scope_answers (
  id uuid primary key,
  seq bigint generated always as identity unique,
  lead_id uuid not null references public.leads(id),
  authorization_id uuid not null references public.return_authorizations(id),
  tax_year text not null,
  profile_id uuid,
  actor_kind text not null check (actor_kind in ('token','session','receipt')),
  answer text not null check (answer in ('yes','no')),
  question_id text not null,
  question_version text not null,
  prompt text not null,
  description text not null,
  choices jsonb not null check (jsonb_typeof(choices) = 'array'),
  submitted_at timestamptz not null default clock_timestamp()
);
create index return_scope_answers_case_seq on public.return_scope_answers(lead_id, authorization_id, seq desc);
alter table public.return_scope_answers enable row level security;
revoke all on public.return_scope_answers from public, anon, authenticated;
revoke all on public.return_scope_answers from service_role;
grant select, insert on public.return_scope_answers to service_role;
revoke all on sequence public.return_scope_answers_seq_seq from public, anon, authenticated;
grant usage, select on sequence public.return_scope_answers_seq_seq to service_role;

create function public.tg_return_scope_answers_insert_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'return scope answers are append-only';
end;
$$;
create trigger return_scope_answers_insert_only
before update or delete on public.return_scope_answers
for each row execute function public.tg_return_scope_answers_insert_only();
revoke all on function public.tg_return_scope_answers_insert_only() from public, anon, authenticated;
