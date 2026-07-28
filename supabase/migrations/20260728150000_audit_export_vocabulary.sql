-- Extend the admin_audit_log vocabulary with `table_exported` (CSV export of a record
-- view) and the `table` subject type.
--
-- COMMENTS ONLY — no schema change. `action` and `subject_type` are deliberately not
-- CHECK-constrained (see 20260728120000_admin_audit_log.sql: a vocabulary drift would
-- take fail-closed file access down), so these comments are the only in-database record
-- of what the columns may contain. That makes them load-bearing documentation rather
-- than decoration, and it is why adding an action still ships a migration.
--
-- Nothing at runtime depends on this file: the new action writes correctly with or
-- without it.

comment on column public.admin_audit_log.action is
  'What was done. Vocabulary (mirrored by the AuditAction union in lib/admin/audit.ts, '
  'intentionally NOT CHECK-constrained — see the migration header): file_opened, '
  'message_sent, admin_invited, admin_role_changed, lead_status_changed, '
  'lead_owner_changed, lead_note_added, table_exported, signed_in, signed_out.';

comment on column public.admin_audit_log.subject_type is
  'What kind of thing was acted on: lead | file | message | profile | session | table. '
  'Mirrored by AuditSubjectType in lib/admin/audit.ts; not CHECK-constrained. '
  '`table` is a whole record view (a CSV export), whose subject_id is the table name '
  'and whose lead_id is null because the export spans many leads.';

-- Metadata shape for table_exported: { rowCount, columns, filtered }. rowCount and
-- columns are REPORTED BY THE BROWSER and cannot be verified server-side — the export
-- is serialised client-side from rows already loaded, so no server code produced the
-- file. Treat the count as indicative. `filtered` records only THAT a search was
-- active, never the search term, which could itself be a customer's email or phone.
