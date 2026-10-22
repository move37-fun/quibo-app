-- Additive admission authority. Existing Worker RPC signatures remain available
-- until the bank/card Worker has been verified in each environment.
create table public.statement_ai_admissions (
  id uuid primary key,
  lead_id uuid not null,
  batch_id uuid,
  document_id uuid,
  stage text not null check (stage in ('bank_parse','card_parse','merchant_category','cis_parse')),
  state text not null check (state in ('prepared','transmitted','settled','uncertain','canceled')),
  reserved_nano_usd bigint not null check (reserved_nano_usd > 0),
  actual_nano_usd bigint check (actual_nano_usd >= 0),
  review_audit_id uuid unique references public.admin_audit_log(id),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  transmitted_at timestamptz,
  finished_at timestamptz,
  check (state <> 'settled' or actual_nano_usd is not null),
  check (state <> 'transmitted' or transmitted_at is not null)
);
create index statement_ai_admissions_window_idx on public.statement_ai_admissions(created_at);
create index statement_ai_admissions_active_idx on public.statement_ai_admissions(expires_at)
  where state in ('prepared','transmitted');
alter table public.statement_ai_admissions enable row level security;
revoke all on public.statement_ai_admissions from public,anon,authenticated,service_role;
grant select,insert,update on public.statement_ai_admissions to service_role;

-- Four slots and US$100 per rolling 24 hours. The maximum is derived from
-- Opus 5's 1M-token context at the more expensive one-hour cache-write rate
-- ($10/MTok) plus the configured output limit at $25/MTok. No tool charges,
-- nonstandard speed, or unknown models are admitted by the controlled path.
create function public.statement_ai_max_reserve(p_stage text,p_model text,p_max_tokens integer)
returns bigint language sql immutable set search_path='' as $$
  select case
    when p_model is distinct from 'claude-opus-5' then null
    when p_stage in ('bank_parse','card_parse','cis_parse') and p_max_tokens=64000 then 11600000000::bigint
    when p_stage='merchant_category' and p_max_tokens=16000 then 10400000000::bigint
    else null end;
$$;
revoke all on function public.statement_ai_max_reserve(text,text,integer) from public,anon,authenticated;
grant execute on function public.statement_ai_max_reserve(text,text,integer) to service_role;

create function public.prepare_statement_ai_admission(
  p_id uuid,p_lead_id uuid,p_batch_id uuid,p_document_id uuid,
  p_stage text,p_model text,p_max_tokens integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_now timestamptz; v_max bigint; v_spend numeric; v_next timestamptz;
  v_provider_retry timestamptz;
begin
  perform pg_advisory_xact_lock(24160003,1);
  v_now:=clock_timestamp();
  v_max:=public.statement_ai_max_reserve(p_stage,p_model,p_max_tokens);
  if v_max is null or p_id is null or p_lead_id is null or
    (p_stage='merchant_category' and (p_batch_id is null or p_document_id is not null)) or
    (p_stage<>'merchant_category' and p_document_id is null) then
    return jsonb_build_object('kind','unavailable');
  end if;
  if exists(select 1 from public.statement_ai_admissions where id=p_id) then
    return jsonb_build_object('kind','unavailable');
  end if;
  select recent.started_at+interval '5 minutes' into v_provider_retry
    from (select r.started_at from public.ai_api_requests r
      where r.started_at>v_now-interval '5 minutes' and r.state='failed'
        and (r.http_status=429 or r.http_status between 500 and 599
          or r.error_code in ('connection_error','stream_interrupted'))
      order by r.started_at desc offset 2 limit 1) recent;
  if (select count(*) from public.ai_api_requests r
    where r.started_at>v_now-interval '5 minutes' and r.state='failed'
      and (r.http_status=429 or r.http_status between 500 and 599
        or r.error_code in ('connection_error','stream_interrupted')))>=3 then
    return jsonb_build_object('kind','provider_hold','retryAt',v_provider_retry);
  end if;
  -- A prepared reservation never authorized a send. A transmitted one may
  -- have reached the provider, so its maximum stays in the budget window.
  update public.statement_ai_admissions set state='canceled',finished_at=v_now
    where state='prepared' and expires_at<=v_now;
  update public.statement_ai_admissions set state='uncertain',finished_at=v_now
    where state='transmitted' and expires_at<=v_now;
  select min(expires_at) into v_next from public.statement_ai_admissions
    where state in ('prepared','transmitted','uncertain') and expires_at>v_now;
  if (select count(*) from public.statement_ai_admissions
      where state in ('prepared','transmitted','uncertain') and expires_at>v_now)>=4 then
    return jsonb_build_object('kind','waiting_capacity',
      'retryAt',least(v_next,v_now+interval '30 seconds'));
  end if;
  select coalesce(sum(case when state='settled' then actual_nano_usd
      else reserved_nano_usd end),0) into v_spend
    from public.statement_ai_admissions
    where created_at>v_now-interval '24 hours' and state<>'canceled';
  -- Include pre-rollout and CIS requests that have no admission row. Unknown
  -- usage is charged at the maximum, not silently treated as zero.
  if exists(select 1 from public.ai_api_requests r
    where r.started_at>v_now-interval '24 hours' and r.test_run_id is null
      and r.cost_nano_usd is null
      and public.statement_ai_max_reserve(r.stage,r.requested_model,
        case when r.stage='merchant_category' then 16000 else 64000 end) is null) then
    return jsonb_build_object('kind','budget_hold');
  end if;
  select v_spend+coalesce(sum(coalesce(r.cost_nano_usd,
      public.statement_ai_max_reserve(r.stage,r.requested_model,
        case when r.stage='merchant_category' then 16000 else 64000 end))),0)
    into v_spend from public.ai_api_requests r
    where r.started_at>v_now-interval '24 hours' and r.test_run_id is null
      and not exists(select 1 from public.statement_ai_admissions a where a.id=r.id);
  if v_spend is null or v_spend+v_max>100000000000::numeric then
    return jsonb_build_object('kind','budget_hold');
  end if;
  insert into public.statement_ai_admissions(id,lead_id,batch_id,document_id,stage,state,
    reserved_nano_usd,created_at,expires_at)
    values(p_id,p_lead_id,p_batch_id,p_document_id,p_stage,'prepared',v_max,v_now,
      v_now+interval '16 minutes');
  return jsonb_build_object('kind','prepared','id',p_id);
end $$;
revoke all on function public.prepare_statement_ai_admission(uuid,uuid,uuid,uuid,text,text,integer)
  from public,anon,authenticated;
grant execute on function public.prepare_statement_ai_admission(uuid,uuid,uuid,uuid,text,text,integer)
  to service_role;

create function public.cancel_statement_ai_admission(p_id uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare v_count integer;
begin
  update public.statement_ai_admissions set state='canceled',finished_at=clock_timestamp()
    where id=p_id and state='prepared';
  get diagnostics v_count=row_count;
  return v_count=1;
end $$;
revoke all on function public.cancel_statement_ai_admission(uuid) from public,anon,authenticated;
grant execute on function public.cancel_statement_ai_admission(uuid) to service_role;

create function public.begin_controlled_statement_request(
  p_request_id uuid,p_operation_id uuid,p_attempt_number integer,
  p_document_id uuid,p_lead_id uuid,p_batch_id uuid,p_stage text,
  p_requested_model text,p_started_at timestamptz,p_sha256 text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_admission public.statement_ai_admissions; v_result jsonb;
begin
  select * into v_admission from public.statement_ai_admissions where id=p_request_id for update;
  if not found or v_admission.state<>'prepared' or v_admission.expires_at<=clock_timestamp()
    or v_admission.lead_id is distinct from p_lead_id
    or v_admission.batch_id is distinct from p_batch_id
    or v_admission.document_id is distinct from p_document_id
    or v_admission.stage<>p_stage then
    return jsonb_build_object('kind','unavailable');
  end if;
  v_result:=public.begin_guarded_statement_request(p_request_id,p_operation_id,p_attempt_number,
    p_document_id,p_lead_id,p_batch_id,p_stage,p_requested_model,p_started_at,p_sha256);
  if v_result->>'kind'='begun' then
    update public.statement_ai_admissions set state='transmitted',transmitted_at=clock_timestamp()
      where id=p_request_id;
  else
    update public.statement_ai_admissions set state='canceled',finished_at=clock_timestamp()
      where id=p_request_id;
  end if;
  return v_result;
end $$;
revoke all on function public.begin_controlled_statement_request(uuid,uuid,integer,uuid,uuid,uuid,text,text,timestamptz,text)
  from public,anon,authenticated;
grant execute on function public.begin_controlled_statement_request(uuid,uuid,integer,uuid,uuid,uuid,text,text,timestamptz,text)
  to service_role;

create function public.begin_controlled_category_request(
  p_request_id uuid,p_operation_id uuid,p_attempt_number integer,
  p_lead_id uuid,p_batch_id uuid,p_requested_model text,p_started_at timestamptz,
  p_review_audit_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_admission public.statement_ai_admissions;
begin
  -- Distinct reservations do not lock each other. Serialize the first physical
  -- category send for a batch before checking its request history.
  perform pg_advisory_xact_lock(24160004,hashtext(p_batch_id::text));
  select * into v_admission from public.statement_ai_admissions where id=p_request_id for update;
  if not found or v_admission.state<>'prepared' or v_admission.expires_at<=clock_timestamp()
    or v_admission.lead_id is distinct from p_lead_id
    or v_admission.batch_id is distinct from p_batch_id
    or v_admission.document_id is not null
    or v_admission.stage<>'merchant_category' or p_attempt_number<>0
    or p_requested_model<>'claude-opus-5' then
    return jsonb_build_object('kind','unavailable');
  end if;
  -- Any earlier physical request requires review before another disclosure.
  -- A saved proposal does not authorize an automatic second send.
  if exists(select 1 from public.ai_api_requests r where r.batch_id=p_batch_id
    and r.stage='merchant_category' and r.test_run_id is null) then
    if p_review_audit_id is not null and exists(
      select 1 from public.admin_audit_log a where a.id=p_review_audit_id
        and a.action='ai_category_retry_approved' and a.outcome='success'
        and a.actor_id is not null and a.subject_id=p_batch_id::text
        and length(trim(coalesce(a.metadata->>'evidence','')))>=10
    ) and not exists(select 1 from public.statement_ai_admissions a
      where a.review_audit_id=p_review_audit_id) then
      update public.statement_ai_admissions set review_audit_id=p_review_audit_id
        where id=p_request_id;
    else
      update public.statement_ai_admissions set state='canceled',finished_at=clock_timestamp()
        where id=p_request_id;
      insert into public.document_pipeline_queue(batch_id,state,reason)
        values(p_batch_id,'blocked','category_needs_review') on conflict(batch_id)
        do update set state='blocked',reason='category_needs_review';
      return jsonb_build_object('kind','needs_review');
    end if;
  elsif p_review_audit_id is not null then
    update public.statement_ai_admissions set state='canceled',finished_at=clock_timestamp()
      where id=p_request_id;
    return jsonb_build_object('kind','unavailable');
  end if;
  insert into public.ai_api_requests(id,operation_id,attempt_number,lead_id,document_id,
    batch_id,test_run_id,stage,requested_model,started_at)
    values(p_request_id,p_operation_id,p_attempt_number,p_lead_id,null,p_batch_id,null,
      'merchant_category',p_requested_model,p_started_at);
  update public.statement_ai_admissions set state='transmitted',transmitted_at=clock_timestamp()
    where id=p_request_id;
  return jsonb_build_object('kind','begun');
end $$;
revoke all on function public.begin_controlled_category_request(uuid,uuid,integer,uuid,uuid,text,timestamptz,uuid)
  from public,anon,authenticated;
grant execute on function public.begin_controlled_category_request(uuid,uuid,integer,uuid,uuid,text,timestamptz,uuid)
  to service_role;

-- Ledger completion and slot release share one transaction. Unknown outcomes
-- retain their maximum budget reservation and slot until the safety deadline.
create function public.settle_statement_ai_admission() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.state='pending' and new.state<>'pending' then
    update public.statement_ai_admissions set
      state=case when new.cost_nano_usd is not null then 'settled' else 'uncertain' end,
      actual_nano_usd=new.cost_nano_usd,finished_at=clock_timestamp()
      where id=new.id and state='transmitted';
  end if;
  return new;
end $$;
create trigger statement_ai_admission_on_finalization after update of state on public.ai_api_requests
  for each row execute function public.settle_statement_ai_admission();
revoke all on function public.settle_statement_ai_admission() from public,anon,authenticated;
grant execute on function public.settle_statement_ai_admission() to service_role;

-- New signature only: an older Worker keeps using the unchanged five-argument
-- claim while schema is applied ahead of code. Capacity denial writes no claim.
create function public.claim_budgeted_bank_pipeline_step(
  p_batch_id uuid,p_step text,p_document_id uuid,p_file_index integer,
  p_hop integer,p_admission_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_batch public.document_batches%rowtype;
  v_document public.documents%rowtype;
  v_step text;
  v_now timestamptz;
  v_lead_retry timestamptz;
  v_admission jsonb;
begin
  perform pg_advisory_xact_lock(24160001,1);
  v_now:=clock_timestamp();
  select * into v_batch from public.document_batches where id=p_batch_id for update;
  if not found then return jsonb_build_object('kind','unavailable'); end if;
  if v_batch.intake_kind<>'statement' or p_step not in ('parse','categorise')
    or p_file_index is null or p_hop is null or p_hop<0 or p_hop>=29
    or p_admission_id is null then return jsonb_build_object('kind','blocked'); end if;
  perform 1 from public.payments where lead_id=v_batch.lead_id for update;
  if exists(select 1 from public.payments where lead_id=v_batch.lead_id and status='succeeded')
    then return jsonb_build_object('kind','blocked'); end if;
  v_step:=case when p_step='parse' then 'bank_parse' else 'bank_categorise' end;
  if p_step='parse' then
    select * into v_document from public.documents where id=p_document_id and batch_id=p_batch_id
      and file_index=p_file_index and removed_at is null;
    if not found or v_document.document_type not in ('bank','credit_card')
      then return jsonb_build_object('kind','blocked'); end if;
    if exists(select 1 from public.document_parse_attempts where document_id=p_document_id)
      and not exists(select 1 from public.document_parse_retries
        where document_id=p_document_id and claimed_at is null)
      then return jsonb_build_object('kind','already_claimed'); end if;
  elsif p_file_index<>-1 or p_document_id is not null then
    return jsonb_build_object('kind','blocked');
  end if;
  if exists(select 1 from public.document_pipeline_queue where batch_id=p_batch_id and state='blocked')
    then return jsonb_build_object('kind','blocked'); end if;
  update public.document_pipeline_steps set outcome='expired',detail='lease expired',finished_at=v_now
    where batch_id=p_batch_id and step in ('bank_parse','bank_categorise')
      and outcome='claimed' and lease_expires_at<v_now;
  if exists(select 1 from public.document_pipeline_steps where batch_id=p_batch_id
    and step=v_step and file_index=p_file_index and outcome='claimed')
    then return jsonb_build_object('kind','already_claimed'); end if;
  if (select count(*) from public.document_pipeline_steps where batch_id=p_batch_id
    and step in ('bank_parse','bank_categorise'))>=29 then
    insert into public.document_pipeline_queue(batch_id,state,reason)
      values(p_batch_id,'blocked','batch_steps') on conflict(batch_id)
      do update set state='blocked',reason='batch_steps';
    return jsonb_build_object('kind','blocked');
  end if;
  select created_at+interval '24 hours' into v_lead_retry from public.document_pipeline_steps
    where step in ('bank_parse','bank_categorise') and lead_id=v_batch.lead_id
      and created_at>v_now-interval '24 hours' order by created_at desc offset 86 limit 1;
  if v_lead_retry is not null then
    insert into public.document_pipeline_queue(batch_id,state,reason,next_attempt_at,give_up_at)
      values(p_batch_id,'paused','lead_daily_allowance',v_lead_retry,v_lead_retry+interval '30 minutes')
      on conflict(batch_id) do update set state='paused',reason='lead_daily_allowance',
        next_attempt_at=v_lead_retry,give_up_at=v_lead_retry+interval '30 minutes';
    return jsonb_build_object('kind','paused','retryAt',v_lead_retry);
  end if;
  v_admission:=public.prepare_statement_ai_admission(p_admission_id,v_batch.lead_id,
    p_batch_id,p_document_id,
    case when p_step='categorise' then 'merchant_category'
      when v_document.document_type='credit_card' then 'card_parse' else 'bank_parse' end,
    'claude-opus-5',case when p_step='categorise' then 16000 else 64000 end);
  if v_admission->>'kind'='waiting_capacity' then
    insert into public.document_pipeline_queue(batch_id,state,reason,next_attempt_at,give_up_at)
      values(p_batch_id,'paused','waiting_capacity',(v_admission->>'retryAt')::timestamptz,
        (v_admission->>'retryAt')::timestamptz+interval '30 minutes')
      on conflict(batch_id) do update set state='paused',reason='waiting_capacity',
        next_attempt_at=excluded.next_attempt_at,give_up_at=excluded.give_up_at;
    return jsonb_build_object('kind','waiting_capacity','retryAt',v_admission->>'retryAt');
  elsif v_admission->>'kind'='budget_hold' then
    -- The reviewed USD ceiling stays fixed. Recheck the rolling ledger window
    -- every five minutes so the batch drains after old spend falls out of it.
    insert into public.document_pipeline_queue(batch_id,state,reason,next_attempt_at,give_up_at)
      values(p_batch_id,'paused','budget_hold',v_now+interval '5 minutes',
        v_now+interval '35 minutes') on conflict(batch_id)
      do update set state='paused',reason='budget_hold',
        next_attempt_at=excluded.next_attempt_at,give_up_at=excluded.give_up_at;
    return jsonb_build_object('kind','budget_hold');
  elsif v_admission->>'kind'='provider_hold' then
    insert into public.document_pipeline_queue(batch_id,state,reason,next_attempt_at,give_up_at)
      values(p_batch_id,'paused','provider_hold',(v_admission->>'retryAt')::timestamptz,
        (v_admission->>'retryAt')::timestamptz+interval '30 minutes')
      on conflict(batch_id) do update set state='paused',reason='provider_hold',
        next_attempt_at=excluded.next_attempt_at,give_up_at=excluded.give_up_at;
    return v_admission;
  elsif v_admission->>'kind'<>'prepared' then
    return jsonb_build_object('kind','unavailable');
  end if;
  insert into public.document_pipeline_steps(id,batch_id,document_id,file_path,lead_id,step,
    file_index,hop,outcome,created_at,claimed_at,lease_expires_at)
    values(p_admission_id,p_batch_id,p_document_id,
      case when p_step='parse' then v_document.storage_path end,
      v_batch.lead_id,v_step,p_file_index,p_hop,'claimed',v_now,v_now,v_now+interval '14 minutes');
  if p_step='parse' then
    update public.document_parse_retries set claimed_at=v_now
      where document_id=p_document_id and claimed_at is null;
  end if;
  insert into public.document_pipeline_queue(batch_id,state,reason,next_attempt_at,give_up_at)
    values(p_batch_id,'pending',null,v_now+interval '14 minutes',v_now+interval '44 minutes')
    on conflict(batch_id) do update set state='pending',reason=null,
      next_attempt_at=excluded.next_attempt_at,give_up_at=excluded.give_up_at;
  return jsonb_build_object('kind','claimed','id',p_admission_id);
end $$;
revoke all on function public.claim_budgeted_bank_pipeline_step(uuid,text,uuid,integer,integer,uuid)
  from public,anon,authenticated;
grant execute on function public.claim_budgeted_bank_pipeline_step(uuid,text,uuid,integer,integer,uuid)
  to service_role;

-- Claim an alert once per reason per rolling day before calling the SMS provider.
-- An unknown SMS result is not retried automatically: that was the cause of the
-- previous 8,000-message alert loop.
create table public.statement_ai_alert_attempts (
  id uuid primary key default gen_random_uuid(),
  reason text not null check (reason in ('budget_hold','provider_hold')),
  attempted_at timestamptz not null default clock_timestamp(),
  send_status text not null default 'pending' check (send_status in ('pending','sent','unknown','failed'))
);
create index statement_ai_alert_attempts_reason_at on public.statement_ai_alert_attempts(reason,attempted_at desc);
alter table public.statement_ai_alert_attempts enable row level security;
revoke all on public.statement_ai_alert_attempts from public,anon,authenticated,service_role;
grant select,insert,update on public.statement_ai_alert_attempts to service_role;

create function public.claim_statement_ai_alert(p_reason text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_id uuid;
begin
  if p_reason not in ('budget_hold','provider_hold') then return null; end if;
  perform pg_advisory_xact_lock(24160003,2);
  if exists(select 1 from public.statement_ai_alert_attempts
    where reason=p_reason and attempted_at>clock_timestamp()-interval '24 hours')
    then return null; end if;
  insert into public.statement_ai_alert_attempts(reason) values(p_reason) returning id into v_id;
  return v_id;
end $$;
revoke all on function public.claim_statement_ai_alert(text) from public,anon,authenticated;
grant execute on function public.claim_statement_ai_alert(text) to service_role;

comment on column public.admin_audit_log.action is
  'Admin actions include ai_category_retry_approved (one audited approval for a second merchant-category model send), the statement-processing hold resolution and the existing admin action vocabulary.';
