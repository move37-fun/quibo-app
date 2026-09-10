-- Let the live-question artefacts belong to a LEAD until a verified session
-- claims the case.
--
-- WHY. `/upload/<token>` is now the destination every captured subbie lands on
-- (PR #527), and the next step is answering the questions the AI's proposals
-- raise. A token proves ownership of the LEAD; it never proves the identity of
-- the PERSON. But `vehicles`, `expense_method_locks` and
-- `live_question_answers` all carry `profile_id not null`, so a token surface
-- had nothing legitimate to write.
--
-- ⛔ THE OBVIOUS SHORTCUT — resolving a profile from the lead's email — IS
-- REJECTED, AND THIS COMMENT IS WHY IT MUST STAY REJECTED. `leads.email` is
-- typed at capture and NEVER verified, and `createCustomerAccount` reports
-- success for an account that ALREADY EXISTS. So one mistyped address at the
-- calculator — a real address belonging to someone else — would write that
-- subbie's vehicle roster and a PERMANENT method lock onto a stranger's
-- profile, visible to that stranger at their next legitimate sign-in. Scoping
-- to the lead cannot do this: a lead-scoped row is reachable only through the
-- token minted for that lead.
--
-- Per-person semantics resume the moment identity IS verified:
-- `lib/live-questions/promote.ts` moves these rows onto the adopting profile
-- when a magic-link-verified session first claims the case.
--
-- Full reasoning, and the three options that were declined, in
-- docs/superpowers/plans/2026-09-10-p5-token-review-and-question-surface.md.

-- ---------------------------------------------------------------------------
-- vehicles
-- ---------------------------------------------------------------------------

-- ⚠️ NO FOREIGN KEY ON lead_id, and this is deliberate rather than an omission.
--
-- Two independent reasons, either one sufficient:
--
-- 1. It matches every other owner column in this family. `profile_id` here and
--    on expense_method_locks / live_question_answers is FK-free on purpose
--    (see 20260812130100) — "history must not be nulled from under us by a
--    delete elsewhere" — and `live_question_answers.lead_id` is already a bare
--    uuid for the same reason. A lead-scoped vehicle is the same kind of fact.
--
-- 2. ⛔ `on delete cascade` — which is what a first draft of this migration
--    reached for — WOULD HAVE MADE EVERY SUCH LEAD UNDELETABLE. `vehicles`
--    carries a statement-level BEFORE DELETE trigger that raises
--    unconditionally (`tg_vehicles_no_delete`, 20260812130100), so a cascade
--    from `leads` would hit that trigger and abort the whole delete. The
--    failure would surface far away from here, in whatever finally implements
--    erasure, as "this lead cannot be erased" with nothing pointing back.
alter table public.vehicles
  alter column profile_id drop not null,
  add column if not exists lead_id uuid;

-- Exactly one owner, always. A row with neither is unreachable by any query
-- this app makes; a row with both would be promoted twice and could end up
-- contradicting itself about who declared the vehicle.
alter table public.vehicles
  drop constraint if exists vehicles_one_owner;
alter table public.vehicles
  add constraint vehicles_one_owner
  check ((profile_id is null) <> (lead_id is null));

-- Mirrors vehicles_profile_id_idx: the lead-scoped read is the same
-- "this owner's vehicles, oldest first" shape (see listVehicles).
create index if not exists vehicles_lead_id_idx
  on public.vehicles (lead_id, created_at);

comment on column public.vehicles.lead_id is
  'Owner while the case has only been proved by an upload token. Promoted to profile_id on first verified adoption; exactly one of the two is set.';

-- ---------------------------------------------------------------------------
-- expense_method_locks
-- ---------------------------------------------------------------------------

alter table public.expense_method_locks
  alter column profile_id drop not null,
  add column if not exists lead_id uuid;

alter table public.expense_method_locks
  drop constraint if exists expense_method_locks_one_owner;
alter table public.expense_method_locks
  add constraint expense_method_locks_one_owner
  check ((profile_id is null) <> (lead_id is null));

-- Same shape as expense_method_locks_profile_vehicle_idx — the lock lookup is
-- "this owner's locks for this vehicle, earliest first", and the vehicle has to
-- sit between the owner and the sort key.
create index if not exists expense_method_locks_lead_vehicle_idx
  on public.expense_method_locks (lead_id, vehicle_id, chosen_at);

-- ⚠️ THIS TABLE IS APPEND-ONLY AND STAYS SO. `tg_expense_method_locks_append_only`
-- blocks UPDATE as well as DELETE, so promotion CANNOT move a lock row. It
-- INSERTS a profile-scoped copy carrying the ORIGINAL `chosen_at`, and the
-- lead-scoped row remains as history. That is stronger evidence than a moved
-- row, not weaker: nothing is ever rewritten, and `listMethodLocks`' earliest-
-- per-vehicle reduction still returns the original choice.
comment on column public.expense_method_locks.lead_id is
  'Owner while the case has only been proved by an upload token. Promotion INSERTS a profile-scoped copy (this table is append-only); the lead-scoped row stays as history.';

-- ---------------------------------------------------------------------------
-- live_question_answers
-- ---------------------------------------------------------------------------

-- ⚠️ NO NEW COLUMN HERE — this table is ALREADY lead-scoped (`lead_id not null`
-- since 20260810120000). Only the attribution half needs to relax.
--
-- `profile_id` is documented as "WHO asserted this — the attributable half of
-- the evidence". NULL now means: asserted by whoever held the upload token
-- minted for `lead_id`, with no verified session behind it. That is an honest
-- statement of what we actually know, and it is the same shape as
-- `bank_statement_uploads.session_id` being NULL on the token door.
--
-- ⛔ IT IS NEVER BACKFILLED, not even on adoption. This table is append-only
-- (`tg_live_question_answers_append_only` blocks UPDATE), and stamping a
-- profile onto a row that was asserted before that identity was proved would
-- be manufacturing attribution after the fact — precisely the property the
-- append-only rule exists to protect. A token-given answer stays token-given
-- for ever.
alter table public.live_question_answers
  alter column profile_id drop not null;

comment on column public.live_question_answers.profile_id is
  'The verified profile that asserted this answer, or NULL when it was asserted by the holder of the upload token for lead_id. Never backfilled — the table is append-only.';
