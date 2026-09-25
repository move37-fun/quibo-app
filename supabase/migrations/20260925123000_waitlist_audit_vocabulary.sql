-- COMMENT ONLY. admin_audit_log.action is text without a CHECK constraint.
-- Restate the complete vocabulary because COMMENT ON replaces the prior value.
comment on column public.admin_audit_log.action is
  'What was done. One of: file_opened, message_sent, admin_invited, '
  'admin_role_changed, profile_updated, lead_status_changed, lead_owner_changed, '
  'lead_note_added, table_exported, signed_in, signed_out, login_link_generated, '
  'upload_link_generated, statements_parsed, categorise_proposed, thread_handled, '
  'customer_mfa_unenrolled, upload_link_revoked, categorise_overridden, '
  'whatsapp_opt_in_changed, waitlist_launch_batch, waitlist_invite_reviewed. '
  'Deliberately NOT a CHECK constraint: a vocabulary drift would break fail-closed '
  'audit writes. Keep in step with AuditAction in lib/admin/audit.ts by '
  're-commenting from a NEW migration.';
