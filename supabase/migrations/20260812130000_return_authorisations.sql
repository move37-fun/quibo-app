-- Return authorisations — the moment a customer takes responsibility for the
-- box 20 figure that will appear on a return they sign.
--
-- APPEND-ONLY, for the same reason live_question_answers is: this row IS the
-- evidence. Aaron's ruling of 2026-08-10 is that a subbie must see the total,
-- and be able to drill into how each payment was classified, "for them to
-- reliably authorise them". This table records that they did.
--
-- WHY THE SNAPSHOT COLUMNS EXIST. An authorisation of "£4,231" is indefensible
-- on its own: proposals can be re-categorised and answers re-answered after the
-- fact, so the same lead recomputed a week later may produce a different total.
-- `result` and `confirmed` freeze what was actually on screen at the moment of
-- authorisation, which is the only thing that makes the record mean anything
-- under an HMRC enquiry. They are the point of the table, not metadata.
--
-- `second_check_signed_off` records the GATE STATE rather than the flags,
-- because an authorisation is only permitted with zero flags (the route
-- refuses otherwise). What a later reader needs to know is whether the check
-- was even running — an authorisation taken while the gate was shut was never
-- screened, and that must not become invisible once the gate opens.
--
-- No FKs on lead_id/profile_id, following admin_audit_log and
-- live_question_answers: history must not be nullable from under us by a
-- delete elsewhere.
--
-- `seq` exists because "latest per (lead_id, tax_year)" is read by ordering
-- `authorised_at desc`, and Postgres gives no ordering guarantee for ties on
-- that column alone. `id` cannot serve as the tie-break either — it's a random
-- `gen_random_uuid()`, not monotonic.

create table if not exists public.return_authorisations (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null,
  -- WHO took responsibility. The attributable half of the evidence.
  profile_id uuid not null,
  -- A case is a (lead, tax year) pair, so an authorisation is keyed on both —
  -- a subbie can legitimately be claiming several years back.
  tax_year text not null,
  -- The figure the customer actually saw and authorised, in WHOLE POUNDS,
  -- because box 20 is a whole-pound box and that rounded figure is what was on
  -- screen. Denormalised out of `result` for queryability, the same instinct as
  -- admin_audit_log.actor_email.
  box20_pounds bigint not null,
  -- RecomputeResult as computed SERVER-SIDE at the moment of authorisation.
  -- Never a figure supplied by the client.
  result jsonb not null,
  -- ConfirmedClaim[] the total was built from — the drill-down Aaron requires,
  -- frozen alongside the total it explains.
  confirmed jsonb not null,
  -- Was the auto second check running when this was authorised? See header.
  second_check_signed_off boolean not null,
  authorised_at timestamptz not null default now(),
  -- Monotonic tie-break for `authorised_at desc` — see the header comment.
  seq bigint generated always as identity
);

create index if not exists return_authorisations_lead_id_idx
  on public.return_authorisations (lead_id, tax_year, authorised_at desc, seq desc);

alter table public.return_authorisations enable row level security;
revoke all on public.return_authorisations from anon, authenticated;

create or replace function public.tg_return_authorisations_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'return_authorisations is append-only (attempted %)', tg_op;
end;
$$;

drop trigger if exists return_authorisations_append_only on public.return_authorisations;
create trigger return_authorisations_append_only
  before update or delete on public.return_authorisations
  for each statement execute function public.tg_return_authorisations_append_only();

revoke all on function public.tg_return_authorisations_append_only() from public, anon, authenticated;

comment on table public.return_authorisations is
  'Append-only record of a customer authorising the box 20 expense total for one (lead, tax year). Carries a server-computed snapshot of the figure and the claims behind it.';
