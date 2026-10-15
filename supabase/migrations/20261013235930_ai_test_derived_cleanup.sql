-- Real test uploads also produce fingerprints and paid-return source counters.
-- Keep customer retention guards intact; purge only the already verified test case.
create or replace function public.purge_admin_ai_test_case(p_case_id uuid,p_actor_id uuid,p_actor_email text)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_runs jsonb; v_document_count bigint;
begin
  if p_actor_id is null then raise exception 'Admin actor required' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_case_id::text,1));
  perform 1 from public.leads where id=p_case_id and is_test=true
    and test_deletion_started_at is not null for update;
  if not found then raise exception 'Test case unavailable' using errcode='PT404'; end if;
  if exists(select 1 from storage.objects where bucket_id in ('bank-statements','cis-statements')
    and starts_with(name,'test/'||p_case_id::text||'/')) then
    raise exception 'Private test objects remain' using errcode='PT409';
  end if;
  if exists(select 1 from public.ai_test_runs where test_lead_id=p_case_id
    and worker_lease_until>now()) then
    raise exception 'Test worker still active' using errcode='PT409';
  end if;
  select coalesce(jsonb_agg(id::text),'[]'::jsonb) into v_runs
    from public.ai_test_runs where test_lead_id=p_case_id;
  select count(*) into v_document_count from public.documents where lead_id=p_case_id;
  insert into public.admin_audit_log(actor_id,actor_email,action,subject_type,subject_id,lead_id,metadata)
    values(p_actor_id,p_actor_email,'ai_test_case_deleted','lead',p_case_id::text,p_case_id,
      jsonb_build_object('runIds',v_runs,'documentCount',v_document_count));
  update public.ai_prompt_versions v set publication_evidence=publication_evidence||
    jsonb_build_array(jsonb_build_object('action','test_runs_deleted','runIds',v_runs,
      'actorId',p_actor_id,'at',now()))
    where exists(select 1 from jsonb_array_elements(v.publication_evidence) e
      where v_runs ? (e->>'draftRunId') or v_runs ? (e->>'baselineRunId'));
  perform set_config('quibo.ai_test_purge',p_case_id::text,true);
  delete from public.ai_review_labels where lead_id=p_case_id;
  delete from public.categorize_proposals where batch_id in
    (select id from public.document_batches where lead_id=p_case_id);
  delete from public.document_parse_attempts where document_id in
    (select id from public.documents where lead_id=p_case_id);
  delete from public.document_pipeline_queue where batch_id in
    (select id from public.document_batches where lead_id=p_case_id);
  delete from public.document_parse_retries where batch_id in
    (select id from public.document_batches where lead_id=p_case_id);
  delete from public.document_pipeline_steps where batch_id in
    (select id from public.document_batches where lead_id=p_case_id);
  delete from public.ai_test_runs where test_lead_id=p_case_id;
  delete from public.documents where lead_id=p_case_id;
  delete from public.document_batches where lead_id=p_case_id;
  delete from public.document_fingerprints where lead_id=p_case_id;
  -- Delete the counter after source-row triggers finish, so they cannot recreate it.
  delete from public.return_revision_sources where lead_id=p_case_id;
  delete from public.leads where id=p_case_id;
  perform set_config('quibo.ai_test_purge','',true);
  return true;
end $$;
revoke all on function public.purge_admin_ai_test_case(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.purge_admin_ai_test_case(uuid,uuid,text) to service_role;
