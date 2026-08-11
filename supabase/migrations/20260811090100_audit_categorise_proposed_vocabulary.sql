-- Audit vocabulary: 'categorise_proposed' joins the AuditAction union in
-- lib/admin/audit.ts. Recorded because it is the moment a customer's transaction
-- narratives leave this system for a third-party processor — a separate
-- disclosure from 'statements_parsed', behind its own gate.
--
-- COMMENT ONLY. admin_audit_log deliberately has NO CHECK on `action`: a
-- vocabulary drift would take fail-closed file access down, so the TS union plus
-- this comment are the source of truth. Adding a constraint here would reverse
-- that decision.

comment on column public.admin_audit_log.action is
  'What happened: file_opened | message_sent | admin_invited | admin_role_changed | profile_updated | lead_status_changed | lead_owner_changed | lead_note_added | table_exported | signed_in | signed_out | login_link_generated | upload_link_generated | statements_parsed | categorise_proposed. No CHECK constraint on purpose — see lib/admin/audit.ts.';
