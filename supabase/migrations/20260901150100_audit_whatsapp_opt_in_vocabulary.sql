-- ---------------------------------------------------------------------------
-- Audit vocabulary: + whatsapp_opt_in_changed
-- ---------------------------------------------------------------------------
--
-- An admin can now record or restore a lead's WhatsApp permission (PATCH
-- /api/admin/leads/[id]/whatsapp-opt-in). Recorded because it is a decision about
-- a real person's consent taken on their behalf: afterwards, either we are
-- messaging someone whose row said no, or we have stopped messaging someone who
-- never asked us to. Neither should be attributable to nobody.
--
-- The CUSTOMER-initiated half of the same change (replying STOP or START, handled
-- in app/api/twilio/incoming) is NOT in this vocabulary and must not be added to
-- it: this table is the ADMIN action trail, and a row whose actor is a customer
-- would make "who did this" ambiguous for every reader. Both halves land in
-- public.whatsapp_consent_events instead, which is the consent history proper and
-- carries `source` to tell them apart.
--
-- COMMENT ONLY — no schema change, no runtime effect. admin_audit_log.action is
-- bare `text` with no CHECK constraint (a vocabulary drift would break fail-closed
-- audit writes, and a refused audit row means a refused disclosure), so extending
-- the vocabulary means restating this comment and nothing else.
--
-- Restated here rather than edited into an earlier migration: those have already
-- run, so amending their text would leave the deployed comment stale.
--
-- `comment on` is last-writer-wins and CANNOT append. This file sorts last, so it
-- is the one that decides the final comment — the list below must therefore be the
-- full SUPERSET of every action, not just this branch's addition. The 19 inherited
-- here were last restated by
-- 20260901140000_audit_categorise_overridden_vocabulary.sql, which landed on
-- develop while this branch was open; `categorise_overridden` is carried forward
-- from it. Adding an action later means a NEW migration restating the whole list
-- again.
comment on column public.admin_audit_log.action is
  'What was done. One of: file_opened, message_sent, admin_invited, '
  'admin_role_changed, profile_updated, lead_status_changed, lead_owner_changed, '
  'lead_note_added, table_exported, signed_in, signed_out, login_link_generated, '
  'upload_link_generated, statements_parsed, categorise_proposed, thread_handled, '
  'customer_mfa_unenrolled, upload_link_revoked, categorise_overridden, '
  'whatsapp_opt_in_changed. Deliberately NOT a CHECK constraint: a vocabulary '
  'drift would break fail-closed audit writes, and a refused audit row means a '
  'refused disclosure. Keep in step with AuditAction in lib/admin/audit.ts by '
  're-commenting from a NEW migration.';
