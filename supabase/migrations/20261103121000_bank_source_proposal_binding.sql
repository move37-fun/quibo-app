alter table public.categorize_proposals add column bank_source_validation_ids uuid[];

-- Version is part of the release contract with BANK_SOURCE_VALIDATOR_VERSION.
-- A future verifier version must update this atomic writer gate in its migration.
create function public.current_bank_source_validation_ids(p_batch_id uuid,p_test_run_id uuid) returns uuid[]
language sql security invoker set search_path='' as $$
  select coalesce(array_agg(v.id order by v.id),'{}'::uuid[])
  from public.bank_running_balance_validations v
  where v.batch_id=p_batch_id and v.test_run_id is not distinct from p_test_run_id and v.result->>'kind'='verified'
    and v.snapshot=public.bank_source_snapshot(v.batch_id,v.document_id,v.test_run_id,'2026-11-03.1');
$$;
revoke all on function public.current_bank_source_validation_ids(uuid,uuid) from public,anon,authenticated;
grant execute on function public.current_bank_source_validation_ids(uuid,uuid) to service_role;

-- Consumers must hold the same admission, fingerprint, batch and lead domains
-- as verification itself. A hold/request not yet committed is otherwise invisible
-- to the snapshot query even though it is about to invalidate these figures.
create function public.lock_bank_source_evidence_ids(p_ids uuid[]) returns void
language plpgsql security invoker set search_path='' as $$
declare evidence public.bank_running_balance_validations;
begin
  for evidence in select * from public.bank_running_balance_validations
    where id=any(p_ids) order by batch_id,document_id loop
    perform public.lock_bank_source_validation(evidence.snapshot);
  end loop;
end $$;
revoke all on function public.lock_bank_source_evidence_ids(uuid[]) from public,anon,authenticated;
grant execute on function public.lock_bank_source_evidence_ids(uuid[]) to service_role;

create function public.guard_bank_source_proposals() returns trigger
language plpgsql security invoker set search_path='' as $$
declare expected uuid[]; supplied uuid[]; lead uuid;
begin
  if new.reused_from_proposal_id is not null and exists (
    select 1 from public.categorize_proposals p where p.id=new.reused_from_proposal_id
      and cardinality(p.bank_source_validation_ids)>0
  ) then raise exception 'Bank source evidence cannot be copied across manifests'; end if;
  -- Existing batches without this evidence retain the old contract and schema compatibility.
  if new.bank_source_validation_ids is null and not exists(select 1 from public.bank_running_balance_validations where batch_id=new.batch_id) then return new; end if;
  perform public.lock_bank_source_evidence_ids(new.bank_source_validation_ids);
  perform public.lock_bank_execution_batch(new.batch_id);
  expected:=public.current_bank_source_validation_ids(new.batch_id,new.test_run_id);
  select coalesce(array_agg(x order by x),'{}'::uuid[]) into supplied from unnest(new.bank_source_validation_ids) x;
  if supplied is distinct from expected then raise exception 'Bank source evidence changed before categorisation persisted'; end if;
  select lead_id into lead from public.document_batches where id=new.batch_id;
  if not pg_try_advisory_xact_lock(hashtextextended(lead::text,9172026)) then
    raise exception 'Bank source evidence busy' using errcode='55P03';
  end if;
  if exists(select 1 from public.return_authorizations where lead_id=lead)
    or exists(select 1 from public.payments where lead_id=lead and status='succeeded') then
    raise exception 'Bank source evidence belongs to a locked return';
  end if;
  return new;
end $$;
create trigger bank_source_proposal_guard before insert on public.categorize_proposals
  for each row execute function public.guard_bank_source_proposals();
revoke all on function public.guard_bank_source_proposals() from public,anon,authenticated;
grant execute on function public.guard_bank_source_proposals() to service_role;

alter function public.review_failed_bank_prompt_recovery(uuid) rename to review_failed_bank_prompt_recovery_before_source;
revoke all on function public.review_failed_bank_prompt_recovery_before_source(uuid) from public,anon,authenticated;
grant execute on function public.review_failed_bank_prompt_recovery_before_source(uuid) to service_role;
create function public.review_failed_bank_prompt_recovery(p_batch_id uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare reviewed jsonb;
begin
  -- The original review takes the shared locks and keeps all existing refusals.
  reviewed:=public.review_failed_bank_prompt_recovery_before_source(p_batch_id);
  if reviewed->>'kind'='eligible' and cardinality(public.current_bank_source_validation_ids(p_batch_id,null))>0 then
    return jsonb_build_object('kind','refused','reason','source_verified_evidence');
  end if;
  return reviewed;
end $$;
revoke all on function public.review_failed_bank_prompt_recovery(uuid) from public,anon,authenticated;
grant execute on function public.review_failed_bank_prompt_recovery(uuid) to service_role;

-- Bind the pre-computation evidence read to the immutable return under the same
-- lead lock as validation, removal and parse writers. Frozen returns keep their IDs.
alter table public.return_authorizations add column bank_source_validation_ids uuid[];
create function public.current_lead_bank_source_validation_ids(p_lead_id uuid) returns uuid[]
language sql security invoker set search_path='' as $$
 select coalesce(array_agg(v.id order by v.id),'{}'::uuid[]) from public.bank_running_balance_validations v
 where v.snapshot->>'leadId'=p_lead_id::text and v.test_run_id is null and v.result->>'kind'='verified'
 and v.snapshot=public.bank_source_snapshot(v.batch_id,v.document_id,null,'2026-11-03.1');
$$;
revoke all on function public.current_lead_bank_source_validation_ids(uuid) from public,anon,authenticated;
grant execute on function public.current_lead_bank_source_validation_ids(uuid) to service_role;
create function public.guard_bank_source_authorization() returns trigger
language plpgsql security invoker set search_path='' as $$
declare expected uuid[]; supplied uuid[];
begin
 perform public.lock_bank_source_evidence_ids(new.bank_source_validation_ids);
 perform pg_advisory_xact_lock(hashtextextended(new.lead_id::text,9172026));
 expected:=public.current_lead_bank_source_validation_ids(new.lead_id);
 select coalesce(array_agg(x order by x),'{}'::uuid[]) into supplied from unnest(new.bank_source_validation_ids) x;
 if expected is distinct from supplied then raise exception 'return authorization document revision is stale'; end if;
 return new;
end $$;
create trigger bank_source_authorization_guard before insert on public.return_authorizations
 for each row execute function public.guard_bank_source_authorization();
revoke all on function public.guard_bank_source_authorization() from public,anon,authenticated;
grant execute on function public.guard_bank_source_authorization() to service_role;
