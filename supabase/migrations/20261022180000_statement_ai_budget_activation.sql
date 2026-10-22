-- Existing unknown ledger entries predate the controlled budget. Record an
-- explicit activation boundary: they remain visible for review but cannot
-- consume a new spending envelope for work that had no reservation authority.
-- All new unreserved CIS/legacy requests after activation still count.
create table public.statement_ai_budget_policy (
  id boolean primary key default true check (id),
  activated_at timestamptz not null default clock_timestamp()
);
insert into public.statement_ai_budget_policy(id) values(true);
alter table public.statement_ai_budget_policy enable row level security;
revoke all on public.statement_ai_budget_policy from public,anon,authenticated,service_role;
grant select on public.statement_ai_budget_policy to service_role;

create or replace function public.prepare_statement_ai_admission(
  p_id uuid,p_lead_id uuid,p_batch_id uuid,p_document_id uuid,
  p_stage text,p_model text,p_max_tokens integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_now timestamptz; v_max bigint; v_spend numeric; v_next timestamptz;
  v_provider_retry timestamptz; v_cutover timestamptz;
begin
  perform pg_advisory_xact_lock(24160003,1);
  v_now:=clock_timestamp();
  select activated_at into v_cutover from public.statement_ai_budget_policy where id=true;
  if v_cutover is null then return jsonb_build_object('kind','unavailable'); end if;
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
    where r.started_at>greatest(v_now-interval '24 hours',v_cutover) and r.test_run_id is null
      and r.cost_nano_usd is null
      and public.statement_ai_max_reserve(r.stage,r.requested_model,
        case when r.stage='merchant_category' then 16000 else 64000 end) is null) then
    return jsonb_build_object('kind','budget_hold');
  end if;
  select v_spend+coalesce(sum(coalesce(r.cost_nano_usd,
      public.statement_ai_max_reserve(r.stage,r.requested_model,
        case when r.stage='merchant_category' then 16000 else 64000 end))),0)
    into v_spend from public.ai_api_requests r
    where r.started_at>greatest(v_now-interval '24 hours',v_cutover) and r.test_run_id is null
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
