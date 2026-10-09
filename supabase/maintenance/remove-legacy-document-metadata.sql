-- Run only AFTER the identifier-free app and compatibility migration have deployed
-- to the target environment. Kept outside migrations because CI runs migrations
-- before replacing the worker; an automatic column drop would break the old worker.
begin;
lock table public.cis_documents in access exclusive mode;
-- Preserve submissions completed by an older worker during the rollout.
do $$
begin
  if exists(select 1 from information_schema.columns where table_schema = 'public'
    and table_name = 'cis_documents' and column_name = 'submitted_at') then
    execute 'update public.cis_documents set
      identity_claimed = identity_claimed or submitted_at is not null,
      statements_received_at = coalesce(statements_received_at, submitted_at)';
  end if;
end $$;
update public.filing_drafts set
  values = values - 'utr' - 'nino', review_digest = null
where values ?| array['utr', 'nino'];
do $$
begin
  if not exists(select 1 from pg_constraint where conrelid = 'public.filing_drafts'::regclass
    and conname = 'filing_drafts_no_tax_identifiers') then
    alter table public.filing_drafts add constraint filing_drafts_no_tax_identifiers
      check (not (values ?| array['utr', 'nino']));
  end if;
end $$;
drop function if exists public.read_cis_documents_pii(text, text);
drop function if exists public.save_cis_documents_pii(text, text, text, text, text, text, text, text, text, text);
alter table public.cis_documents
  drop column if exists utr_encrypted, drop column if exists ni_encrypted, drop column if exists submitted_at;
alter table public.bank_statement_uploads
  drop column if exists period_start, drop column if exists period_end;
commit;
