-- Removal changes the evidence used by CIS confirmation and authorization.
-- Keep the version capable of carrying a removal suffix without invalidating
-- existing timestamp confirmations: the reader compares old values by instant.
alter table public.cis_review_confirmations
  alter column evidence_version type text using evidence_version::text;

-- A figure assembled while a document is removed must not be authorized and
-- charged. The route reads this revision before the figure; the trigger checks
-- it at insert under the same lead lock taken by remove_customer_document.
alter table public.return_authorizations
  add column document_removal_revision bigint not null default 0
  check (document_removal_revision >= 0);

create or replace function public.tg_return_authorizations_current_dispositions()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  current_revision bigint;
  current_removal_revision bigint;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.lead_id::text, 9172026)
  );

  select coalesce(max(disposition.seq), 0)
    into current_revision
  from public.transaction_dispositions as disposition
  where disposition.lead_id = new.lead_id;
  if current_revision <> new.disposition_revision then
    raise exception 'return authorization disposition revision is stale'
      using errcode = '40001';
  end if;

  select count(*) into current_removal_revision
    from public.customer_document_removals
    where lead_id = new.lead_id;
  if current_removal_revision <> new.document_removal_revision then
    raise exception 'return authorization document revision is stale'
      using errcode = '40001';
  end if;
  return new;
end;
$$;
revoke all on function public.tg_return_authorizations_current_dispositions()
  from public, anon, authenticated;

-- Legacy CIS rows have an empty files array and flat objects in Storage.
-- Materialize those direct children under the row lock before removing one.
-- New nested staged paths are never included in that legacy listing.
create or replace function public.remove_customer_document(
  p_lead_id uuid, p_bucket text, p_target_id uuid, p_path text
) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  bank_row public.bank_statement_uploads%rowtype;
  cis_row public.cis_documents%rowtype;
  active_files jsonb;
  remaining jsonb;
  replacement_id uuid;
  original_count integer;
  legacy_prefix text;
begin
  if p_lead_id is null or p_target_id is null or nullif(p_path, '') is null
    or p_bucket not in ('cis-statements', 'bank-statements') then
    raise exception 'Invalid document removal';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_lead_id::text, 1));
  perform pg_advisory_xact_lock(hashtextextended(p_lead_id::text, 9172026));
  if exists (select 1 from public.return_authorizations where lead_id = p_lead_id) then
    raise exception 'Return already authorised';
  end if;

  if p_bucket = 'cis-statements' then
    select * into cis_row from public.cis_documents
      where id = p_target_id and lead_id = p_lead_id for update;
    if not found or jsonb_typeof(cis_row.files) <> 'array' then
      raise exception 'Document not found';
    end if;
    active_files := cis_row.files;
    if jsonb_array_length(active_files) = 0 and not cis_row.manifest_locked then
      legacy_prefix := p_lead_id::text || '/' || cis_row.upload_token || '/';
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'name', regexp_replace(stored_object.name, '^.*/', ''),
          'path', stored_object.name
        ) order by stored_object.name
      ), '[]'::jsonb) into active_files
      from storage.objects as stored_object
      where stored_object.bucket_id = 'cis-statements'
        and stored_object.name like legacy_prefix || '%'
        and stored_object.name not like legacy_prefix || '%/%';
    end if;
    original_count := jsonb_array_length(active_files);
    select coalesce(jsonb_agg(value order by ordinality), '[]'::jsonb)
      into remaining
      from jsonb_array_elements(active_files) with ordinality
      where value->>'path' is distinct from p_path;
    if original_count - jsonb_array_length(remaining) <> 1 then
      raise exception 'Document not found';
    end if;
    update public.cis_documents set files = remaining,
      manifest_locked = true, removal_version = removal_version + 1
      where id = p_target_id;
  else
    select * into bank_row from public.bank_statement_uploads
      where id = p_target_id and lead_id = p_lead_id
      and superseded_at is null for update;
    if not found then raise exception 'Document not found'; end if;
    original_count := jsonb_array_length(bank_row.files);
    select coalesce(jsonb_agg(value order by ordinality), '[]'::jsonb)
      into remaining
      from jsonb_array_elements(bank_row.files) with ordinality
      where value->>'path' is distinct from p_path;
    if original_count - jsonb_array_length(remaining) <> 1 then
      raise exception 'Document not found';
    end if;
    update public.bank_statement_uploads set superseded_at = now()
      where id = p_target_id;
    if jsonb_array_length(remaining) > 0 then
      insert into public.bank_statement_uploads (
        lead_id, session_id, account_label, bank_account_id,
        card_account_id, period_start, period_end, files, file_count,
        consent, consent_at, uploaded_at
      ) values (
        bank_row.lead_id, bank_row.session_id, bank_row.account_label,
        bank_row.bank_account_id, bank_row.card_account_id,
        bank_row.period_start, bank_row.period_end, remaining,
        jsonb_array_length(remaining), bank_row.consent,
        bank_row.consent_at, now()
      ) returning id into replacement_id;
    end if;
  end if;

  delete from public.document_fingerprints
    where lead_id = p_lead_id and bucket = p_bucket and path = p_path;
  insert into public.customer_document_removals (
    lead_id, bucket, target_id, file_path, replacement_batch_id
  ) values (p_lead_id, p_bucket, p_target_id, p_path, replacement_id);
  return jsonb_build_object('replacementBatchId', replacement_id);
end $$;
revoke all on function public.remove_customer_document(uuid, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.remove_customer_document(uuid, text, uuid, text)
  to service_role;
