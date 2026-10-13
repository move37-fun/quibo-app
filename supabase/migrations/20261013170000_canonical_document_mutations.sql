-- Canonical removal moves surviving document identities to a replacement batch.
-- Their immutable parse attempts stay attached to the document IDs.
create function public.remove_canonical_customer_document(
  p_lead_id uuid, p_bucket text, p_target_id uuid, p_path text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_batch public.document_batches%rowtype;
  v_document public.documents%rowtype;
  v_replacement uuid;
  v_index integer := 0;
  v_remaining public.documents%rowtype;
begin
  if p_lead_id is null or p_target_id is null or nullif(p_path,'') is null
    or p_bucket not in ('cis-statements','bank-statements') then
    raise exception 'Invalid document removal';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_lead_id::text,1));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_lead_id::text,9172026));
  perform 1 from public.payments where lead_id=p_lead_id for update;
  if exists(select 1 from public.payments where lead_id=p_lead_id and status='succeeded')
    or exists(select 1 from public.return_authorizations where lead_id=p_lead_id) then
    raise exception 'Return already authorised';
  end if;
  select d.* into v_document from public.documents d
    join public.document_batches b on b.id=d.batch_id
    where d.lead_id=p_lead_id and d.storage_bucket=p_bucket and d.storage_path=p_path
      and d.removed_at is null
      and (case when p_bucket='bank-statements' then b.id=p_target_id
        else b.upload_link_id=p_target_id end)
      and b.superseded_at is null for update of d;
  if not found then raise exception 'Document not found'; end if;
  select * into v_batch from public.document_batches
    where id=v_document.batch_id and lead_id=p_lead_id for update;
  if not found then raise exception 'Document not found'; end if;
  update public.documents set removed_at=now() where id=v_document.id;
  if p_bucket='bank-statements' then
    update public.document_batches set superseded_at=now(),removal_version=removal_version+1
      where id=v_batch.id;
    insert into public.document_pipeline_queue(batch_id,state,reason)
      values(v_batch.id,'blocked','batch_superseded')
      on conflict(batch_id) do update set state='blocked',reason='batch_superseded';
    if exists(select 1 from public.documents where batch_id=v_batch.id and removed_at is null) then
      insert into public.document_batches(
        lead_id,upload_link_id,intake_kind,session_id,account_label,bank_account_id,
        card_account_id,consent,consent_at,uploaded_at,manifest_locked,removal_version
      ) values (
        v_batch.lead_id,v_batch.upload_link_id,v_batch.intake_kind,v_batch.session_id,
        v_batch.account_label,v_batch.bank_account_id,v_batch.card_account_id,
        v_batch.consent,v_batch.consent_at,now(),true,v_batch.removal_version+1
      ) returning id into v_replacement;
      for v_remaining in select * from public.documents
        where batch_id=v_batch.id and removed_at is null order by file_index,id
      loop
        update public.documents set batch_id=v_replacement,file_index=v_index
          where id=v_remaining.id;
        insert into public.statement_file_decisions(
          lead_id,batch_id,file_index,file_path,source_type,action,decided_at
        ) select p_lead_id,v_replacement,v_index,decision.file_path,
            decision.source_type,decision.action,decision.decided_at
          from public.statement_file_decisions decision
          where decision.batch_id=v_batch.id and decision.lead_id=p_lead_id
            and decision.file_path=v_remaining.storage_path and decision.action='hold';
        v_index:=v_index+1;
      end loop;
    end if;
  else
    update public.document_batches set removal_version=removal_version+1,manifest_locked=true
      where id=v_batch.id;
  end if;
  delete from public.document_fingerprints
    where lead_id=p_lead_id and bucket=p_bucket and path=p_path;
  insert into public.customer_document_removals(
    lead_id,bucket,target_id,file_path,replacement_batch_id
  ) values (p_lead_id,p_bucket,p_target_id,p_path,v_replacement);
  return jsonb_build_object('replacementBatchId',v_replacement);
end $$;
revoke all on function public.remove_canonical_customer_document(uuid,text,uuid,text)
  from public,anon,authenticated;
grant execute on function public.remove_canonical_customer_document(uuid,text,uuid,text)
  to service_role;

-- Reuse only proposals selected by the server after reconciling the replacement.
create function public.reuse_canonical_document_proposals(
  p_replacement_batch_id uuid,p_proposal_ids uuid[]
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_batch public.document_batches%rowtype;
  v_parent uuid;
begin
  select * into v_batch from public.document_batches
    where id=p_replacement_batch_id and intake_kind='statement' and superseded_at is null;
  if not found then raise exception 'Document not found'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_batch.lead_id::text,1));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_batch.lead_id::text,9172026));
  if exists(select 1 from public.return_authorizations where lead_id=v_batch.lead_id)
    or exists(select 1 from public.payments where lead_id=v_batch.lead_id and status='succeeded') then
    raise exception 'Return already authorised';
  end if;
  select target_id into v_parent from public.customer_document_removals
    where replacement_batch_id=p_replacement_batch_id and lead_id=v_batch.lead_id
      and bucket='bank-statements';
  if v_parent is null then raise exception 'Document not found'; end if;
  insert into public.categorize_proposals(
    batch_id,lead_id,tax_year,merchant_key,outcome,category,confidence,
    reason,personal_reason,matched,model,usage,proposed_at,proposed_by,
    prompt_sha256,schema_sha256,rule_version,source_proposal_id,
    model_proposal_id,review_error_type,review_note,reused_from_proposal_id
  ) select p_replacement_batch_id,p.lead_id,p.tax_year,p.merchant_key,p.outcome,
    p.category,p.confidence,p.reason,p.personal_reason,p.matched,p.model,null,
    p.proposed_at,p.proposed_by,p.prompt_sha256,p.schema_sha256,p.rule_version,
    p.source_proposal_id,p.model_proposal_id,p.review_error_type,p.review_note,p.id
    from public.categorize_proposals p
    where p.id=any(p_proposal_ids) and p.batch_id=v_parent and p.lead_id=v_batch.lead_id
      and not exists(select 1 from public.categorize_proposals existing
        where existing.batch_id=p_replacement_batch_id and existing.merchant_key=p.merchant_key);
  return true;
end $$;
revoke all on function public.reuse_canonical_document_proposals(uuid,uuid[])
  from public,anon,authenticated;
grant execute on function public.reuse_canonical_document_proposals(uuid,uuid[])
  to service_role;

create function public.request_canonical_bank_parse_retry(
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
  if not found or exists(select 1 from public.document_batches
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

-- Search and sort the canonical file table directly; the compatibility view is
-- a migration aid and is not needed by the live Worker.
create or replace function public.list_documents_page(
  p_lead_id uuid,p_type text,p_search text,p_sort text,
  p_ascending boolean,p_offset integer,p_limit integer
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_result jsonb;
  v_order text;
begin
  if p_sort not in ('name','lead_name','document_type','size_bytes','uploaded_at')
    or p_sort is null or p_offset<0 or p_offset is null or p_limit<1
    or p_limit>500 or p_limit is null
    or (p_type is not null and p_type not in ('cis','bank','credit_card'))
    or length(coalesce(p_search,''))>80 then
    raise exception 'Invalid document page';
  end if;
  v_order:=case p_sort when 'lead_name' then 'lead_name' else p_sort end;
  execute pg_catalog.format($query$
    with filtered as (
      select d.*,l.name as lead_name from public.documents d
      left join public.leads l on l.id=d.lead_id
      where d.removed_at is null
        and ($1 is null or d.lead_id=$1)
        and ($2 is null or d.document_type=$2)
        and ($3='' or position(lower($3) in lower(d.name))>0
          or position(lower($3) in lower(coalesce(l.name,'')))>0)
    ), page as (
      select * from filtered order by %I %s nulls last,id asc offset $4 limit $5
    )
    select jsonb_build_object(
      'rows',coalesce((select jsonb_agg(to_jsonb(page)) from page),'[]'::jsonb),
      'total',(select count(*) from filtered))
  $query$,v_order,case when p_ascending then 'asc' else 'desc' end)
  into v_result using p_lead_id,p_type,coalesce(p_search,''),p_offset,p_limit;
  return v_result;
end $$;
revoke all on function public.list_documents_page(uuid,text,text,text,boolean,integer,integer)
  from public,anon,authenticated;
grant execute on function public.list_documents_page(uuid,text,text,text,boolean,integer,integer)
  to service_role;
