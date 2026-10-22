-- A test case is locked against uploads/runs before private objects are removed.
-- These operational fields exist only on flagged tests and make retries discoverable.
alter table public.leads
  add column test_deletion_started_at timestamptz,
  add column test_upload_lease_token uuid,
  add column test_upload_lease_until timestamptz,
  add constraint leads_test_operations_check check (
    is_test or (test_deletion_started_at is null and test_upload_lease_token is null
      and test_upload_lease_until is null));

create function public.claim_admin_ai_test_upload(p_case_id uuid,p_token uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.leads set test_upload_lease_token=p_token,
    test_upload_lease_until=now()+interval '15 minutes'
    where id=p_case_id and is_test=true and test_deletion_started_at is null
      and (test_upload_lease_until is null or test_upload_lease_until<now());
  return found;
end $$;

create function public.release_admin_ai_test_upload(p_case_id uuid,p_token uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.leads set test_upload_lease_token=null,test_upload_lease_until=null
    where id=p_case_id and is_test=true and test_upload_lease_token=p_token;
  return found;
end $$;

create function public.commit_leased_admin_test_document_upload(
  p_lead_id uuid,p_token uuid,p_bucket text,p_batch_id uuid,p_files jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_lead_id::text,1));
  if not exists(select 1 from public.leads where id=p_lead_id and is_test=true
    and test_deletion_started_at is null and test_upload_lease_token=p_token
    and test_upload_lease_until>now() for update) then
    raise exception 'Test upload lease unavailable' using errcode='23514';
  end if;
  update public.leads set test_upload_lease_until=now()+interval '15 minutes' where id=p_lead_id;
  return public.commit_admin_test_document_upload(p_lead_id,p_bucket,p_batch_id,p_files);
end $$;

create function public.guard_ai_test_deleting_case() returns trigger
language plpgsql set search_path='' as $$
declare v_id uuid;
begin
  if TG_TABLE_NAME='ai_test_runs' then
    if new.status not in ('queued','running') then return new; end if;
    v_id=new.test_lead_id;
  else v_id=new.lead_id;
  end if;
  if exists(select 1 from public.leads where id=v_id and is_test=true
    and test_deletion_started_at is not null) then
    raise exception 'Test case deletion is in progress' using errcode='23514';
  end if;
  return new;
end $$;
create trigger ai_test_runs_deletion_guard before insert or update of status on public.ai_test_runs
  for each row execute function public.guard_ai_test_deleting_case();
create trigger document_batches_deletion_guard before insert on public.document_batches
  for each row execute function public.guard_ai_test_deleting_case();
create trigger documents_deletion_guard before insert on public.documents
  for each row execute function public.guard_ai_test_deleting_case();

-- Receipt/publication updates serialize with the deletion marker. An already
-- deleting case is rejected before taking a lock, avoiding a purge lock inversion.
create function public.guard_ai_prompt_comparison_case_live() returns trigger
language plpgsql set search_path='' as $$
declare v_run uuid; v_case uuid; v_action text;
begin
  v_action=new.publication_evidence->-1->>'action';
  if v_action not in ('view','acknowledge','published') or v_action is null then return new; end if;
  v_run=(new.publication_evidence->-1->>'draftRunId')::uuid;
  select test_lead_id into v_case from public.ai_test_runs where id=v_run;
  if v_case is null or exists(select 1 from public.leads where id=v_case
    and test_deletion_started_at is not null) then
    raise exception 'Comparison case unavailable' using errcode='23514';
  end if;
  perform 1 from public.leads where id=v_case and is_test=true
    and test_deletion_started_at is null for share;
  if not found then raise exception 'Comparison case unavailable' using errcode='23514'; end if;
  return new;
end $$;
create trigger ai_prompt_comparison_case_live before update of publication_evidence on public.ai_prompt_versions
  for each row execute function public.guard_ai_prompt_comparison_case_live();

create function public.begin_admin_ai_test_case_deletion(p_case_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_lead public.leads%rowtype; v_documents jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_case_id::text,1));
  select * into v_lead from public.leads where id=p_case_id and is_test=true for update;
  if not found then
    if exists(select 1 from public.admin_audit_log where action='ai_test_case_deleted'
      and subject_id=p_case_id::text and outcome='success') then
      return jsonb_build_object('documents','[]'::jsonb,'alreadyDeleted',true);
    end if;
    raise exception 'Test case unavailable' using errcode='PT404';
  end if;
  if v_lead.test_upload_lease_until>now() or exists(select 1 from public.ai_test_runs
    where test_lead_id=p_case_id and worker_lease_until>now()) then
    raise exception 'Test case work is still running' using errcode='PT409';
  end if;
  update public.leads set test_deletion_started_at=coalesce(test_deletion_started_at,now()),
    test_upload_lease_token=null,test_upload_lease_until=null where id=p_case_id;
  update public.ai_test_runs set status='cancelled',worker_lease_token=null,
    worker_lease_until=null,finished_at=coalesce(finished_at,now())
    where test_lead_id=p_case_id and status in ('queued','running');
  select coalesce(jsonb_agg(jsonb_build_object('bucket',storage_bucket,'path',storage_path)),
    '[]'::jsonb) into v_documents from public.documents where lead_id=p_case_id;
  return jsonb_build_object('documents',v_documents);
end $$;

-- The marker is set only inside the purge transaction. Every bypass ALSO verifies
-- a flagged case in deletion, so even a forged marker cannot erase customer rows.
create or replace function public.guard_document_parse_attempt() returns trigger
language plpgsql set search_path='' as $$
begin
  if TG_OP='DELETE' and exists(select 1 from public.documents d join public.leads l on l.id=d.lead_id
    where d.id=old.document_id and l.is_test=true and l.test_deletion_started_at is not null
      and l.id::text=current_setting('quibo.ai_test_purge',true)) then return old; end if;
  if TG_OP<>'INSERT' then raise exception 'document_parse_attempts is append-only'; end if;
  if not exists(select 1 from public.documents d where d.id=new.document_id
    and d.document_type=new.document_type) then raise exception 'document parse type mismatch'; end if;
  return new;
end $$;

create or replace function public.tg_categorize_proposals_append_only() returns trigger
language plpgsql set search_path='' as $$
begin
  if TG_OP='DELETE' and exists(select 1 from public.document_batches b join public.leads l on l.id=b.lead_id
    where b.id=old.batch_id and l.is_test=true and l.test_deletion_started_at is not null
      and l.id::text=current_setting('quibo.ai_test_purge',true)) then return old; end if;
  raise exception 'categorize_proposals is append-only (attempted %)',TG_OP;
end $$;
drop trigger categorize_proposals_append_only on public.categorize_proposals;
create trigger categorize_proposals_append_only before update or delete on public.categorize_proposals
  for each row execute function public.tg_categorize_proposals_append_only();

create or replace function public.tg_ai_review_labels_append_only() returns trigger
language plpgsql set search_path='' as $$
begin
  if TG_OP='DELETE' and exists(select 1 from public.leads l
    where l.id=old.lead_id and l.is_test=true and l.test_deletion_started_at is not null
      and l.id::text=current_setting('quibo.ai_test_purge',true)) then return old; end if;
  raise exception 'ai_review_labels is append-only (attempted %)',TG_OP;
end $$;
drop trigger ai_review_labels_append_only on public.ai_review_labels;
create trigger ai_review_labels_append_only before update or delete on public.ai_review_labels
  for each row execute function public.tg_ai_review_labels_append_only();

create or replace function public.guard_document_pipeline_step() returns trigger
language plpgsql set search_path='' as $$
begin
  if TG_OP='DELETE' then
    if exists(select 1 from public.document_batches b join public.leads l on l.id=b.lead_id
      where b.id=old.batch_id and l.is_test=true and l.test_deletion_started_at is not null
        and l.id::text=current_setting('quibo.ai_test_purge',true)) then return old; end if;
    raise exception 'document pipeline history cannot be deleted';
  end if;
  if new.batch_id is distinct from old.batch_id or new.document_id is distinct from old.document_id
    or new.file_path is distinct from old.file_path
    or new.upload_link_id is distinct from old.upload_link_id or new.lead_id is distinct from old.lead_id
    or new.step is distinct from old.step or new.file_index is distinct from old.file_index
    or new.hop is distinct from old.hop or new.created_at is distinct from old.created_at
    or new.claimed_at is distinct from old.claimed_at then
    raise exception 'document pipeline claim identity is immutable';
  end if;
  return new;
end $$;

create function public.purge_admin_ai_test_case(p_case_id uuid,p_actor_id uuid,p_actor_email text)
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
  delete from public.leads where id=p_case_id;
  perform set_config('quibo.ai_test_purge','',true);
  return true;
end $$;

revoke all on function public.claim_admin_ai_test_upload(uuid,uuid) from public,anon,authenticated;
revoke all on function public.release_admin_ai_test_upload(uuid,uuid) from public,anon,authenticated;
revoke all on function public.commit_leased_admin_test_document_upload(uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.guard_ai_test_deleting_case() from public,anon,authenticated;
revoke all on function public.guard_ai_prompt_comparison_case_live() from public,anon,authenticated;
revoke all on function public.tg_categorize_proposals_append_only() from public,anon,authenticated;
revoke all on function public.tg_ai_review_labels_append_only() from public,anon,authenticated;
revoke all on function public.begin_admin_ai_test_case_deletion(uuid) from public,anon,authenticated;
revoke all on function public.purge_admin_ai_test_case(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.claim_admin_ai_test_upload(uuid,uuid) to service_role;
grant execute on function public.release_admin_ai_test_upload(uuid,uuid) to service_role;
grant execute on function public.commit_leased_admin_test_document_upload(uuid,uuid,text,uuid,jsonb) to service_role;
grant execute on function public.begin_admin_ai_test_case_deletion(uuid) to service_role;
grant execute on function public.purge_admin_ai_test_case(uuid,uuid,text) to service_role;

comment on column public.admin_audit_log.action is
  'What was done. Current actions: file_opened, message_sent, admin_invited, '
  'admin_role_changed, profile_updated, lead_owner_changed, lead_note_added, '
  'table_exported, signed_in, signed_out, login_link_generated, '
  'upload_link_generated, statements_parsed, categorise_proposed, thread_handled, '
  'customer_mfa_unenrolled, upload_link_revoked, categorise_overridden, '
  'whatsapp_opt_in_changed, waitlist_launch_batch, waitlist_invite_reviewed, '
  'ai_test_case_created, ai_test_documents_uploaded, ai_test_run_started, '
  'ai_prompt_draft_saved, ai_prompt_published, ai_test_case_deleted. No CHECK constraint '
  'so audited writes cannot be blocked by vocabulary drift.';
