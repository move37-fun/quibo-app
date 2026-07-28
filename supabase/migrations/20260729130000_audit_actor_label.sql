-- Correct the actor_email column comment: /admin/audit now resolves a display name.
--
-- COMMENT ONLY. No DDL, no data change, nothing to verify against a database — the
-- statement below is the entire migration.
--
-- 20260728120000_admin_audit_log.sql closed with "The audit view reads this rather than
-- joining profiles." That was true when written: profiles had no display_name, so the
-- denormalised email WAS the best label available. 20260728160000_profile_display_name
-- added the column and routed every staff-facing surface through one precedence chain
-- (display_name -> email local-part -> short id, lib/admin/display-name.ts), and the
-- audit view has now joined them — so the sentence has become an instruction pointing
-- the wrong way for the next person reading the schema.
--
-- Restated here rather than edited into that migration: it has already run, so amending
-- its text would leave the deployed comment stale. Same reason 20260728150000 and
-- 20260728160000 restated the `action` vocabulary instead of editing it in place.
--
-- What did NOT change, and must not: actor_email is still written on every row and is
-- still the durable record. The view treats it as the FALLBACK, not the value. actor_id
-- deliberately has no FK (see the 20260728120000 header), so a deleted admin resolves to
-- no live profile — and this column is what keeps those rows attributable instead of
-- rendering "—". Never denormalise display_name here to shortcut that: the append-only
-- trigger means a name frozen at write time could never be corrected.

comment on column public.admin_audit_log.actor_email is
  'The actor''s email, denormalised at write time so the trail stays attributable '
  'after the profile (and its auth.users row) is deleted. The audit view prefers the '
  'live profile label (profiles.display_name, via lib/admin/display-name.ts) and reads '
  'this as the fallback when actor_id resolves to no profile; it is also shown as its '
  'own column, since display_name is self-chosen and not unique.';
