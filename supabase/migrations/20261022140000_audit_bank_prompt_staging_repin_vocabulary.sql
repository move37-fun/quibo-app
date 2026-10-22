-- The one-time staging bank-prompt repair writes a durable admin audit event.
-- No new permission or table is needed: the action column is intentionally text.
comment on column public.admin_audit_log.action is
  'Admin actions include bank_prompt_staging_repin (one-time audited staging repair of an existing batch prompt pin), bank_prompt_staging_repin_attribution (historical supplement), bank_prompt_staging_repin_attribution_correction (append-only correction of that supplement), ai_corpus_runner_action, and the existing admin action vocabulary.';
