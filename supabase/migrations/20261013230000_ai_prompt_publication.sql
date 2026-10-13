-- Comparison receipts and publication share one database validation contract.
-- The active-pointer change and audit insert commit or roll back together.
create function public.ai_prompt_comparison_contract(
  p_draft_id uuid,p_draft_run_id uuid,p_baseline_run_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_draft public.ai_prompt_versions%rowtype;
  v_active public.ai_prompt_versions%rowtype;
  v_draft_run public.ai_test_runs%rowtype;
  v_baseline_run public.ai_test_runs%rowtype;
  v_kind_type text;
  v_run public.ai_test_runs%rowtype;
begin
  if p_draft_run_id=p_baseline_run_id then
    raise exception 'Distinct test runs required' using errcode='22023';
  end if;
  select * into v_draft from public.ai_prompt_versions where id=p_draft_id;
  if not found or v_draft.status<>'draft' or v_draft.is_active
    or length(btrim(coalesce(v_draft.change_note,'')))<5 then
    raise exception 'Unpublishable draft' using errcode='22023';
  end if;
  select * into v_active from public.ai_prompt_versions
    where kind=v_draft.kind and status='published' and is_active=true;
  if not found then raise exception 'Active prompt missing' using errcode='23514'; end if;
  select * into v_draft_run from public.ai_test_runs where id=p_draft_run_id;
  select * into v_baseline_run from public.ai_test_runs where id=p_baseline_run_id;
  if v_draft_run.id is null or v_baseline_run.id is null
    or v_draft_run.test_lead_id<>v_baseline_run.test_lead_id
    or v_draft_run.manifest<>v_baseline_run.manifest
    or v_draft_run.settings_snapshot<>v_baseline_run.settings_snapshot
    or v_draft_run.schema_hashes<>v_baseline_run.schema_hashes
    or v_draft_run.status not in ('completed','failed')
    or v_baseline_run.status not in ('completed','failed')
    or v_draft_run.prompt_version_ids->>v_draft.kind<>v_draft.id::text
    or v_baseline_run.prompt_version_ids->>v_draft.kind<>v_active.id::text
    or (v_draft_run.prompt_version_ids-v_draft.kind)<>
       (v_baseline_run.prompt_version_ids-v_draft.kind)
    or jsonb_array_length(v_draft_run.manifest)=0 then
    raise exception 'Test runs are not comparable' using errcode='23514';
  end if;
  -- A saved manifest is invalid if its source file was removed or replaced.
  if exists(select 1 from jsonb_array_elements(v_draft_run.manifest) f
    left join public.documents d on d.id=(f->>'documentId')::uuid
    where d.id is null or d.removed_at is not null
      or d.lead_id is distinct from v_draft_run.test_lead_id
      or d.batch_id::text is distinct from f->>'batchId'
      or d.document_type is distinct from f->>'documentType'
      or d.file_index::text is distinct from f->>'fileIndex'
      or d.sha256 is distinct from f->>'sha256'
      or d.storage_bucket is distinct from f->>'storageBucket'
      or d.storage_path is distinct from f->>'storagePath') then
    raise exception 'Test document changed' using errcode='23514';
  end if;
  v_kind_type=case v_draft.kind when 'bank_parse' then 'bank'
    when 'card_parse' then 'credit_card' when 'cis_parse' then 'cis' else null end;
  for v_run in select * from public.ai_test_runs
    where id in (p_draft_run_id,p_baseline_run_id) loop
    if v_kind_type is not null then
      if not exists(select 1 from jsonb_array_elements(v_run.manifest) f
        where f->>'documentType'=v_kind_type)
        or exists(select 1 from jsonb_array_elements(v_run.manifest) f
          where f->>'documentType'=v_kind_type and (
            not exists(select 1 from (
              select a.* from public.document_parse_attempts a
              where a.test_run_id=v_run.id and a.document_id=(f->>'documentId')::uuid
              order by a.parsed_at desc,a.id desc limit 1) a
              where a.document_type=v_kind_type and a.outcome='reconciled'
                and a.prompt_sha256=(case when v_run.id=p_draft_run_id
                  then v_draft.content_sha256 else v_active.content_sha256 end)
                and a.schema_sha256=v_run.schema_hashes->>v_draft.kind)
            or not exists(select 1 from jsonb_array_elements(v_run.step_results) s
              where s->>'kind'='parse' and s->>'documentId'=f->>'documentId'
                and s->>'outcome'='reconciled'))) then
        raise exception 'Edited parse did not reconcile' using errcode='23514';
      end if;
    else
      if not exists(select 1 from jsonb_array_elements(v_run.manifest) f
        where f->>'documentType' in ('bank','credit_card'))
        or exists(select 1 from jsonb_array_elements(v_run.manifest) f
          where f->>'documentType' in ('bank','credit_card')
            and not exists(select 1 from (
              select a.outcome from public.document_parse_attempts a
              where a.test_run_id=v_run.id and a.document_id=(f->>'documentId')::uuid
              order by a.parsed_at desc,a.id desc limit 1) a
              where a.outcome='reconciled'))
        or exists(select 1 from (select distinct f->>'batchId' as batch_id
            from jsonb_array_elements(v_run.manifest) f
            where f->>'documentType' in ('bank','credit_card')) b
          where not exists(select 1 from jsonb_array_elements(v_run.step_results) s
              where s->>'kind'='categorize' and s->>'batchId'=b.batch_id
                and s->>'outcome'='proposed')
            or not exists(select 1 from public.categorize_proposals p
              where p.test_run_id=v_run.id and p.batch_id=b.batch_id::uuid)) then
        raise exception 'Edited categorization did not reconcile' using errcode='23514';
      end if;
    end if;
  end loop;
  return jsonb_build_object('draftId',v_draft.id,'draftRunId',p_draft_run_id,
    'baselineRunId',p_baseline_run_id,'kind',v_draft.kind,
    'draftHash',v_draft.content_sha256,'baselineVersionId',v_active.id,
    'baselineHash',v_active.content_sha256);
end $$;

create function public.record_ai_prompt_comparison(
  p_draft_id uuid,p_draft_run_id uuid,p_baseline_run_id uuid,
  p_actor_id text,p_action text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_contract jsonb; v_evidence jsonb; v_kind text;
begin
  if p_actor_id is null or btrim(p_actor_id)='' or p_action not in ('view','acknowledge') then
    raise exception 'Invalid comparison receipt' using errcode='22023';
  end if;
  select kind into v_kind from public.ai_prompt_versions where id=p_draft_id;
  if not found then raise exception 'Draft missing' using errcode='22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('ai_prompt:'||v_kind));
  v_contract=public.ai_prompt_comparison_contract(p_draft_id,p_draft_run_id,p_baseline_run_id);
  if p_action='acknowledge' and not exists(
    select 1 from public.ai_prompt_versions v,
      jsonb_array_elements(v.publication_evidence) e
    where v.id=p_draft_id and e @> (v_contract||jsonb_build_object(
      'action','view','actorId',p_actor_id))) then
    raise exception 'Comparison must be viewed first' using errcode='23514';
  end if;
  v_evidence=v_contract||jsonb_build_object('action',p_action,'actorId',p_actor_id,'at',now());
  update public.ai_prompt_versions set publication_evidence=publication_evidence||jsonb_build_array(v_evidence)
    where id=p_draft_id;
  return v_evidence;
end $$;

create function public.publish_ai_prompt_version(
  p_draft_id uuid,p_draft_run_id uuid,p_baseline_run_id uuid,
  p_actor_id text,p_actor_email text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_kind text; v_contract jsonb; v_published jsonb;
begin
  if p_actor_id is null or p_actor_id !~
    '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Invalid admin actor' using errcode='22023';
  end if;
  select kind into v_kind from public.ai_prompt_versions where id=p_draft_id;
  if not found then raise exception 'Draft missing' using errcode='22023'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('ai_prompt:'||v_kind));
  v_contract=public.ai_prompt_comparison_contract(p_draft_id,p_draft_run_id,p_baseline_run_id);
  if not exists(select 1 from public.ai_prompt_versions v,
      jsonb_array_elements(v.publication_evidence) e
      where v.id=p_draft_id and e @> (v_contract||jsonb_build_object(
        'action','acknowledge','actorId',p_actor_id))) then
    raise exception 'Comparison acknowledgment missing' using errcode='23514';
  end if;
  insert into public.admin_audit_log(actor_id,actor_email,action,subject_type,subject_id,metadata)
    values(p_actor_id::uuid,p_actor_email,'ai_prompt_published','table',
      'ai_prompt_versions',v_contract);
  update public.ai_prompt_versions set is_active=false
    where kind=v_kind and is_active=true;
  v_published=v_contract||jsonb_build_object('action','published','actorId',p_actor_id,'at',now());
  update public.ai_prompt_versions set status='published',is_active=true,
    published_at=now(),publication_evidence=publication_evidence||jsonb_build_array(v_published)
    where id=p_draft_id;
  return v_published;
end $$;

revoke all on function public.ai_prompt_comparison_contract(uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.record_ai_prompt_comparison(uuid,uuid,uuid,text,text) from public,anon,authenticated;
revoke all on function public.publish_ai_prompt_version(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.ai_prompt_comparison_contract(uuid,uuid,uuid) to service_role;
grant execute on function public.record_ai_prompt_comparison(uuid,uuid,uuid,text,text) to service_role;
grant execute on function public.publish_ai_prompt_version(uuid,uuid,uuid,text,text) to service_role;

comment on column public.admin_audit_log.action is
  'What was done. Current actions: file_opened, message_sent, admin_invited, '
  'admin_role_changed, profile_updated, lead_owner_changed, lead_note_added, '
  'table_exported, signed_in, signed_out, login_link_generated, '
  'upload_link_generated, statements_parsed, categorise_proposed, thread_handled, '
  'customer_mfa_unenrolled, upload_link_revoked, categorise_overridden, '
  'whatsapp_opt_in_changed, waitlist_launch_batch, waitlist_invite_reviewed, '
  'ai_test_case_created, ai_test_documents_uploaded, ai_test_run_started, '
  'ai_prompt_draft_saved, ai_prompt_published. No CHECK constraint so audited writes '
  'cannot be blocked by vocabulary drift.';
