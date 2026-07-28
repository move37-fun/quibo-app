-- ---------------------------------------------------------------------------
-- Audit vocabulary: + login_link_generated
-- ---------------------------------------------------------------------------
--
-- An admin can now mint a single-use sign-in link for an existing staff profile
-- (POST /api/admin/login-link, surfaced as a row action on /admin/admins). That is a
-- second route into someone's account which bypasses their inbox entirely, so it belongs
-- in the trail alongside admin_invited and admin_role_changed.
--
-- COMMENT ONLY — no schema change, no runtime effect. admin_audit_log.action is bare
-- `text` with no CHECK constraint (see 20260728120000_admin_audit_log.sql's header: a
-- vocabulary drift would take fail-closed file access down), so extending the vocabulary
-- means restating this comment and nothing else. The comment is the only in-database
-- record of the vocabulary, which is what makes it load-bearing rather than decoration.
--
-- Restated here rather than edited into an earlier migration: those have already run, so
-- amending their text would leave the deployed comment stale.
--
-- `comment on` is last-writer-wins and CANNOT append. This file sorts last, so it is the
-- one that decides the final comment — the list below must therefore be the full SUPERSET
-- of every action, not just this branch's addition. Dropping one would silently erase it
-- from the deployed comment. The 11 inherited here were last restated by
-- 20260728160000_profile_display_name.sql. Adding an action later means a NEW migration
-- restating the whole list again.
comment on column public.admin_audit_log.action is
  'What was done. Vocabulary (mirrored by the AuditAction union in lib/admin/audit.ts, '
  'intentionally NOT CHECK-constrained — see the migration header): file_opened, '
  'message_sent, admin_invited, admin_role_changed, profile_updated, '
  'lead_status_changed, lead_owner_changed, lead_note_added, table_exported, '
  'signed_in, signed_out, login_link_generated.';
