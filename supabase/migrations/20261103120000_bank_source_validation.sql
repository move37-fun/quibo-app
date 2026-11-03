-- Local, bounded source checks. No AI send, human approval or parse-history rewrite.
create table public.bank_source_validation_attempts (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.document_batches(id),
  document_id uuid not null references public.documents(id),
  test_run_id uuid references public.ai_test_runs(id),
  snapshot jsonb not null check(jsonb_typeof(snapshot)='object'),
  started_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default (clock_timestamp()+interval '2 minutes'),
  finished_at timestamptz,
  disposition text check(disposition in ('finished','transient','expired','stale')),
  check((finished_at is null)=(disposition is null))
);
create index bank_source_attempt_snapshot on public.bank_source_validation_attempts(document_id,started_at);
alter table public.bank_source_validation_attempts enable row level security;
revoke all on public.bank_source_validation_attempts from public,anon,authenticated,service_role;
grant select,insert,update on public.bank_source_validation_attempts to service_role;

create table public.bank_running_balance_validations (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null unique references public.bank_source_validation_attempts(id),
  document_id uuid not null references public.documents(id),
  batch_id uuid not null references public.document_batches(id),
  test_run_id uuid references public.ai_test_runs(id),
  snapshot jsonb not null,
  result jsonb not null check(result->>'kind' in ('verified','rejected')),
  actor text not null default 'system:bank-source-validator' check(actor='system:bank-source-validator'),
  created_at timestamptz not null default clock_timestamp()
);
create index bank_source_validation_document on public.bank_running_balance_validations(document_id,created_at);
alter table public.bank_running_balance_validations enable row level security;
revoke all on public.bank_running_balance_validations from public,anon,authenticated,service_role;
grant select,insert on public.bank_running_balance_validations to service_role;

create function public.guard_bank_source_history() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' or tg_table_name='bank_running_balance_validations' then
    raise exception 'Bank source history is immutable';
  end if;
  if (to_jsonb(new)-'finished_at'-'disposition') is distinct from (to_jsonb(old)-'finished_at'-'disposition')
    or old.finished_at is not null and new is distinct from old then
    raise exception 'Bank source attempt identity is immutable';
  end if;
  return new;
end $$;
create trigger bank_source_attempt_guard before update or delete on public.bank_source_validation_attempts
  for each row execute function public.guard_bank_source_history();
create trigger bank_source_result_guard before update or delete on public.bank_running_balance_validations
  for each row execute function public.guard_bank_source_history();
revoke all on function public.guard_bank_source_history() from public,anon,authenticated;
grant execute on function public.guard_bank_source_history() to service_role;

-- Recomputed on every read and at both mutation boundaries. Immutable attempt ID
-- and digest bind the parsed JSON; the manifest includes all latest attempts and
-- holds, so changing any member invalidates grouping/categorisation evidence.
create function public.bank_source_snapshot(p_batch_id uuid,p_document_id uuid,p_test_run_id uuid,p_version text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare b public.document_batches; d public.documents; a public.document_parse_attempts; manifest jsonb;
begin
  if p_version is null or length(p_version) not between 1 and 80 then return null; end if;
  select * into b from public.document_batches where id=p_batch_id and superseded_at is null and intake_kind='statement';
  select * into d from public.documents where id=p_document_id and batch_id=b.id and lead_id=b.lead_id
    and document_type='bank' and removed_at is null and sha256 ~ '^[0-9a-f]{64}$';
  if b.id is null or d.id is null then return null; end if;
  if p_test_run_id is null then
    if not exists(select 1 from public.leads where id=b.lead_id and not is_test) then return null; end if;
  elsif not exists(select 1 from public.ai_test_runs r join public.leads l on l.id=r.test_lead_id
    where r.id=p_test_run_id and l.id=b.lead_id and l.is_test and r.status in ('running','completed','failed')
      and exists(select 1 from jsonb_array_elements(r.manifest) x where x->>'documentId'=d.id::text
        and x->>'batchId'=b.id::text and x->>'sha256'=d.sha256)) then return null;
  end if;
  select * into a from public.document_parse_attempts where document_id=d.id
    and test_run_id is not distinct from p_test_run_id order by parsed_at desc,id desc limit 1;
  -- A timestamp tie cannot establish which immutable reading is newest.
  if (select count(*) from public.document_parse_attempts where document_id=d.id
    and test_run_id is not distinct from p_test_run_id and parsed_at=a.parsed_at)>1 then return null; end if;
  if a.id is null or a.document_type<>'bank' or a.lead_id is distinct from b.lead_id
    or a.parsed is null or a.parsed='null'::jsonb then return null; end if;
  if exists(select 1 from public.statement_file_decisions where batch_id=b.id and file_path=d.storage_path and action='hold')
    or exists(select 1 from public.document_processing_holds where lead_id=b.lead_id and family='bank'
      and resolved_at is null and (document_id=d.id or sha256=d.sha256)) then return null; end if;
  if exists(select 1 from public.bank_parse_executions where batch_id=b.id and finished_at is null)
    or exists(select 1 from public.statement_ai_admissions where batch_id=b.id and stage in ('bank_parse','card_parse') and state in ('prepared','transmitted','uncertain'))
    or exists(select 1 from public.ai_api_requests r join public.documents rd on rd.id=r.document_id
      where r.lead_id=b.lead_id and r.stage='bank_parse' and r.test_run_id is not distinct from p_test_run_id
        and (r.document_id=d.id or rd.sha256=d.sha256)
        and (r.state<>'completed' or not exists(select 1 from public.document_parse_attempts pa
          where pa.document_id=r.document_id and pa.test_run_id is not distinct from p_test_run_id
            and pa.parsed is not null and pa.parsed_at>=r.completed_at))) then return null; end if;
  select jsonb_agg(jsonb_build_object('id',f.id,'sha256',f.sha256,'family',f.document_type,
    'attemptId',(select id from public.document_parse_attempts where document_id=f.id
      and test_run_id is not distinct from p_test_run_id order by parsed_at desc,id desc limit 1),
    'held',exists(select 1 from public.statement_file_decisions where batch_id=b.id and file_path=f.storage_path and action='hold')) order by f.id)
    into manifest from public.documents f where batch_id=b.id and removed_at is null;
  return jsonb_build_object('batchId',b.id,'leadId',b.lead_id,'documentId',d.id,'sha256',d.sha256,
    'attemptId',a.id,'parseDigest',encode(sha256(convert_to(a.parsed::text,'UTF8')),'hex'),
    'manifestDigest',encode(sha256(convert_to(manifest::text,'UTF8')),'hex'),
    'recoveryGeneration',b.bank_prompt_recovery_generation,'validatorVersion',p_version,'testRunId',p_test_run_id);
end $$;
revoke all on function public.bank_source_snapshot(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.bank_source_snapshot(uuid,uuid,uuid,text) to service_role;

-- Match existing admission/fingerprint, removal and authorisation lock domains.
-- Try-locks avoid inversion with older send paths that already hold a domain.
create function public.lock_bank_source_validation(p_snapshot jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare b public.document_batches; d public.documents;
begin
  if not pg_try_advisory_xact_lock(24160001,1) or not pg_try_advisory_xact_lock(24160003,1) then
    raise exception 'Bank source busy' using errcode='55P03';
  end if;
  begin
    b:=public.lock_bank_execution_batch((p_snapshot->>'batchId')::uuid);
  exception when raise_exception then return null;
  end;
  if not pg_try_advisory_xact_lock(hashtextextended(b.lead_id::text,9172026)) then
    raise exception 'Bank source busy' using errcode='55P03';
  end if;
  for d in select * from public.documents where batch_id=b.id and removed_at is null order by id for share nowait loop
    if not pg_try_advisory_xact_lock(24160002,hashtext(b.lead_id::text||':'||d.document_type||':'||coalesce(d.sha256,d.id::text))) then
      raise exception 'Bank source busy' using errcode='55P03';
    end if;
  end loop;
  perform 1 from public.payments where lead_id=b.lead_id for update nowait;
  if exists(select 1 from public.payments where lead_id=b.lead_id and status='succeeded')
    or exists(select 1 from public.return_authorizations where lead_id=b.lead_id) then return null; end if;
  return public.bank_source_snapshot(b.id,(p_snapshot->>'documentId')::uuid,
    (p_snapshot->>'testRunId')::uuid,p_snapshot->>'validatorVersion');
end $$;
revoke all on function public.lock_bank_source_validation(jsonb) from public,anon,authenticated;
grant execute on function public.lock_bank_source_validation(jsonb) to service_role;

create function public.begin_bank_source_validation(p_snapshot jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare actual jsonb; a public.bank_source_validation_attempts; v public.bank_running_balance_validations; attempts integer;
begin
  actual:=public.lock_bank_source_validation(p_snapshot);
  if actual is null then return jsonb_build_object('kind','unavailable'); end if;
  if actual is distinct from p_snapshot then return jsonb_build_object('kind','stale'); end if;
  select * into v from public.bank_running_balance_validations where document_id=(actual->>'documentId')::uuid and snapshot=actual;
  if found then return v.result||jsonb_build_object('validationId',v.id); end if;
  select * into a from public.bank_source_validation_attempts where document_id=(actual->>'documentId')::uuid and snapshot=actual order by started_at desc,id desc limit 1;
  if found and a.finished_at is null then
    if a.expires_at>clock_timestamp() then return jsonb_build_object('kind','busy'); end if;
    update public.bank_source_validation_attempts set finished_at=clock_timestamp(),disposition='expired' where id=a.id;
  end if;
  select count(*) into attempts from public.bank_source_validation_attempts where document_id=(actual->>'documentId')::uuid and snapshot=actual;
  if attempts>=2 then
    insert into public.bank_running_balance_validations(attempt_id,document_id,batch_id,test_run_id,snapshot,result)
      values(a.id,a.document_id,a.batch_id,a.test_run_id,actual,'{"kind":"rejected","reason":"technical_exhaustion"}') returning * into v;
    return v.result;
  end if;
  insert into public.bank_source_validation_attempts(batch_id,document_id,test_run_id,snapshot)
    values((actual->>'batchId')::uuid,(actual->>'documentId')::uuid,(actual->>'testRunId')::uuid,actual) returning * into a;
  return jsonb_build_object('kind','claimed','id',a.id,'snapshot',actual);
exception when lock_not_available then return jsonb_build_object('kind','busy');
end $$;
revoke all on function public.begin_bank_source_validation(jsonb) from public,anon,authenticated;
grant execute on function public.begin_bank_source_validation(jsonb) to service_role;

create function public.finish_bank_source_validation(p_attempt_id uuid,p_result jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare a public.bank_source_validation_attempts; actual jsonb; v public.bank_running_balance_validations; attempts integer;
begin
  select * into a from public.bank_source_validation_attempts where id=p_attempt_id;
  if not found then return jsonb_build_object('kind','stale'); end if;
  actual:=public.lock_bank_source_validation(a.snapshot);
  if actual is distinct from a.snapshot then
    update public.bank_source_validation_attempts set finished_at=clock_timestamp(),disposition='stale' where id=a.id and finished_at is null;
    return jsonb_build_object('kind','stale');
  end if;
  select * into v from public.bank_running_balance_validations where attempt_id=a.id;
  if found then return v.result||jsonb_build_object('validationId',v.id); end if;
  if a.finished_at is not null or a.expires_at<=clock_timestamp() then return jsonb_build_object('kind','stale'); end if;
  if p_result->>'kind'='transient' then
    update public.bank_source_validation_attempts set finished_at=clock_timestamp(),disposition='transient' where id=a.id;
    select count(*) into attempts from public.bank_source_validation_attempts where document_id=a.document_id and snapshot=a.snapshot;
    if attempts<2 then return jsonb_build_object('kind','retry'); end if;
    p_result:='{"kind":"rejected","reason":"technical_exhaustion"}';
  elsif p_result->>'kind'='verified' then
    if p_result->'evidence'->>'validatorVersion' is distinct from actual->>'validatorVersion'
      or p_result->'evidence'->>'currency' is distinct from 'GBP'
      or coalesce((p_result->'evidence'->>'pageCount')::integer not between 1 and 200,true)
      or coalesce((p_result->'evidence'->>'rowCount')::integer not between 2 and 10000,true)
      or coalesce(p_result->'evidence'->>'orderedRowsDigest' !~ '^[0-9a-f]{64}$',true)
      or not (p_result->'evidence' ?& array['validatorVersion','pageCount','rowCount','currency','orderedRowsDigest']) then
      raise exception 'Invalid bank source evidence';
    end if;
    update public.bank_source_validation_attempts set finished_at=clock_timestamp(),disposition='finished' where id=a.id;
  elsif p_result->>'kind'='rejected' and p_result->>'reason' in ('resource_limit','unsupported_pdf','unsupported_layout','incomplete_pages','source_mismatch','missing_source_identity','invalid_evidence','hash_mismatch','technical_exhaustion') then
    update public.bank_source_validation_attempts set finished_at=clock_timestamp(),disposition='finished' where id=a.id;
  else raise exception 'Invalid bank source verdict'; end if;
  insert into public.bank_running_balance_validations(attempt_id,document_id,batch_id,test_run_id,snapshot,result)
    values(a.id,a.document_id,a.batch_id,a.test_run_id,a.snapshot,p_result) returning * into v;
  return v.result||jsonb_build_object('validationId',v.id);
exception when lock_not_available then return jsonb_build_object('kind','busy');
end $$;
revoke all on function public.finish_bank_source_validation(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.finish_bank_source_validation(uuid,jsonb) to service_role;

create function public.get_current_bank_source_validations(p_batch_id uuid,p_test_run_id uuid,p_version text) returns jsonb
language sql security invoker set search_path='' as $$
  select jsonb_build_object('kind','available','validations',coalesce(jsonb_agg(jsonb_build_object(
    'id',v.id,'snapshot',v.snapshot,'result',v.result) order by v.document_id),'[]'::jsonb))
  from public.bank_running_balance_validations v where v.batch_id=p_batch_id and v.test_run_id is not distinct from p_test_run_id
    and v.snapshot=public.bank_source_snapshot(v.batch_id,v.document_id,v.test_run_id,p_version);
$$;
revoke all on function public.get_current_bank_source_validations(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.get_current_bank_source_validations(uuid,uuid,text) to service_role;

-- Test-run parses and direct customer holds did not take the bank execution lock.
-- Fence these existing writers too: a concurrent INSERT must not slip underneath
-- a source result or a categorisation commit that checked the current manifest.
create function public.fence_bank_source_evidence_mutation() returns trigger
language plpgsql security invoker set search_path='' as $$
declare batch uuid;
begin
  if tg_table_name='document_parse_attempts' then
    if new.document_type not in ('bank','credit_card') then return new; end if;
    select batch_id into batch from public.documents where id=new.document_id;
  else batch:=new.batch_id;
  end if;
  perform public.lock_bank_execution_batch(batch);
  return new;
end $$;
create trigger bank_source_parse_fence before insert on public.document_parse_attempts
  for each row execute function public.fence_bank_source_evidence_mutation();
create trigger bank_source_hold_fence before insert on public.statement_file_decisions
  for each row execute function public.fence_bank_source_evidence_mutation();
revoke all on function public.fence_bank_source_evidence_mutation() from public,anon,authenticated;
grant execute on function public.fence_bank_source_evidence_mutation() to service_role;
