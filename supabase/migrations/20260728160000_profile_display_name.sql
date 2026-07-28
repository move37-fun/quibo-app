-- Display name + avatar for admin profiles.
--
-- Until now `profiles` carried only id / email / role / invited_by, so every
-- staff-facing surface had to invent a label: the sidebar and /admin/admins showed
-- the raw email, while the lead owner picker and the note timeline showed the email
-- local-part (lib/admin/display-name.ts). Neither is a name anyone chose, and the
-- same person appeared two different ways in one session.
--
-- Both columns are nullable and stay null until the person sets them on
-- /admin/profile — the app resolves display_name -> email local-part -> short id, so
-- an unset name is a supported state, not a gap to backfill.
--
-- No RLS or grant changes: public.profiles already has RLS enabled with NO policies
-- and anon/authenticated grants revoked (20260722120000_admin_profiles.sql). New
-- columns inherit that; reads and writes go through the service role only.
--
-- Idempotent throughout (`add column if not exists` + pg_constraint guards) so a
-- re-run, or a database where this was applied by hand, still succeeds under
-- `db push`.

alter table public.profiles
  add column if not exists display_name text,
  add column if not exists avatar_url text;

-- Length backstops only — the app-side source of truth is lib/admin/profile-fields.ts
-- (which additionally requires https for the avatar, something a CHECK would have to
-- restate as a fragile LIKE pattern). Same lockstep rule as leads.status <->
-- lib/admin/lead-status.ts: change the limit here and there together.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_display_name_length_check'
  ) then
    alter table public.profiles
      add constraint profiles_display_name_length_check
        check (display_name is null or char_length(display_name) <= 80);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'profiles_avatar_url_length_check'
  ) then
    alter table public.profiles
      add constraint profiles_avatar_url_length_check
        check (avatar_url is null or char_length(avatar_url) <= 2048);
  end if;
end
$$;

comment on column public.profiles.display_name is
  'Human name this admin chose for themselves on /admin/profile. Null until set; resolution order is display_name -> email local-part -> short id (lib/admin/display-name.ts). Max 80 chars, mirrored in lib/admin/profile-fields.ts.';
comment on column public.profiles.avatar_url is
  'Optional https URL to an avatar image, set by the admin on /admin/profile. There is no upload path — this is a link, not a Storage object. Rendered with next/image unoptimized so the URL is never proxied through the Worker image optimizer. Max 2048 chars.';

-- ---------------------------------------------------------------------------
-- Audit vocabulary: + profile_updated
-- ---------------------------------------------------------------------------

-- Editing an admin's display name rewrites how they are attributed on every note
-- and every owner field they touch, retroactively — so it belongs in the trail
-- alongside admin_invited and admin_role_changed.
--
-- Restated here rather than edited into 20260728120000_admin_audit_log.sql: that
-- migration has already run, so amending its text would leave the deployed comment
-- stale. The column is deliberately not CHECK-constrained (see that migration's
-- header), so extending the vocabulary is a comment change only.
--
-- ⚠ `table_exported` is listed although it is NOT in develop's AuditAction union yet.
-- It comes from the parallel audit-export branch (20260728150000_audit_export_vocabulary),
-- which is already applied to the shared test project. `comment on` is last-writer-wins
-- and cannot append, so two branches each restating "their" vocabulary would silently
-- drop the other's action. Listing the UNION means whichever order the two land in, the
-- final comment is a superset rather than a regression. If that branch is abandoned,
-- drop `table_exported` from this list and from AuditAction together.
comment on column public.admin_audit_log.action is
  'What was done. Vocabulary (mirrored by the AuditAction union in lib/admin/audit.ts, '
  'intentionally NOT CHECK-constrained — see the migration header): file_opened, '
  'message_sent, admin_invited, admin_role_changed, profile_updated, '
  'lead_status_changed, lead_owner_changed, lead_note_added, table_exported, '
  'signed_in, signed_out.';
