-- The manually maintained lead pipeline was unused as a source of truth and could
-- contradict uploaded documents, declarations, and payments. Keep ownership and
-- notes; remove only the status column and its dependent constraint and index.
-- Release order: deploy the application code that no longer reads/writes these
-- columns first, then apply this migration in a separate release. The standard
-- deploy workflow runs migrations before the Worker and is unsafe for both changes
-- in a single release.
drop index if exists public.leads_status_idx;
alter table public.leads drop constraint if exists leads_status_check;
alter table public.leads drop column if exists status;

-- The note discriminator existed only to distinguish manually assigned status
-- transitions. Preserve every note's body, author, and timestamp while dropping
-- the now-unused discriminator. Historical audit rows remain untouched.
alter table public.lead_notes drop column if exists kind;

comment on table public.lead_notes is
  'Per-lead notes timeline, including historical transition text. Server-only with RLS and no client policies.';

-- COMMENT ON replaces the complete description. Historical audit rows are kept;
-- this lists the actions the application can write after the removal.
comment on column public.admin_audit_log.action is
  'What was done. Current actions: file_opened, message_sent, admin_invited, '
  'admin_role_changed, profile_updated, lead_owner_changed, lead_note_added, '
  'table_exported, signed_in, signed_out, login_link_generated, '
  'upload_link_generated, statements_parsed, categorise_proposed, thread_handled, '
  'customer_mfa_unenrolled, upload_link_revoked, categorise_overridden, '
  'whatsapp_opt_in_changed, waitlist_launch_batch, waitlist_invite_reviewed. '
  'No CHECK constraint so audited writes cannot be blocked by vocabulary drift.';
