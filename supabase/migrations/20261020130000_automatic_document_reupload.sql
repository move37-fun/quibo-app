-- An automatic replacement consumes its allowance durably. A customer's new
-- selection starts with a fresh allowance, even when it contains identical bytes.
alter table public.documents add column automatic_retry_used boolean not null default false;

-- A retry already granted to an older client has consumed the same allowance.
update public.documents d set automatic_retry_used=true
  where exists(select 1 from public.document_parse_retries r where r.document_id=d.id);

create function public.replace_failed_customer_document(
  p_lead_id uuid, p_document_id uuid, p_file jsonb, p_automatic boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.documents%rowtype;
  v_batch public.document_batches%rowtype;
  v_new_batch uuid := gen_random_uuid();
  v_new_document uuid := gen_random_uuid();
  v_sibling public.documents%rowtype;
begin
  -- Match pipeline admission/removal/authorisation lock ordering. Two tabs or
  -- stale requests can never replace the same active document twice.
  perform pg_catalog.pg_advisory_xact_lock(24160001,1);
  perform pg_catalog.pg_advisory_xact_lock(24160001,2);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_lead_id::text,1));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_lead_id::text,9172026));
  perform 1 from public.payments where lead_id=p_lead_id for update;
  if exists(select 1 from public.payments where lead_id=p_lead_id and status='succeeded')
    or exists(select 1 from public.return_authorizations where lead_id=p_lead_id) then
    raise exception 'Return already authorised';
  end if;
  select d.* into v_old from public.documents d join public.document_batches b on b.id=d.batch_id
    where d.id=p_document_id and d.lead_id=p_lead_id and d.removed_at is null
      and b.superseded_at is null for update of d;
  if not found then raise exception 'Document not found'; end if;
  select * into v_batch from public.document_batches where id=v_old.batch_id for update;
  -- Claims are immutable and scoped to batch/index. Never move a sibling while
  -- its old worker can still finish or a new worker could claim it a second time.
  if exists(select 1 from public.document_pipeline_steps where outcome='claimed'
    and lease_expires_at>clock_timestamp() and (batch_id=v_batch.id
      or (v_old.document_type='cis' and upload_link_id=v_batch.upload_link_id))) then
    return jsonb_build_object('pending',true);
  end if;
  if p_automatic is null or (p_automatic and v_old.automatic_retry_used) then
    raise exception 'Automatic retry already used';
  end if;
  if not exists(select 1 from public.document_parse_attempts where document_id=v_old.id and outcome='failed')
    or exists(select 1 from public.document_parse_attempts where document_id=v_old.id and outcome='reconciled')
    or exists(select 1 from public.statement_file_decisions where batch_id=v_batch.id
      and file_path=v_old.storage_path and action='hold') then
    raise exception 'Document has not failed';
  end if;
  if nullif(p_file->>'path','') is null or p_file->>'path'=v_old.storage_path
    or nullif(p_file->>'name','') is null or p_file->>'type'<>'application/pdf'
    or (p_file->>'sha256') !~ '^[0-9a-f]{64}$' or (p_file->>'size')::bigint<0
    or (p_automatic and (p_file->>'sha256' is distinct from v_old.sha256)) then
    raise exception 'Invalid replacement';
  end if;
  -- The caller stores the new private object first. The old manifest, bytes and
  -- immutable reading evidence survive any failure of this single transaction.
  insert into public.document_batches(id,lead_id,upload_link_id,intake_kind,session_id,
    account_label,bank_account_id,card_account_id,consent,consent_at,removal_version,uploaded_at)
  values(v_new_batch,p_lead_id,v_batch.upload_link_id,v_batch.intake_kind,v_batch.session_id,
    v_batch.account_label,v_batch.bank_account_id,v_batch.card_account_id,
    v_batch.consent,v_batch.consent_at,v_batch.removal_version+1,v_batch.uploaded_at);
  update public.documents set removed_at=now() where id=v_old.id;
  insert into public.documents(id,lead_id,batch_id,document_type,file_index,storage_bucket,
    storage_path,name,mime_type,size_bytes,sha256,automatic_retry_used)
  values(v_new_document,p_lead_id,v_new_batch,v_old.document_type,v_old.file_index,v_old.storage_bucket,
    p_file->>'path',p_file->>'name',p_file->>'type',(p_file->>'size')::bigint,
    p_file->>'sha256',p_automatic);
  -- Keep the receipt/index order stable so another file's selected replacement
  -- is not remounted by a batch reorder. Move siblings by stable ID: successful AI readings are reused, while every
  -- still-unread file remains independently eligible for its first attempt.
  for v_sibling in select * from public.documents where batch_id=v_batch.id
    and removed_at is null order by file_index,id
  loop
    update public.documents set batch_id=v_new_batch where id=v_sibling.id;
    update public.document_parse_retries set batch_id=v_new_batch where document_id=v_sibling.id;
    insert into public.statement_file_decisions(lead_id,batch_id,file_index,file_path,source_type,action,decided_at)
      select p_lead_id,v_new_batch,v_sibling.file_index,file_path,source_type,action,decided_at
      from public.statement_file_decisions where batch_id=v_batch.id
        and file_path=v_sibling.storage_path and action='hold';
  end loop;
  update public.document_batches set superseded_at=now() where id=v_batch.id;
  insert into public.document_pipeline_queue(batch_id,state,reason)
    values(v_batch.id,'blocked','batch_superseded')
    on conflict(batch_id) do update set state='blocked',reason='batch_superseded';
  delete from public.document_fingerprints where lead_id=p_lead_id
    and bucket=v_old.storage_bucket and path=v_old.storage_path;
  insert into public.document_fingerprints(lead_id,sha256,bucket,path,name,account_label,received_at)
    values(p_lead_id,p_file->>'sha256',v_old.storage_bucket,p_file->>'path',
      p_file->>'name',v_batch.account_label,now());
  return jsonb_build_object('documentId',v_new_document,'batchId',v_new_batch,
    'uploadLinkId',v_batch.upload_link_id);
end $$;
revoke all on function public.replace_failed_customer_document(uuid,uuid,jsonb,boolean)
  from public,anon,authenticated;
grant execute on function public.replace_failed_customer_document(uuid,uuid,jsonb,boolean) to service_role;

-- Older clients cannot bypass the replacement allowance through the legacy button.
create or replace function public.request_canonical_bank_parse_retry(
  p_document_id uuid,p_batch_id uuid,p_lead_id uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_document public.documents%rowtype;
  v_attempt public.document_parse_attempts%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(24160001,1);
  select * into v_document from public.documents
    where id=p_document_id and batch_id=p_batch_id and lead_id=p_lead_id
      and document_type in ('bank','credit_card') and removed_at is null;
  if not found or v_document.automatic_retry_used or exists(select 1 from public.document_batches
    where id=p_batch_id and superseded_at is not null) then
    return jsonb_build_object('ok',false);
  end if;
  perform 1 from public.payments where lead_id=p_lead_id for update;
  if exists(select 1 from public.payments where lead_id=p_lead_id and status='succeeded')
    or exists(select 1 from public.return_authorizations where lead_id=p_lead_id)
    or exists(select 1 from public.statement_file_decisions
      where batch_id=p_batch_id and file_index=v_document.file_index and action='hold') then
    return jsonb_build_object('ok',false);
  end if;
  if exists(select 1 from public.document_parse_retries where document_id=p_document_id) then
    return jsonb_build_object('ok',exists(select 1 from public.document_parse_retries
      where document_id=p_document_id and claimed_at is null));
  end if;
  if (select count(*) from public.document_pipeline_steps where batch_id=p_batch_id)>=29
    or exists(select 1 from public.document_pipeline_steps
      where batch_id=p_batch_id and outcome='claimed')
    or exists(select 1 from public.categorize_proposals where batch_id=p_batch_id) then
    return jsonb_build_object('ok',false);
  end if;
  select * into v_attempt from public.document_parse_attempts
    where document_id=p_document_id order by parsed_at desc,id desc limit 1;
  if not found or v_attempt.outcome<>'failed'
    or v_attempt.recon_code is distinct from 'invalid_response'
    or coalesce(v_attempt.detail,'') like 'source_mismatch:%' then
    return jsonb_build_object('ok',false);
  end if;
  update public.documents set automatic_retry_used=true where id=p_document_id;
  insert into public.document_parse_retries(document_id,batch_id)
    values(p_document_id,p_batch_id);
  insert into public.document_pipeline_queue(batch_id,state,reason,next_attempt_at,give_up_at)
    values(p_batch_id,'pending',null,clock_timestamp(),clock_timestamp()+interval '30 minutes')
    on conflict(batch_id) do update set state='pending',reason=null,
      next_attempt_at=excluded.next_attempt_at,give_up_at=excluded.give_up_at;
  return jsonb_build_object('ok',true);
end $$;
revoke all on function public.request_canonical_bank_parse_retry(uuid,uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.request_canonical_bank_parse_retry(uuid,uuid,uuid)
  to service_role;
