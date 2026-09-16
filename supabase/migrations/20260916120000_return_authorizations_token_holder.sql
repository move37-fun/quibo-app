-- return_authorizations: let the holder of an upload token authorise their own figure.
--
-- ⚠️ NO NEW COLUMN — this table is ALREADY lead-scoped (`lead_id not null` since
-- 20260812100000). Only the attribution half needs to relax.
--
-- `profile_id` is documented as "WHO authorised. The attributable half of the
-- evidence." NULL now means: authorised by whoever held the upload token minted
-- for `lead_id`, with no verified session behind it. That is an honest statement
-- of what we actually know, and it is the same shape `live_question_answers`
-- took on 11 Sep 2026 for the identical reason.
--
-- ⛔ NEVER BACKFILLED, not even on adoption. This table is append-only
-- (`return_authorizations_append_only` blocks UPDATE and DELETE), and stamping a
-- profile onto a row authorised before that identity was proved would be
-- manufacturing attribution after the fact — precisely the property the
-- append-only rule exists to protect.
--
-- `lead_id` stays `not null`, so every row remains attributable to a case even
-- when it is not attributable to a person.
alter table public.return_authorizations
  alter column profile_id drop not null;

comment on column public.return_authorizations.profile_id is
  'The verified profile that authorised this figure, or NULL when it was authorised by the holder of the upload token for lead_id. Never backfilled — the table is append-only.';
