-- A restored statement must rejoin the surviving manifest before parsing/grouping.
-- Keep a successor link so repeated remove/restore cycles can find that manifest.
alter table public.document_batches add column restored_into_batch_id uuid
  references public.document_batches(id);

create or replace function public.commit_canonical_document_upload(
  p_flow text, p_lead_id uuid, p_bucket text, p_batch_id uuid,
  p_upload_token text, p_files jsonb, p_metadata jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_file jsonb;
  v_index integer;
  v_kind text;
  v_link_id uuid;
  v_received timestamptz := now();
  v_accepted jsonb := '[]'::jsonb;
  v_duplicates jsonb := '[]'::jsonb;
  v_previous public.document_fingerprints%rowtype;
  v_inserted integer;
  v_source public.document_batches%rowtype;
  v_document public.documents%rowtype;
  v_next_index integer;
begin
  if p_flow not in ('customer_session','customer_token','customer_verified')
    or p_bucket not in ('bank-statements','cis-statements')
    or jsonb_typeof(p_files) <> 'array'
    or nullif(p_metadata->>'consent_at','') is null then
    raise exception 'Invalid upload';
  end if;
  if (p_flow='customer_token' or p_bucket='cis-statements') and p_upload_token is null then
    raise exception 'Invalid upload';
  end if;
  -- Pipeline admission locks batches before payments. Take its admission lock
  -- first so a live claim cannot hold our batch while waiting for our payment.
  perform pg_catalog.pg_advisory_xact_lock(24160001,1);
  perform pg_advisory_xact_lock(hashtextextended(p_lead_id::text, 1));
  -- Serialise manifest changes with removal and authorisation, using their lock order.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_lead_id::text,9172026));
  perform 1 from public.payments where lead_id=p_lead_id for update;
  if exists(select 1 from public.payments where lead_id=p_lead_id and status='succeeded')
    or exists(select 1 from public.return_authorizations where lead_id=p_lead_id) then
    raise exception 'Please contact support to change your completed form.' using errcode='PT409';
  end if;
  if p_upload_token is not null then
    select id into v_link_id from public.upload_links
      where lead_id=p_lead_id and upload_token=p_upload_token
        and revoked_at is null and token_expires_at>now() for update;
    if v_link_id is null then raise exception 'Invalid upload'; end if;
  end if;
  for v_file in select value from jsonb_array_elements(p_files) loop
    v_kind := case when p_bucket='cis-statements' then 'cis'
      else coalesce(v_file->>'sourceType','bank') end;
    if v_kind not in ('cis','bank','credit_card')
      or nullif(v_file->>'name','') is null
      or nullif(v_file->>'path','') is null
      or (v_file->>'sha256') !~ '^[0-9a-f]{64}$' then
      raise exception 'Invalid upload';
    end if;
    insert into public.document_fingerprints(lead_id,sha256,bucket,path,name,account_label,received_at)
      values(p_lead_id,v_file->>'sha256',p_bucket,v_file->>'path',v_file->>'name',p_metadata->>'account_label',v_received)
      on conflict(lead_id,sha256) do nothing;
    get diagnostics v_inserted = row_count;
    if v_inserted=0 then
      select * into v_previous from public.document_fingerprints
        where lead_id=p_lead_id and sha256=v_file->>'sha256';
      v_duplicates := v_duplicates || jsonb_build_array(jsonb_build_object(
        'name',v_file->>'name','originalName',v_previous.name,
        'accountLabel',v_previous.account_label,'receivedAt',v_previous.received_at));
    else
      v_accepted := v_accepted || jsonb_build_array(v_file);
    end if;
  end loop;
  if jsonb_array_length(v_accepted)>0 then
    insert into public.document_batches(
      id,lead_id,upload_link_id,intake_kind,session_id,account_label,
      bank_account_id,card_account_id,consent,consent_at,uploaded_at
    ) values (
      p_batch_id,p_lead_id,v_link_id,
      case when p_bucket='cis-statements' then 'cis' else 'statement' end,
      p_metadata->>'session_id',p_metadata->>'account_label',
      (p_metadata->>'bank_account_id')::uuid,(p_metadata->>'card_account_id')::uuid,
      true,(p_metadata->>'consent_at')::timestamptz,v_received
    );
    for v_file,v_index in
      select value,(ordinality-1)::integer from jsonb_array_elements(v_accepted) with ordinality
    loop
      v_kind := case when p_bucket='cis-statements' then 'cis'
        else coalesce(v_file->>'sourceType','bank') end;
      insert into public.documents(
        lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,
        name,mime_type,size_bytes,sha256,uploaded_at
      ) values (
        p_lead_id,p_batch_id,v_kind,v_index,p_bucket,v_file->>'path',
        v_file->>'name',v_file->>'type',(v_file->>'size')::bigint,v_file->>'sha256',v_received
      );
    end loop;
    if p_bucket='bank-statements' then
      -- Match by server-computed bytes and explicit removal ancestry, never by
      -- filename, label or overlapping dates (which could mix different accounts).
      for v_source in
        with recursive lineage(id) as (
          select distinct d.batch_id from public.documents d
          join jsonb_array_elements(v_accepted) f on f->>'sha256'=d.sha256
          where d.lead_id=p_lead_id and d.storage_bucket=p_bucket
            and d.removed_at is not null
          union
          select edge.id from lineage l
          cross join lateral (
            select r.replacement_batch_id as id from public.customer_document_removals r
              where r.lead_id=p_lead_id and r.bucket=p_bucket and r.target_id=l.id
                and r.replacement_batch_id is not null
            union
            select b.restored_into_batch_id from public.document_batches b
              where b.id=l.id and b.lead_id=p_lead_id and b.restored_into_batch_id is not null
          ) edge
        )
        select b.* from public.document_batches b join lineage l on l.id=b.id
          where b.lead_id=p_lead_id and b.intake_kind='statement'
            and b.superseded_at is null and b.id<>p_batch_id
          order by b.uploaded_at,b.id for update of b
      loop
        -- The new batch has no stale categorisation or pipeline lease. Existing
        -- document IDs retain immutable parse evidence, and are only re-grouped.
        select coalesce(max(file_index)+1,0) into v_next_index
          from public.documents where batch_id=p_batch_id and removed_at is null;
        for v_document in select * from public.documents
          where batch_id=v_source.id and removed_at is null order by file_index,id
        loop
          update public.documents set batch_id=p_batch_id,file_index=v_next_index
            where id=v_document.id;
          -- Retry allowance belongs to the stable document, including requests
          -- made before an earlier removal moved it to this source batch.
          update public.document_parse_retries set batch_id=p_batch_id
            where document_id=v_document.id;
          insert into public.statement_file_decisions(
            lead_id,batch_id,file_index,file_path,source_type,action,decided_at
          ) select p_lead_id,p_batch_id,v_next_index,d.file_path,d.source_type,d.action,d.decided_at
            from public.statement_file_decisions d where d.batch_id=v_source.id
              and d.lead_id=p_lead_id and d.file_path=v_document.storage_path and d.action='hold';
          v_next_index:=v_next_index+1;
        end loop;
        update public.document_batches set
          bank_account_id=coalesce(bank_account_id,v_source.bank_account_id),
          card_account_id=coalesce(card_account_id,v_source.card_account_id),
          account_label=coalesce(account_label,v_source.account_label)
          where id=p_batch_id;
        update public.document_batches set superseded_at=v_received,restored_into_batch_id=p_batch_id
          where id=v_source.id;
        insert into public.document_pipeline_queue(batch_id,state,reason)
          values(v_source.id,'blocked','batch_superseded')
          on conflict(batch_id) do update set state='blocked',reason='batch_superseded';
      end loop;
    end if;
    if p_bucket='cis-statements' then
      update public.upload_links set
        statements_received_at=coalesce(statements_received_at,v_received),
        consent_at=coalesce(consent_at,(p_metadata->>'consent_at')::timestamptz)
        where id=v_link_id;
    end if;
  end if;
  return jsonb_build_object(
    'id',p_batch_id,'acceptedCount',jsonb_array_length(v_accepted),
    'acceptedPaths',(select coalesce(jsonb_agg(value->>'path'),'[]'::jsonb)
      from jsonb_array_elements(v_accepted)),
    'duplicates',v_duplicates
  );
end $$;
revoke all on function public.commit_canonical_document_upload(text,uuid,text,uuid,text,jsonb,jsonb)
  from public,anon,authenticated;
grant execute on function public.commit_canonical_document_upload(text,uuid,text,uuid,text,jsonb,jsonb)
  to service_role;
