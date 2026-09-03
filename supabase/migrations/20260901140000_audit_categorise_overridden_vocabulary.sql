-- Vocabulary only: add `categorise_overridden` to admin_audit_log.action.
--
-- The column has NO CHECK constraint, deliberately -- a vocabulary drift would take
-- fail-closed file access down with it -- so the enumeration lives in the column
-- COMMENT and in AuditAction in lib/admin/audit.ts, and the two are kept in step by
-- re-commenting from a new migration. An applied migration will not run again, so
-- editing an earlier one changes nothing.
--
-- The new action records an admin correcting a category the model proposed. Worth a
-- trail because it changes what a CUSTOMER is asked about their own tax return -- but
-- note it is not a disclosure, nothing leaves the system, and the route is therefore
-- not fail-closed on this row: `categorise_proposals.proposed_by` carries who, in the
-- same insert as the change itself.
comment on column public.admin_audit_log.action is
  'What was done. One of: file_opened, message_sent, admin_invited, '
  'admin_role_changed, profile_updated, lead_status_changed, lead_owner_changed, '
  'lead_note_added, table_exported, signed_in, signed_out, login_link_generated, '
  'upload_link_generated, statements_parsed, categorise_proposed, thread_handled, '
  'customer_mfa_unenrolled, upload_link_revoked, categorise_overridden. Deliberately '
  'NOT a CHECK constraint: a vocabulary drift would break fail-closed audit writes, '
  'and a refused audit row means a refused disclosure. Keep in step with AuditAction '
  'in lib/admin/audit.ts by re-commenting from a NEW migration.';
