-- Validated model assignment and code decision are separate facts. The former
-- can differ from the final proposal when the deny list or confidence rule wins.
comment on column public.admin_audit_log.action is
  'What was done. Current actions: file_opened, message_sent, admin_invited, '
  'admin_role_changed, profile_updated, lead_owner_changed, lead_note_added, '
  'table_exported, signed_in, signed_out, login_link_generated, '
  'upload_link_generated, statements_parsed, categorise_proposed, thread_handled, '
  'customer_mfa_unenrolled, upload_link_revoked, categorise_overridden, '
  'whatsapp_opt_in_changed, waitlist_launch_batch, waitlist_invite_reviewed, '
  'ai_test_case_created, ai_test_documents_uploaded, ai_test_run_started, '
  'ai_prompt_draft_saved. No CHECK constraint so audited writes cannot be blocked by vocabulary drift.';
alter table public.categorize_proposals
  add column model_category text,
  add column model_confidence text check (model_confidence in ('high','medium','low')),
  add column model_reason text,
  add column model_personal_reason text,
  add column code_override text;

comment on column public.categorize_proposals.model_reason is
  'Validated short customer-safe merchant-group sentence supplied by the model; not hidden reasoning.';
comment on column public.categorize_proposals.code_override is
  'Code-owned adjustment to a validated model assignment, distinct from staff and customer choices.';
