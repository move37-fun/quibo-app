-- Re-key the mileage-vs-actuals method lock to the VEHICLE, not the person.
--
-- RENAMED 12 Aug 2026, from version 20260812130000 to 20260812150000. It merged
-- (#264) carrying the same 14-digit version as 20260812130000_leads_cohort.sql
-- (#262); the two PRs were green independently and the collision only existed
-- once both were on develop. `version` is the PRIMARY KEY of
-- supabase_migrations.schema_migrations, so `db push` would have aborted on the
-- second one — and because migrations run BEFORE the worker ships, that strands
-- the environment on stale code with every later migration skipped. Renaming was
-- safe because neither file had been applied to any project yet (checked against
-- quibo-test, whose newest row was 20260812120000); `--include-all` in deploy.yml
-- tolerates the resulting out-of-order insert. Never rename an APPLIED migration.
--
-- WHY THIS CHANGED. 20260810130000 keyed the lock on profile_id and said so in
-- its comment, because the only rule recorded from Aaron at the time was "do not
-- switch between mileage and actuals from year to year". He ruled on 2026-08-10
-- that HMRC's published rule governs instead: "hmrc one is correct, mine was
-- more broad. If it's easy to build the split per hmrc then I think we do that."
--
-- The rule now implemented, quoted from gov.uk:
--   "Once you use the flat rates for a vehicle, you must continue to do so as
--    long as you use that vehicle for your business"
--   "You do not have to use flat rates for all your vehicles."
--
-- So the lock is per (person, vehicle). Two cases the old key got wrong: a
-- subbie who changes van mid-claim (a new vehicle is a fresh choice, not the
-- old lock), and a subbie with two vehicles (mileage on one, actual costs on
-- the other, at the same time).
--
-- NO BACKFILL, and that is checked rather than assumed: expense_method_locks
-- held 0 rows on quibo-test and does not exist at all on quibo-live (the
-- develop -> main release carrying 20260810130000 has never merged). So
-- vehicle_id is NOT NULL from the outset with no data migration — and the
-- append-only trigger, which would have blocked an UPDATE-based backfill, never
-- has to be dropped and recreated.

-- The vehicle roster. One row per vehicle a person tells us they use for work.
--
-- The label is the CUSTOMER'S OWN words ("White Transit"), not a registration
-- number. A reg is DVLA-identifiable personal data and nothing here needs to
-- identify the vehicle to anyone but its owner — the label exists so a returning
-- subbie can answer "is this the same vehicle as last year?" at all.
create table if not exists public.vehicles (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null,
  label text not null check (length(btrim(label)) between 1 and 60),
  created_at timestamptz not null default now()
);

create index if not exists vehicles_profile_id_idx
  on public.vehicles (profile_id, created_at);

alter table public.vehicles enable row level security;
revoke all on public.vehicles from anon, authenticated;

-- DELETE is blocked, UPDATE is not — the asymmetry is the point.
--
-- Deleting a vehicle would orphan the method lock that points at it, and that
-- lock is the evidence of a regulated choice ("this person chose mileage for
-- this vehicle in 2025/26"), promised in the HMRC-enquiry backup pack. Renaming
-- a vehicle is a correction to a human label and destroys nothing, so unlike
-- expense_method_locks below this table is NOT append-only.
create or replace function public.tg_vehicles_no_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'vehicles cannot be deleted — a method lock points at them (attempted %)', tg_op;
end;
$$;

drop trigger if exists vehicles_no_delete on public.vehicles;
create trigger vehicles_no_delete
  before delete on public.vehicles
  for each statement execute function public.tg_vehicles_no_delete();

revoke all on function public.tg_vehicles_no_delete() from public, anon, authenticated;

comment on table public.vehicles is
  'Work vehicles a person has declared. Customer-supplied label, never a registration number. Not deletable: expense_method_locks references these rows.';

-- The lock gains its vehicle dimension.
--
-- FK WITH `on delete restrict`, unlike profile_id on this table and on
-- live_question_answers, which are deliberately FK-free so history cannot be
-- nulled from under us by a delete elsewhere. That reasoning does not apply
-- here: the referenced table forbids DELETE outright (trigger above), so the FK
-- can only ever add integrity — it stops a lock pointing at a vehicle that was
-- never created, which on a per-vehicle lock is the difference between "this van
-- is on mileage" and "some van is on mileage".
alter table public.expense_method_locks
  add column if not exists vehicle_id uuid not null
    references public.vehicles (id) on delete restrict;

-- The lookup is now "this person's locks for this vehicle, earliest first"
-- (see listMethodLocks in lib/live-questions/store.ts), so the vehicle has to
-- sit in the index between the profile and the sort key.
drop index if exists public.expense_method_locks_profile_id_idx;
create index if not exists expense_method_locks_profile_vehicle_idx
  on public.expense_method_locks (profile_id, vehicle_id, chosen_at);

-- NO UNIQUE CONSTRAINT on (profile_id, vehicle_id), deliberately. The table
-- stays append-only, so re-answering the method question writes a NEW row; the
-- current lock is the EARLIEST row per vehicle, picked in the store. A unique
-- constraint would turn a harmless re-answer into a 500.

comment on table public.expense_method_locks is
  'Append-only mileage-vs-actuals choice, keyed on (person, VEHICLE) per HMRC''s published rule — a person may run mileage on one vehicle and actual costs on another.';
