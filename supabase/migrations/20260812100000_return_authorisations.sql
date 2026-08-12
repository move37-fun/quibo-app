-- Return authorisations — the moment a customer said "yes, file this figure",
-- and the exact figure they said it about.
--
-- APPEND-ONLY, and here that is the whole point rather than a convention. This
-- table is the evidence that an authorisation happened and what its subject
-- was. An UPDATE would let the figure drift away from the one the customer
-- actually saw, which is precisely the record an HMRC enquiry would ask for.
-- Re-authorising writes a NEW row; the current authorisation is the latest per
-- (lead_id, tax_year).
--
-- THE FIGURES ARE A SNAPSHOT, NOT A REFERENCE. Recompute is deterministic but
-- its INPUTS are not frozen: a later answer, a re-parse or a rates change would
-- silently move a figure derived on read. Storing the boxes as they stood makes
-- "what did they authorise" answerable forever, which reading through to
-- live_question_answers never could.
--
-- No FKs on lead_id/profile_id, following admin_audit_log and
-- live_question_answers: history must not become nullable from under us by a
-- delete elsewhere.
--
-- `seq` exists for the same reason as live_question_answers': "latest" is read
-- by ordering `authorised_at desc`, and Postgres gives no ordering guarantee
-- for ties on that column alone. `id` is a random uuid, not monotonic.

create table if not exists public.return_authorisations (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null,
  -- WHO authorised. The attributable half of the evidence.
  profile_id uuid not null,
  tax_year text not null,
  -- Which band table the figures were computed on. Stored because it is an
  -- INPUT to the tax figures below, so a later change to which regions we serve
  -- must not make an old row unexplainable.
  tax_region text not null,

  -- The SA103S boxes exactly as shown. Whole pounds, matching the form —
  -- these are the numbers the customer saw, not pence to be re-rounded.
  box9 integer not null,
  box20 integer not null,
  box21 integer not null,
  -- Nullable on the form's own "complete only if positive" rule.
  box28 integer,
  box31 integer,
  box38 integer not null,

  -- Integer pence, like every other money column in this schema.
  tax_due_pence bigint not null,
  overpaid_pence bigint not null,

  -- The expense breakdown behind box 20, including which components were
  -- WITHHELD and why. Withholding is not a nil claim, so a total alone cannot
  -- be reconstructed into an explanation later.
  expenses jsonb not null,
  -- How many confirmed claims made up the figure. Cheap to store, and it is the
  -- first thing anyone asks when a total looks wrong.
  claim_count integer not null,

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
  'Append-only record of a customer authorising a computed return figure, with the figure snapshotted. Latest per (lead_id, tax_year) wins.';
