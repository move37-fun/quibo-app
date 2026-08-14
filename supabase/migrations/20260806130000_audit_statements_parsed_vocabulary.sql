-- ---------------------------------------------------------------------------
-- Audit vocabulary: + statements_parsed
-- ---------------------------------------------------------------------------
--
-- POST /api/admin/bank-statements/[batchId]/parse now transmits a customer's bank
-- statement to Anthropic for transcription. That is the moment financial data
-- leaves this system for a third-party processor — a larger event than a staff
-- member reading the file, which is already covered by file_opened — so it
-- belongs in the trail. Written BEFORE the transmission and fail-closed: see the
-- route header for why the order inverts file-url's.
--
-- COMMENT ONLY — no schema change, no runtime effect. admin_audit_log.action is bare
-- `text` with no CHECK constraint (see 20260728120000_admin_audit_log.sql's header: a
-- vocabulary drift would take fail-closed file access down), so extending the vocabulary
-- means restating this comment and nothing else. The comment is the only in-database
-- record of the vocabulary, which is what makes it load-bearing rather than decoration.
--
-- Restated here rather than edited into 20260806120000_parsed_statements.sql: that
-- migration is already applied to quibo-test, so amending its text would leave the
-- deployed comment stale and diverge the file from the database that ran it.
--
-- `comment on` is last-writer-wins and CANNOT append. This file sorts last, so it is the
-- one that decides the final comment — the list below must therefore be the full SUPERSET
-- of every action, not just this branch's addition. Dropping one would silently erase it
-- from the deployed comment. The 13 inherited here were last restated by
-- 20260731120000_audit_upload_link_vocabulary.sql. Adding an action later means a NEW
-- migration restating the whole list again.
comment on column public.admin_audit_log.action is
  'What was done. Vocabulary (mirrored by the AuditAction union in lib/admin/audit.ts, '
  'intentionally NOT CHECK-constrained — see the migration header): file_opened, '
  'message_sent, admin_invited, admin_role_changed, profile_updated, '
  'lead_status_changed, lead_owner_changed, lead_note_added, table_exported, '
  'signed_in, signed_out, login_link_generated, upload_link_generated, '
  'statements_parsed.';
