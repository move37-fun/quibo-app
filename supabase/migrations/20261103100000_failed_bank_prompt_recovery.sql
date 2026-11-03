-- Additive recovery evidence. Existing versions remain compatible until a batch
-- is explicitly recovered; after that, legacy sends/results must fail closed.
alter table public.document_batches add column bank_prompt_recovery_generation integer not null default 0
  check(bank_prompt_recovery_generation>=0);
create table public.bank_parse_executions (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.document_batches(id),
  document_id uuid not null references public.documents(id),
  sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
  generation integer not null check(generation>=0),
  prompt_version_id uuid not null references public.ai_prompt_versions(id),
  prompt_sha256 text not null,
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz
);
create index bank_parse_executions_unfinished on public.bank_parse_executions(batch_id) where finished_at is null;
alter table public.bank_parse_executions enable row level security;
revoke all on public.bank_parse_executions from public,anon,authenticated,service_role;
grant select,insert,update on public.bank_parse_executions to service_role;
alter table public.ai_api_requests add column bank_parse_execution_id uuid references public.bank_parse_executions(id);
alter table public.document_parse_attempts add column bank_parse_execution_id uuid references public.bank_parse_executions(id);
create index ai_requests_bank_execution on public.ai_api_requests(bank_parse_execution_id) where bank_parse_execution_id is not null;
create index parse_attempts_bank_execution on public.document_parse_attempts(bank_parse_execution_id) where bank_parse_execution_id is not null;

create function public.guard_bank_parse_execution_history() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' then raise exception 'Bank execution history is immutable'; end if;
  if (to_jsonb(new)-'finished_at') is distinct from (to_jsonb(old)-'finished_at')
    or old.finished_at is not null and new.finished_at is distinct from old.finished_at then
    raise exception 'Bank execution identity is immutable';
  end if;
  return new;
end $$;
create trigger bank_parse_execution_history before update or delete on public.bank_parse_executions
  for each row execute function public.guard_bank_parse_execution_history();
revoke all on function public.guard_bank_parse_execution_history() from public,anon,authenticated;
grant execute on function public.guard_bank_parse_execution_history() to service_role;

-- Nonblocking locks matter here: older request RPCs already hold an admission or
-- fingerprint lock when their INSERT reaches the fence. Waiting on a batch/lead
-- lock could invert an older claim/removal's lock order. Contention withholds the
-- new transmission/result instead of introducing a deadlock or bypass.
create function public.lock_bank_execution_batch(p_batch_id uuid) returns public.document_batches
language plpgsql security invoker set search_path='' as $$
declare b public.document_batches;
begin
  select * into b from public.document_batches where id=p_batch_id;
  if not found or b.lead_id is null then raise exception 'Bank execution batch unavailable'; end if;
  if not pg_try_advisory_xact_lock(hashtextextended(b.lead_id::text,1)) then
    raise exception 'Bank execution batch busy' using errcode='55P03';
  end if;
  select * into b from public.document_batches where id=p_batch_id for update nowait;
  if b.superseded_at is not null or b.intake_kind<>'statement' then
    raise exception 'Bank execution batch unavailable';
  end if;
  return b;
end $$;
revoke all on function public.lock_bank_execution_batch(uuid) from public,anon,authenticated;
grant execute on function public.lock_bank_execution_batch(uuid) to service_role;

create function public.begin_bank_parse_execution(p_batch_id uuid,p_document_id uuid,p_sha256 text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare b public.document_batches; e public.bank_parse_executions; p public.ai_prompt_versions; pins jsonb;
begin
  b:=public.lock_bank_execution_batch(p_batch_id);
  if exists(select 1 from public.leads where id=b.lead_id and is_test)
    or p_sha256 is null or not exists(select 1 from public.documents d where d.id=p_document_id
      and d.batch_id=b.id and d.lead_id=b.lead_id and d.document_type='bank'
      and d.removed_at is null and d.sha256=p_sha256) then
    raise exception 'Bank execution manifest changed';
  end if;
  pins:=public.pin_live_prompt_versions(b.id);
  select * into p from public.ai_prompt_versions where id=(pins->>'bank_parse')::uuid
    and kind='bank_parse' and status='published';
  if not found then raise exception 'Bank execution prompt unavailable'; end if;
  insert into public.bank_parse_executions(batch_id,document_id,sha256,generation,prompt_version_id,prompt_sha256)
    values(b.id,p_document_id,p_sha256,b.bank_prompt_recovery_generation,p.id,p.content_sha256) returning * into e;
  return jsonb_build_object('id',e.id,'generation',e.generation,'promptVersionId',p.id,'promptSha256',p.content_sha256);
end $$;
revoke all on function public.begin_bank_parse_execution(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.begin_bank_parse_execution(uuid,uuid,text) to service_role;

create function public.finish_bank_parse_execution(p_execution_id uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare e public.bank_parse_executions;
begin
  select * into e from public.bank_parse_executions where id=p_execution_id;
  if not found then raise exception 'Bank execution unavailable'; end if;
  perform public.lock_bank_execution_batch(e.batch_id);
  select * into e from public.bank_parse_executions where id=p_execution_id for update nowait;
  -- A ledger completion does not prove the application persisted the response.
  -- Failed/uncertain physical sends and abandoned executions stay visible.
  if exists(select 1 from public.ai_api_requests r where r.bank_parse_execution_id=e.id
    and (r.state<>'completed' or not exists(select 1 from public.document_parse_attempts a
      where a.bank_parse_execution_id=e.id and a.document_id=e.document_id
        and a.test_run_id is null and a.parsed_at>=r.completed_at))) then
    return jsonb_build_object('kind','unfinished');
  end if;
  update public.bank_parse_executions set finished_at=coalesce(finished_at,clock_timestamp()) where id=e.id;
  return jsonb_build_object('kind','finished');
end $$;
revoke all on function public.finish_bank_parse_execution(uuid) from public,anon,authenticated;
grant execute on function public.finish_bank_parse_execution(uuid) to service_role;

create function public.check_bank_execution_evidence(p_batch_id uuid,p_document_id uuid,p_lead_id uuid,p_execution_id uuid)
returns public.bank_parse_executions language plpgsql security invoker set search_path='' as $$
declare b public.document_batches; e public.bank_parse_executions; d public.documents;
begin
  b:=public.lock_bank_execution_batch(p_batch_id);
  select * into d from public.documents where id=p_document_id;
  if d.id is null or d.batch_id is distinct from b.id or d.lead_id is distinct from b.lead_id
    or p_lead_id is distinct from b.lead_id or d.removed_at is not null or d.document_type<>'bank' then
    raise exception 'Bank execution document changed';
  end if;
  if p_execution_id is null and b.bank_prompt_recovery_generation=0 then return null; end if;
  select * into e from public.bank_parse_executions where id=p_execution_id;
  if e.id is null or e.finished_at is not null or e.batch_id is distinct from b.id
    or e.document_id is distinct from d.id or e.sha256 is distinct from d.sha256
    or e.generation<>b.bank_prompt_recovery_generation
    or e.prompt_version_id::text is distinct from b.prompt_version_ids->>'bank_parse' then
    raise exception 'Bank recovery requires current execution evidence';
  end if;
  return e;
end $$;
revoke all on function public.check_bank_execution_evidence(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.check_bank_execution_evidence(uuid,uuid,uuid,uuid) to service_role;

create function public.guard_bank_request_execution() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if new.bank_parse_execution_id is distinct from old.bank_parse_execution_id then
      raise exception 'Bank request execution is immutable';
    end if;
    return new;
  end if;
  if new.stage<>'bank_parse' or new.test_run_id is not null then return new; end if;
  new.bank_parse_execution_id:=coalesce(new.bank_parse_execution_id,
    nullif(current_setting('quibo.bank_parse_execution',true),'')::uuid);
  perform public.check_bank_execution_evidence(new.batch_id,new.document_id,new.lead_id,new.bank_parse_execution_id);
  return new;
end $$;
create trigger bank_request_execution before insert or update on public.ai_api_requests
  for each row execute function public.guard_bank_request_execution();
revoke all on function public.guard_bank_request_execution() from public,anon,authenticated;
grant execute on function public.guard_bank_request_execution() to service_role;

create function public.guard_bank_attempt_execution() returns trigger
language plpgsql security invoker set search_path='' as $$
declare b uuid; e public.bank_parse_executions;
begin
  if new.document_type<>'bank' or new.test_run_id is not null then return new; end if;
  select batch_id into b from public.documents where id=new.document_id;
  e:=public.check_bank_execution_evidence(b,new.document_id,new.lead_id,new.bank_parse_execution_id);
  if e.id is not null and (new.parsed is not null or new.prompt_sha256 is not null)
    and new.prompt_sha256 is distinct from e.prompt_sha256 then
    raise exception 'Bank execution prompt evidence changed';
  end if;
  return new;
end $$;
create trigger bank_attempt_execution before insert on public.document_parse_attempts
  for each row execute function public.guard_bank_attempt_execution();
revoke all on function public.guard_bank_attempt_execution() from public,anon,authenticated;
grant execute on function public.guard_bank_attempt_execution() to service_role;

-- Carry evidence through the existing atomic admission and fingerprint checks.
-- SET LOCAL reaches their ledger INSERT trigger without replacing their contracts.
create function public.begin_bank_execution_request(p_execution_id uuid,p_request jsonb,p_controlled boolean) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; previous text;
begin
  if p_execution_id is null or p_request->>'stage' is distinct from 'bank_parse' or p_controlled is null then
    raise exception 'Bank execution request invalid';
  end if;
  previous:=current_setting('quibo.bank_parse_execution',true);
  perform set_config('quibo.bank_parse_execution',p_execution_id::text,true);
  if p_controlled then
    result:=public.begin_controlled_statement_request((p_request->>'id')::uuid,(p_request->>'operationId')::uuid,
      (p_request->>'attemptNumber')::integer,(p_request->>'documentId')::uuid,(p_request->>'leadId')::uuid,
      (p_request->>'batchId')::uuid,'bank_parse',p_request->>'requestedModel',(p_request->>'startedAt')::timestamptz,p_request->>'sha256');
  else
    result:=public.begin_guarded_statement_request((p_request->>'id')::uuid,(p_request->>'operationId')::uuid,
      (p_request->>'attemptNumber')::integer,(p_request->>'documentId')::uuid,(p_request->>'leadId')::uuid,
      (p_request->>'batchId')::uuid,'bank_parse',p_request->>'requestedModel',(p_request->>'startedAt')::timestamptz,p_request->>'sha256');
  end if;
  perform set_config('quibo.bank_parse_execution',coalesce(previous,''),true);
  return result;
end $$;
revoke all on function public.begin_bank_execution_request(uuid,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.begin_bank_execution_request(uuid,jsonb,boolean) to service_role;

create function public.review_failed_bank_prompt_recovery(p_batch_id uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare b public.document_batches; d public.documents; old_prompt public.ai_prompt_versions;
  new_prompt public.ai_prompt_versions; manifest jsonb; reason text;
begin
  -- Match canonical claims before taking batch locks; use try-locks throughout
  -- to remain compatible with older functions that already hold other locks.
  if not pg_try_advisory_xact_lock(24160001,1)
    or not pg_try_advisory_xact_lock(hashtext('ai_prompt:bank_parse'))
    or not pg_try_advisory_xact_lock(24160003,1) then
    return jsonb_build_object('kind','refused','reason','busy');
  end if;
  if not exists(select 1 from public.document_batches where id=p_batch_id
    and lead_id is not null and intake_kind='statement' and superseded_at is null) then
    return jsonb_build_object('kind','refused','reason','batch_unavailable');
  end if;
  b:=public.lock_bank_execution_batch(p_batch_id);
  if not pg_try_advisory_xact_lock(hashtextextended(b.lead_id::text,9172026)) then
    return jsonb_build_object('kind','refused','reason','busy');
  end if;
  if not exists(select 1 from public.leads where id=b.lead_id and is_test=false) then
    return jsonb_build_object('kind','refused','reason','live_batch_required');
  end if;
  perform 1 from public.payments where lead_id=b.lead_id for update nowait;
  if exists(select 1 from public.payments where lead_id=b.lead_id and status='succeeded')
    or exists(select 1 from public.return_authorizations where lead_id=b.lead_id) then reason:='return_locked'; end if;
  select * into old_prompt from public.ai_prompt_versions where id=(b.prompt_version_ids->>'bank_parse')::uuid and kind='bank_parse' and status='published';
  select * into new_prompt from public.ai_prompt_versions where kind='bank_parse' and is_active and status='published';
  if old_prompt.id is null or new_prompt.id is null then reason:='prompt_unavailable';
  elsif old_prompt.id=new_prompt.id then reason:='already_current'; end if;
  -- Construct the exact manifest from the same locked rows used for eligibility.
  manifest:='[]'::jsonb;
  for d in select * from public.documents where batch_id=b.id and removed_at is null order by id for share nowait loop
    manifest:=manifest || jsonb_build_array(jsonb_build_object('id',d.id,'sha256',d.sha256));
    if d.document_type<>'bank' or d.sha256 is null or d.lead_id is distinct from b.lead_id then reason:='bank_manifest_required'; end if;
    if not pg_try_advisory_xact_lock(24160002,hashtext(b.lead_id::text||':bank:'||coalesce(d.sha256,d.id::text))) then
      return jsonb_build_object('kind','refused','reason','busy');
    end if;
    if (select outcome from public.document_parse_attempts where document_id=d.id and test_run_id is null order by parsed_at desc,id desc limit 1) is distinct from 'failed'
      or exists(select 1 from public.document_parse_attempts where document_id=d.id and test_run_id is null and outcome='reconciled') then reason:='failed_documents_required'; end if;
    if exists(select 1 from public.document_processing_holds where resolved_at is null and lead_id=b.lead_id and family='bank'
      and (document_id=d.id or sha256=d.sha256)) then reason:='processing_hold'; end if;
    if exists(select 1 from public.statement_send_permits where lead_id=b.lead_id and family='bank' and sha256=d.sha256 and consumed_at is null) then reason:='unused_send_permit'; end if;
    -- Include the same fingerprint's previous identity: reupload must not hide an
    -- uncertain request. A completed ledger alone cannot authorize another send.
    if exists(select 1 from public.ai_api_requests r join public.documents rd on rd.id=r.document_id
      where r.lead_id=b.lead_id and r.stage='bank_parse' and r.test_run_id is null
        and (r.document_id=d.id or rd.sha256=d.sha256) and
        (r.state<>'completed' or not exists(select 1 from public.document_parse_attempts a
          where a.document_id=r.document_id and a.test_run_id is null and a.parsed is not null and a.parsed_at>=r.completed_at))) then reason:='uncertain_transmission'; end if;
  end loop;
  if manifest='[]'::jsonb then reason:='empty_batch'; end if;
  if exists(select 1 from public.categorize_proposals where batch_id=b.id) then reason:='existing_proposals'; end if;
  if exists(select 1 from public.bank_parse_executions where batch_id=b.id and finished_at is null) then reason:='active_execution'; end if;
  if exists(select 1 from public.document_pipeline_steps where batch_id=b.id and
    (outcome='claimed' or outcome='expired' and finished_at is null)) then reason:='active_claim'; end if;
  if exists(select 1 from public.statement_ai_admissions where batch_id=b.id and state in ('prepared','transmitted','uncertain')) then reason:='active_admission'; end if;
  if reason is not null then return jsonb_build_object('kind','refused','reason',reason); end if;
  return jsonb_build_object('kind','eligible','manifest',manifest,'generation',b.bank_prompt_recovery_generation,
    'oldPrompt',jsonb_build_object('id',old_prompt.id,'version',old_prompt.version,'sha256',old_prompt.content_sha256),
    'newPrompt',jsonb_build_object('id',new_prompt.id,'version',new_prompt.version,'sha256',new_prompt.content_sha256));
exception when lock_not_available then return jsonb_build_object('kind','refused','reason','busy');
end $$;
revoke all on function public.review_failed_bank_prompt_recovery(uuid) from public,anon,authenticated;
grant execute on function public.review_failed_bank_prompt_recovery(uuid) to service_role;

create function public.recover_failed_bank_prompt(p_batch_id uuid,p_expected_old uuid,p_expected_new uuid,
  p_manifest jsonb,p_actor_id uuid,p_reason text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare reviewed jsonb; manifest jsonb; actor_email text; audit_id uuid; generation integer; lead uuid;
begin
  select email into actor_email from public.profiles where id=p_actor_id and role='admin' for share nowait;
  if not found or actor_email is null then return jsonb_build_object('kind','refused','reason','admin_required'); end if;
  if p_reason is null or length(trim(p_reason)) not between 10 and 1000 or jsonb_typeof(p_manifest) is distinct from 'array' then
    return jsonb_build_object('kind','refused','reason','invalid_review');
  end if;
  reviewed:=public.review_failed_bank_prompt_recovery(p_batch_id);
  if reviewed->>'kind'<>'eligible' then return reviewed; end if;
  select coalesce(jsonb_agg(x order by x->>'id'),'[]'::jsonb) into manifest from jsonb_array_elements(p_manifest) x;
  if p_expected_old::text is distinct from reviewed->'oldPrompt'->>'id'
    or p_expected_new::text is distinct from reviewed->'newPrompt'->>'id'
    or manifest is distinct from reviewed->'manifest' then
    return jsonb_build_object('kind','refused','reason','review_changed');
  end if;
  update public.document_batches set prompt_version_ids=jsonb_set(prompt_version_ids,'{bank_parse}',to_jsonb(p_expected_new::text)),
    bank_prompt_recovery_generation=bank_prompt_recovery_generation+1 where id=p_batch_id
    returning bank_prompt_recovery_generation,lead_id into generation,lead;
  insert into public.admin_audit_log(actor_id,actor_email,action,subject_type,subject_id,lead_id,outcome,metadata)
    values(p_actor_id,actor_email,'bank_prompt_recovered','batch',p_batch_id::text,lead,'success',jsonb_build_object(
      'manifest',manifest,'oldPromptId',p_expected_old,'newPromptId',p_expected_new,
      'oldPromptHash',reviewed->'oldPrompt'->>'sha256','newPromptHash',reviewed->'newPrompt'->>'sha256',
      'generation',generation,'reason',trim(p_reason))) returning id into audit_id;
  return jsonb_build_object('kind','recovered','generation',generation,'auditId',audit_id);
end $$;
revoke all on function public.recover_failed_bank_prompt(uuid,uuid,uuid,jsonb,uuid,text) from public,anon,authenticated;
grant execute on function public.recover_failed_bank_prompt(uuid,uuid,uuid,jsonb,uuid,text) to service_role;

comment on column public.admin_audit_log.action is 'Admin action vocabulary includes bank_prompt_recovered: atomic reviewed bank pin replacement; existing action values remain valid.';
