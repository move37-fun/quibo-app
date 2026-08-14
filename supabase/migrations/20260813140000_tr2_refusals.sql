-- TR2 refusals — a subbie whose return we could NOT prepare, and which of the
-- nine TR2 questions stopped it.
--
-- WHY THIS TABLE EXISTS. A "Yes" to any of the eight non-self-employment TR2
-- questions is a hard block, and it stays one: those returns need supplementary
-- pages this flow does not generate, so preparing one anyway would hand the
-- subbie an incomplete return that looks finished. But until now the refusal
-- left NO trace on our side — we did not know it had happened, let alone which
-- question caused it.
--
-- Aaron, 2026-08-10: "if we can be sent what has blocked it then I think we
-- contact them and they can be our test subject to creat that segment… Some
-- sections will not be worth us building eg trust income as we can then say so."
--
-- So a refusal is two things at once: a qualified lead, and evidence about
-- which return segment to build next. The COUNT BY BLOCKING QUESTION is that
-- second signal, which is why `blocked_keys` holds stable question keys rather
-- than the printed HMRC labels — a label is reworded, a key is not, and a count
-- that re-buckets itself on a wording change is not a build-priority signal.
--
-- ⚠️ NO PII. The prepared-return route is stateless with respect to the
-- subbie's identity: name, UTR, NI number, date of birth, address and bank
-- details flow through the request and are never persisted. That property is
-- load-bearing, and this table must not be the thing that quietly breaks it.
-- `lead_id` is a reference to a row we already hold (and is NULL for anyone who
-- reached the form without capturing a lead); nothing else here identifies a
-- person. Do not add a name, an email, or a figure.
--
-- APPEND-ONLY. A refusal happened; it is evidence about our own coverage gap,
-- and a re-run should add a row rather than overwrite one. Following
-- return_authorisations and admin_audit_log, there is no FK on lead_id: history
-- must not become nullable from under us by a delete elsewhere.

create table if not exists public.tr2_refusals (
  id uuid primary key default gen_random_uuid(),
  -- NULL when the subbie reached the prepare step without a captured lead.
  -- That is a real and expected state, not a data fault — the calculator can
  -- reach `prepare_return` without capture.
  lead_id uuid,
  -- Which year's return they were trying to prepare.
  tax_year text not null,
  -- The blocking TR2 question keys, e.g. {employment,ukProperty}. One subbie
  -- can trip several at once, which is exactly why this is an array and not a
  -- single column.
  blocked_keys text[] not null,
  refused_at timestamptz not null default now()
);

create index if not exists tr2_refusals_refused_at_idx
  on public.tr2_refusals (refused_at desc);

-- Supports the count-by-blocking-question read that drives build priority.
create index if not exists tr2_refusals_blocked_keys_idx
  on public.tr2_refusals using gin (blocked_keys);

alter table public.tr2_refusals enable row level security;
revoke all on public.tr2_refusals from anon, authenticated;

create or replace function public.tg_tr2_refusals_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'tr2_refusals is append-only (attempted %)', tg_op;
end;
$$;

drop trigger if exists tr2_refusals_append_only on public.tr2_refusals;
create trigger tr2_refusals_append_only
  before update or delete on public.tr2_refusals
  for each statement execute function public.tg_tr2_refusals_append_only();

revoke all on function public.tg_tr2_refusals_append_only() from public, anon, authenticated;
grant execute on function public.tg_tr2_refusals_append_only() to service_role;

comment on table public.tr2_refusals is
  'Append-only record of a prepared return REFUSED because of a TR2 answer, with the blocking question keys. Feeds the count-by-question build-priority signal. Carries no PII beyond a lead reference.';
