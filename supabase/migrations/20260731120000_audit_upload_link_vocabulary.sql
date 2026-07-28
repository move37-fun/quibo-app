-- ---------------------------------------------------------------------------
-- Audit vocabulary: + upload_link_generated
-- ---------------------------------------------------------------------------
--
-- An admin can now mint a tokenised CIS upload link for a lead from the lead detail page
-- (POST /api/admin/cis-documents/link, surfaced in the CIS documents card). That link is a
-- 14-day capability to submit a subcontractor's UTR, NI number, date of birth, address and
-- statements, so it belongs in the trail for the same reason login_link_generated does: a
-- credential was created. Minting was previously curl-only via the CIS_OPS_TOKEN endpoint,
-- which writes no trail at all.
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
-- from the deployed comment. The 12 inherited here were last restated by
-- 20260730120000_audit_login_link_vocabulary.sql. Adding an action later means a NEW
-- migration restating the whole list again.
comment on column public.admin_audit_log.action is
  'What was done. Vocabulary (mirrored by the AuditAction union in lib/admin/audit.ts, '
  'intentionally NOT CHECK-constrained — see the migration header): file_opened, '
  'message_sent, admin_invited, admin_role_changed, profile_updated, '
  'lead_status_changed, lead_owner_changed, lead_note_added, table_exported, '
  'signed_in, signed_out, login_link_generated, upload_link_generated.';
