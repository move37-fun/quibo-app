-- Atomic test-run creation and short-lived step leases. Browser input never
-- supplies the manifest, prompt set, model settings, or schema hashes directly.
comment on column public.admin_audit_log.action is
  'What was done. Current actions: file_opened, message_sent, admin_invited, '
  'admin_role_changed, profile_updated, lead_owner_changed, lead_note_added, '
  'table_exported, signed_in, signed_out, login_link_generated, '
  'upload_link_generated, statements_parsed, categorise_proposed, thread_handled, '
  'customer_mfa_unenrolled, upload_link_revoked, categorise_overridden, '
  'whatsapp_opt_in_changed, waitlist_launch_batch, waitlist_invite_reviewed, '
  'ai_test_case_created, ai_test_documents_uploaded, ai_test_run_started. '
  'No CHECK constraint so audited writes cannot be blocked by vocabulary drift.';
alter table public.ai_test_runs
  add column step_results jsonb not null default '[]'::jsonb
    check (jsonb_typeof(step_results)='array'),
  add column worker_lease_token uuid,
  add column worker_lease_until timestamptz;

create function public.start_admin_ai_test_run(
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
    or cardinality(p_document_ids) < 1 or cardinality(p_document_ids) > 20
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

create function public.guard_ai_test_evidence() returns trigger
language plpgsql set search_path='' as $$
declare v_lead uuid; v_run_lead uuid; v_run_status text; v_manifest jsonb; v_is_test boolean;
begin
  if TG_TABLE_NAME='document_parse_attempts' then
    select lead_id into v_lead from public.documents where id=new.document_id;
  else
    select lead_id into v_lead from public.document_batches where id=new.batch_id;
  end if;
  select is_test into v_is_test from public.leads where id=v_lead;
  if new.test_run_id is null then
    if v_is_test then raise exception 'Test evidence requires run ID' using errcode='23514'; end if;
  else
    select test_lead_id,status,manifest into v_run_lead,v_run_status,v_manifest
      from public.ai_test_runs where id=new.test_run_id;
    if v_run_lead is distinct from v_lead or not coalesce(v_is_test,false)
      or v_run_status<>'running' then
      raise exception 'Test evidence belongs to another case' using errcode='23514';
    end if;
    if TG_TABLE_NAME='document_parse_attempts' then
      if not exists(select 1 from jsonb_array_elements(v_manifest) item
        where item->>'documentId'=new.document_id::text) then
        raise exception 'Document absent from test run manifest' using errcode='23514';
      end if;
    elsif not exists(select 1 from jsonb_array_elements(v_manifest) item
      where item->>'batchId'=new.batch_id::text) then
      raise exception 'Batch absent from test run manifest' using errcode='23514';
    end if;
  end if;
  return new;
end $$;
create trigger document_attempt_test_run_guard before insert on public.document_parse_attempts
  for each row execute function public.guard_ai_test_evidence();
create trigger categorize_proposal_test_run_guard before insert on public.categorize_proposals
  for each row execute function public.guard_ai_test_evidence();
revoke all on function public.guard_ai_test_evidence() from public,anon,authenticated;

create function public.claim_admin_ai_test_step(p_run_id uuid,p_token uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.ai_test_runs set status='running',
    started_at=coalesce(started_at,now()),worker_lease_token=p_token,
    worker_lease_until=now()+interval '15 minutes'
  where id=p_run_id and status in ('queued','running')
    and (worker_lease_until is null or worker_lease_until<now());
  return found;
end $$;

create function public.append_admin_ai_test_snapshot(
  p_run_id uuid,p_token uuid,p_snapshot jsonb
) returns boolean language plpgsql security definer set search_path='' as $$
begin
  if jsonb_typeof(p_snapshot)<>'object' then return false; end if;
  update public.ai_test_runs set request_snapshots=request_snapshots||jsonb_build_array(p_snapshot)
    where id=p_run_id and status='running' and worker_lease_token=p_token
      and worker_lease_until>now();
  return found;
end $$;

create function public.finish_admin_ai_test_step(
  p_run_id uuid,p_token uuid,p_result jsonb,p_status text
) returns boolean language plpgsql security definer set search_path='' as $$
begin
  if jsonb_typeof(p_result)<>'object' or p_status not in ('running','completed','failed')
    then return false; end if;
  update public.ai_test_runs set step_results=step_results||jsonb_build_array(p_result),
    errors=case when p_result->>'outcome'='failed'
      then errors||jsonb_build_array(p_result) else errors end,
    status=p_status, finished_at=case when p_status in ('completed','failed') then now() else null end,
    worker_lease_token=null,worker_lease_until=null
    where id=p_run_id and status='running' and worker_lease_token=p_token;
  return found;
end $$;

create function public.release_admin_ai_test_step(p_run_id uuid,p_token uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.ai_test_runs set worker_lease_token=null,worker_lease_until=null
    where id=p_run_id and status='running' and worker_lease_token=p_token;
  return found;
end $$;

revoke all on function public.start_admin_ai_test_run(uuid,uuid[],uuid,text,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.claim_admin_ai_test_step(uuid,uuid) from public,anon,authenticated;
revoke all on function public.append_admin_ai_test_snapshot(uuid,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.finish_admin_ai_test_step(uuid,uuid,jsonb,text) from public,anon,authenticated;
revoke all on function public.release_admin_ai_test_step(uuid,uuid) from public,anon,authenticated;
grant execute on function public.start_admin_ai_test_run(uuid,uuid[],uuid,text,jsonb,jsonb) to service_role;
grant execute on function public.claim_admin_ai_test_step(uuid,uuid) to service_role;
grant execute on function public.append_admin_ai_test_snapshot(uuid,uuid,jsonb) to service_role;
grant execute on function public.finish_admin_ai_test_step(uuid,uuid,jsonb,text) to service_role;
grant execute on function public.release_admin_ai_test_step(uuid,uuid) to service_role;
