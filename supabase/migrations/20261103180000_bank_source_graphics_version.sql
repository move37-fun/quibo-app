-- Version the repaired PDF graphics/layout verifier. Preserve every historical
-- attempt/result; consumers require the new snapshot and admin resume creates
-- a fresh bounded local check without resetting parse/model budgets.

create or replace function public.current_bank_source_validation_ids(p_batch_id uuid,p_test_run_id uuid) returns uuid[]
language sql security invoker set search_path='' as $$
  select coalesce(array_agg(v.id order by v.id),'{}'::uuid[])
  from public.bank_running_balance_validations v
  where v.batch_id=p_batch_id and v.test_run_id is not distinct from p_test_run_id and v.result->>'kind'='verified'
    and v.snapshot=public.bank_source_snapshot(v.batch_id,v.document_id,v.test_run_id,'2026-11-03.2');
$$;
revoke all on function public.current_bank_source_validation_ids(uuid,uuid) from public,anon,authenticated;
grant execute on function public.current_bank_source_validation_ids(uuid,uuid) to service_role;

create or replace function public.current_lead_bank_source_validation_ids(p_lead_id uuid) returns uuid[]
language sql security invoker set search_path='' as $$
 select coalesce(array_agg(v.id order by v.id),'{}'::uuid[]) from public.bank_running_balance_validations v
 where v.snapshot->>'leadId'=p_lead_id::text and v.test_run_id is null and v.result->>'kind'='verified'
 and v.snapshot=public.bank_source_snapshot(v.batch_id,v.document_id,null,'2026-11-03.2');
$$;
revoke all on function public.current_lead_bank_source_validation_ids(uuid) from public,anon,authenticated;
grant execute on function public.current_lead_bank_source_validation_ids(uuid) to service_role;

-- Reenroll historical saved candidates through an audited admin action. This
-- schedules the ordinary local verifier; it cannot certify evidence or reset
-- either its attempt budget or the model admission/hop budgets.
create or replace function public.resume_bank_source_validation(p_batch_id uuid,p_snapshots jsonb,p_actor_id uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare s jsonb; current_snapshot jsonb; actor_email text; lead uuid;
begin
  select email into actor_email from public.profiles where id=p_actor_id and role='admin' for share nowait;
  if actor_email is null then return jsonb_build_object('kind','refused'); end if;
  if jsonb_typeof(p_snapshots) is distinct from 'array' or jsonb_array_length(p_snapshots)=0 then
    return jsonb_build_object('kind','refused');
  end if;
  for s in select value from jsonb_array_elements(p_snapshots) order by value->>'documentId' loop
    if s->>'batchId' is distinct from p_batch_id::text or s->>'testRunId' is not null
      or s->>'validatorVersion' is distinct from '2026-11-03.2' then
      return jsonb_build_object('kind','refused');
    end if;
    current_snapshot:=public.lock_bank_source_validation(s);
    if current_snapshot is distinct from s or exists(select 1 from public.bank_running_balance_validations where snapshot=s) then
      return jsonb_build_object('kind','refused');
    end if;
    lead:=(s->>'leadId')::uuid;
  end loop;
  -- No new parse can be the next selected step, including a pending customer
  -- retry. The snapshot lock/digest fences file replacement and new attempts.
  if exists(select 1 from public.documents d where d.batch_id=p_batch_id and d.removed_at is null
    and not exists(select 1 from public.document_parse_attempts a where a.document_id=d.id and a.test_run_id is null))
    or exists(select 1 from public.document_parse_retries where batch_id=p_batch_id and claimed_at is null) then
    return jsonb_build_object('kind','refused');
  end if;
  insert into public.admin_audit_log(actor_id,actor_email,action,subject_type,subject_id,lead_id,outcome,metadata)
    values(p_actor_id,actor_email,'bank_source_validation_resumed','batch',p_batch_id::text,lead,'success',jsonb_build_object('snapshots',p_snapshots));
  insert into public.document_pipeline_queue(batch_id,state,reason,next_attempt_at,give_up_at)
    values(p_batch_id,'pending',null,clock_timestamp(),clock_timestamp()+interval '30 minutes')
    on conflict(batch_id) do update set state='pending',reason=null,next_attempt_at=excluded.next_attempt_at,give_up_at=excluded.give_up_at;
  return jsonb_build_object('kind','queued');
exception when lock_not_available then return jsonb_build_object('kind','refused');
end $$;
revoke all on function public.resume_bank_source_validation(uuid,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.resume_bank_source_validation(uuid,jsonb,uuid) to service_role;
