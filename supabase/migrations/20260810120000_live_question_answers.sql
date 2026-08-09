-- Live-questions answers — what the CUSTOMER said, which is the authority on
-- what is claimed.
--
-- APPEND-ONLY, and that is not ceremony: these answers ARE the evidence. The
-- backup pack promises to store "every transaction, category, answer, and
-- receipt ... for any HMRC enquiry". An UPDATE destroys the record that promise
-- rests on. Re-answering writes a NEW row; the current answer is the latest per
-- (lead_id, question_id).
--
-- No FKs on lead_id/profile_id, following admin_audit_log: history must not be
-- nullable from under us by a delete elsewhere.
--
-- `seq` exists because "latest per question_id" is read by ordering
-- `answered_at desc` (see the store), and Postgres gives no ordering
-- guarantee for ties on that column alone. `id` cannot serve as the
-- tie-break either — it's a random `gen_random_uuid()`, not monotonic. `seq`
-- is a real identity column, so `answered_at desc, seq desc` is a total,
-- deterministic order.

create table if not exists public.live_question_answers (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null,
  -- WHO asserted this. The attributable half of the evidence.
  profile_id uuid not null,
  -- Derived from the merchant key, never from array position — see
  -- lib/live-questions/types.ts questionId(). A positional id would orphan
  -- every answer on a re-parse.
  question_id text not null,
  kind text not null,
  -- The Answer union from lib/live-questions/types.ts. Money is integer pence.
  answer jsonb not null,
  tax_year text not null,
  answered_at timestamptz not null default now(),
  -- Monotonic tie-break for `answered_at desc` — see the header comment.
  seq bigint generated always as identity
);

create index if not exists live_question_answers_lead_id_idx
  on public.live_question_answers (lead_id, question_id, answered_at desc, seq desc);

alter table public.live_question_answers enable row level security;
revoke all on public.live_question_answers from anon, authenticated;

create or replace function public.tg_live_question_answers_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'live_question_answers is append-only (attempted %)', tg_op;
end;
$$;

drop trigger if exists live_question_answers_append_only on public.live_question_answers;
create trigger live_question_answers_append_only
  before update or delete on public.live_question_answers
  for each statement execute function public.tg_live_question_answers_append_only();

revoke all on function public.tg_live_question_answers_append_only() from public, anon, authenticated;

comment on table public.live_question_answers is
  'Append-only record of customer answers to the live questions. Latest per (lead_id, question_id) wins.';
