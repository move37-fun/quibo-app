-- Accounting metadata only. Attribution IDs deliberately survive source/test-case deletion.
create table public.ai_api_requests (
  id uuid primary key,
  operation_id uuid not null,
  attempt_number integer not null check (attempt_number >= 0),
  lead_id uuid not null,
  document_id uuid,
  batch_id uuid,
  test_run_id uuid,
  stage text not null check (stage in ('bank_parse','card_parse','cis_parse','merchant_category')),
  requested_model text not null,
  returned_model text,
  started_at timestamptz not null,
  completed_at timestamptz,
  state text not null default 'pending' check (state in ('pending','completed','failed')),
  http_status integer check (http_status between 100 and 599),
  provider_request_id text,
  message_id text,
  stop_reason text,
  error_code text check (error_code in ('http_error','connection_error','stream_interrupted')),
  input_tokens bigint check (input_tokens between 0 and 9007199254740991),
  output_tokens bigint check (output_tokens between 0 and 9007199254740991),
  cache_read_tokens bigint check (cache_read_tokens between 0 and 9007199254740991),
  cache_write_5m_tokens bigint check (cache_write_5m_tokens between 0 and 9007199254740991),
  cache_write_1h_tokens bigint check (cache_write_1h_tokens between 0 and 9007199254740991),
  usage_status text not null default 'unknown' check (usage_status in ('known','unknown')),
  pricing_status text not null default 'unavailable' check (pricing_status in ('priced','unavailable')),
  profile jsonb,
  currency text not null default 'USD' check (currency = 'USD'),
  price_version_id text,
  rate_snapshot jsonb,
  cost_nano_usd bigint check (cost_nano_usd >= 0),
  unique(operation_id,attempt_number),
  check ((state = 'pending') = (completed_at is null)),
  check ((usage_status = 'known') = (input_tokens is not null and output_tokens is not null and cache_read_tokens is not null and cache_write_5m_tokens is not null and cache_write_1h_tokens is not null)),
  check ((pricing_status = 'priced') = (cost_nano_usd is not null and rate_snapshot is not null and price_version_id is not null)),
  check (pricing_status <> 'priced' or usage_status = 'known'),
  check (state <> 'pending' or (usage_status = 'unknown' and pricing_status = 'unavailable'))
);
create unique index ai_api_requests_provider_id on public.ai_api_requests(provider_request_id) where provider_request_id is not null;
create index ai_api_requests_lead_started on public.ai_api_requests(lead_id,started_at desc,id desc);
alter table public.ai_api_requests enable row level security;
-- Supabase default grants include TRUNCATE, which bypasses the row trigger.
revoke all on public.ai_api_requests from public, anon, authenticated, service_role;
grant select, insert, update on public.ai_api_requests to service_role;

-- Freeze ownership immediately and completed evidence permanently; pending response metadata may be filled once.
create function public.guard_ai_api_request() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'AI request evidence cannot be deleted'; end if;
  if old.state <> 'pending' and new is distinct from old then raise exception 'AI request evidence is final'; end if;
  if row(new.id,new.operation_id,new.attempt_number,new.lead_id,new.document_id,new.batch_id,new.test_run_id,new.stage,new.requested_model,new.started_at,new.currency)
     is distinct from row(old.id,old.operation_id,old.attempt_number,old.lead_id,old.document_id,old.batch_id,old.test_run_id,old.stage,old.requested_model,old.started_at,old.currency) then
    raise exception 'AI request attribution is immutable';
  end if;
  if (old.provider_request_id is not null and new.provider_request_id is distinct from old.provider_request_id)
     or (old.http_status is not null and new.http_status is distinct from old.http_status) then raise exception 'AI response identity is immutable'; end if;
  return new;
end;
$$;
create trigger ai_api_request_immutable before update or delete on public.ai_api_requests for each row execute function public.guard_ai_api_request();
revoke all on function public.guard_ai_api_request() from public, anon, authenticated;
grant execute on function public.guard_ai_api_request() to service_role;

-- Row locking makes identical replays harmless and conflicting finalisations observable.
create function public.finalize_ai_api_request(p_id uuid,p_result jsonb) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare v_old public.ai_api_requests; v_new public.ai_api_requests;
begin
  select * into v_old from public.ai_api_requests where id=p_id for update;
  if not found then return false; end if;
  v_new := v_old;
  v_new.state := p_result->>'state';
  if v_new.state not in ('completed','failed') or v_new.state is null then raise exception 'Invalid AI request final state'; end if;
  v_new.completed_at := (p_result->>'completedAt')::timestamptz;
  v_new.returned_model := p_result->>'returnedModel';
  v_new.message_id := p_result->>'messageId';
  v_new.stop_reason := p_result->>'stopReason';
  v_new.error_code := p_result->>'errorCode';
  v_new.input_tokens := (p_result->'usage'->>'inputTokens')::bigint;
  v_new.output_tokens := (p_result->'usage'->>'outputTokens')::bigint;
  v_new.cache_read_tokens := (p_result->'usage'->>'cacheReadTokens')::bigint;
  v_new.cache_write_5m_tokens := (p_result->'usage'->>'cacheWrite5mTokens')::bigint;
  v_new.cache_write_1h_tokens := (p_result->'usage'->>'cacheWrite1hTokens')::bigint;
  v_new.usage_status := case when p_result->'usage' is null or p_result->'usage' = 'null'::jsonb then 'unknown' else 'known' end;
  v_new.profile := jsonb_build_object('serviceTier',p_result->'profile'->'serviceTier','inferenceGeo',p_result->'profile'->'inferenceGeo','speed',p_result->'profile'->'speed','hasServerToolCharges',p_result->'profile'->'hasServerToolCharges');
  v_new.pricing_status := p_result->'quote'->>'status';
  if v_new.pricing_status = 'priced' then
    v_new.cost_nano_usd := (p_result->'quote'->>'costNanoUsd')::bigint;
    v_new.price_version_id := p_result->'quote'->'rates'->>'version';
    v_new.rate_snapshot := p_result->'quote'->'rates';
  else
    v_new.pricing_status := 'unavailable'; v_new.cost_nano_usd := null; v_new.price_version_id := null; v_new.rate_snapshot := null;
  end if;
  if v_old.state <> 'pending' then return v_new is not distinct from v_old; end if;
  update public.ai_api_requests set
    state=v_new.state,completed_at=v_new.completed_at,returned_model=v_new.returned_model,message_id=v_new.message_id,stop_reason=v_new.stop_reason,error_code=v_new.error_code,
    input_tokens=v_new.input_tokens,output_tokens=v_new.output_tokens,cache_read_tokens=v_new.cache_read_tokens,cache_write_5m_tokens=v_new.cache_write_5m_tokens,cache_write_1h_tokens=v_new.cache_write_1h_tokens,
    usage_status=v_new.usage_status,pricing_status=v_new.pricing_status,profile=v_new.profile,cost_nano_usd=v_new.cost_nano_usd,price_version_id=v_new.price_version_id,rate_snapshot=v_new.rate_snapshot
    where id=p_id;
  return true;
end;
$$;
revoke all on function public.finalize_ai_api_request(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.finalize_ai_api_request(uuid,jsonb) to service_role;

-- A single SQL snapshot covers every cost row, independent of the detail page or source-file visibility.
create function public.read_lead_ai_costs(p_lead_id uuid,p_before_started_at timestamptz default null,p_before_id uuid default null,p_limit integer default 25) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare v_result jsonb;
begin
  if (p_before_started_at is null) <> (p_before_id is null) or p_limit is null or p_limit not between 1 and 100 then raise exception 'Invalid AI cost cursor'; end if;
  with all_rows as materialized (select * from public.ai_api_requests where lead_id=p_lead_id),
  page_plus as (select * from all_rows where p_before_started_at is null or (started_at,id)<(p_before_started_at,p_before_id) order by started_at desc,id desc limit p_limit+1),
  page as (select * from page_plus order by started_at desc,id desc limit p_limit)
  select jsonb_build_object(
    'summary',(select jsonb_build_object(
      'totalNanoUsd',coalesce(sum(cost_nano_usd),0)::text,
      'parsingNanoUsd',coalesce(sum(cost_nano_usd) filter(where stage<>'merchant_category'),0)::text,
      'categorizationNanoUsd',coalesce(sum(cost_nano_usd) filter(where stage='merchant_category'),0)::text,
      'requestCount',count(*),'pricedRequestCount',count(cost_nano_usd),'excludedRequestCount',count(*)-count(cost_nano_usd),'lastRequestedAt',max(started_at)) from all_rows),
    'requests',coalesce((select jsonb_agg(jsonb_build_object(
      'id',id,'startedAt',started_at,'stage',stage,'model',coalesce(returned_model,requested_model),'state',state,'stopReason',stop_reason,
      'usage',case when usage_status='known' then jsonb_build_object('inputTokens',input_tokens,'outputTokens',output_tokens,'cacheReadTokens',cache_read_tokens,'cacheWrite5mTokens',cache_write_5m_tokens,'cacheWrite1hTokens',cache_write_1h_tokens) else null end,
      'costNanoUsd',cost_nano_usd::text,'providerRequestId',provider_request_id,'testRunId',test_run_id) order by started_at desc,id desc) from page),'[]'::jsonb),
    'nextCursor',case when (select count(*) from page_plus)>p_limit then (select jsonb_build_object('startedAt',started_at,'id',id) from page order by started_at asc,id asc limit 1) else null end
  ) into v_result;
  return v_result;
end;
$$;
revoke all on function public.read_lead_ai_costs(uuid,timestamptz,uuid,integer) from public, anon, authenticated;
grant execute on function public.read_lead_ai_costs(uuid,timestamptz,uuid,integer) to service_role;
