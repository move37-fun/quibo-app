-- Full-year mixed bank/card/CIS inventories fit in a run. Staff select complete
-- batches when retained cases grow beyond this bounded execution limit.
create or replace function public.start_admin_ai_test_run(
  p_case_id uuid,
  p_document_ids uuid[],
  p_draft_id uuid,
  p_actor text,
  p_settings jsonb,
  p_schema_hashes jsonb
) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  v_count integer;
  v_tax_year text;
  v_manifest jsonb;
  v_prompts jsonb;
  v_draft record;
  v_run_id uuid;
begin
  if p_actor is null or btrim(p_actor)='' or p_document_ids is null
    or cardinality(p_document_ids) < 1 or cardinality(p_document_ids) > 100
    or (select count(distinct id) from unnest(p_document_ids) id) <> cardinality(p_document_ids)
    or jsonb_typeof(p_settings)<>'object' or jsonb_typeof(p_schema_hashes)<>'object' then
    raise exception 'Invalid test run' using errcode='22023';
  end if;
  select tax_year into v_tax_year from public.leads
    where id=p_case_id and is_test=true for update;
  if not found then raise exception 'Test case not found' using errcode='PT404'; end if;

  select count(*),jsonb_agg(jsonb_build_object(
      'documentId',d.id,'batchId',d.batch_id,'documentType',d.document_type,
      'fileIndex',d.file_index,'sha256',d.sha256,
      'storageBucket',d.storage_bucket,'storagePath',d.storage_path,
      'name',d.name,'mimeType',d.mime_type,'sizeBytes',d.size_bytes)
    order by b.uploaded_at,d.batch_id,d.file_index,d.id)
    into v_count,v_manifest
    from public.documents d
    join public.document_batches b on b.id=d.batch_id
    where d.id=any(p_document_ids) and d.lead_id=p_case_id
      and b.lead_id=p_case_id and d.removed_at is null
      and d.sha256 ~ '^[0-9a-f]{64}$'
      and d.size_bytes>0 and d.mime_type='application/pdf'
      and d.storage_path like 'test/'||p_case_id::text||'/%'
      and ((d.document_type='cis' and d.storage_bucket='cis-statements')
        or (d.document_type in ('bank','credit_card') and d.storage_bucket='bank-statements'));
  if v_count<>cardinality(p_document_ids) then
    raise exception 'Test documents unavailable' using errcode='22023';
  end if;
  -- A statement batch is one chain/account. Selecting only part would allow
  -- categorization against a different balance sequence than the saved manifest.
  if exists (
    select 1 from public.documents d where d.removed_at is null
      and d.batch_id in (select batch_id from public.documents where id=any(p_document_ids))
      and not d.id=any(p_document_ids)
  ) then raise exception 'Select complete document batches' using errcode='22023'; end if;

  select jsonb_object_agg(kind,id::text),count(*) into v_prompts,v_count
    from public.ai_prompt_versions where is_active=true and status='published';
  if v_count<>4 then raise exception 'Active AI prompt set is incomplete'; end if;
  if p_draft_id is not null then
    select kind,status into v_draft from public.ai_prompt_versions where id=p_draft_id;
    if not found then raise exception 'Draft prompt unavailable' using errcode='22023'; end if;
    if v_draft.status<>'draft' then
      raise exception 'Draft prompt unavailable' using errcode='22023';
    end if;
    v_prompts=jsonb_set(v_prompts,array[v_draft.kind],to_jsonb(p_draft_id::text));
  end if;
  insert into public.ai_test_runs(test_lead_id,status,manifest,prompt_version_ids,
    settings_snapshot,schema_hashes,created_by)
  values(p_case_id,'queued',v_manifest,v_prompts,
    p_settings||jsonb_build_object('taxYear',v_tax_year),p_schema_hashes,p_actor)
  returning id into v_run_id;
  return v_run_id;
end $$;

revoke all on function public.start_admin_ai_test_run(uuid,uuid[],uuid,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.start_admin_ai_test_run(uuid,uuid[],uuid,text,jsonb,jsonb) to service_role;
