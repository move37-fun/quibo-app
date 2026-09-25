-- One customer-requested retry per file, only for a malformed AI response.
create table public.bank_statement_parse_retries (
  batch_id uuid not null references public.bank_statement_uploads(id) on delete cascade,
  file_index integer not null check(file_index >= 0),
  requested_at timestamptz not null default now(),
  claimed_at timestamptz,
  primary key(batch_id,file_index)
);
alter table public.bank_statement_parse_retries enable row level security;
revoke all on public.bank_statement_parse_retries from public, anon, authenticated;
grant all on public.bank_statement_parse_retries to service_role;

create or replace function public.request_bank_parse_retry(p_batch_id uuid,p_file_index integer,p_lead_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_files jsonb; v_code text; v_detail text; v_outcome text; v_path text;
begin
  perform pg_advisory_xact_lock(24160000,1);
  select files into v_files from public.bank_statement_uploads where id=p_batch_id and lead_id=p_lead_id;
  if not found or p_file_index is null or p_file_index < 0 or p_file_index >= jsonb_array_length(v_files) then
    return jsonb_build_object('ok',false);
  end if;
  if exists(select 1 from public.statement_file_decisions where batch_id=p_batch_id and file_index=p_file_index and action='hold') then
    return jsonb_build_object('ok',false);
  end if;
  -- Repeated clicks acknowledge the same pending request without reserving twice.
  if exists(select 1 from public.bank_statement_parse_retries where batch_id=p_batch_id and file_index=p_file_index) then
    return jsonb_build_object('ok',exists(select 1 from public.bank_statement_parse_retries where batch_id=p_batch_id and file_index=p_file_index and claimed_at is null));
  end if;
  if (select count(*) from public.bank_statement_pipeline_steps where batch_id=p_batch_id) >= 29 then
    return jsonb_build_object('ok',false);
  end if;
  if exists(select 1 from public.bank_statement_pipeline_steps where batch_id=p_batch_id and outcome='claimed') then
    return jsonb_build_object('ok',false);
  end if;
  -- Existing categorization must never be silently made stale by adding a file.
  if exists(select 1 from public.categorize_proposals where batch_id=p_batch_id) then
    return jsonb_build_object('ok',false);
  end if;
  v_path := v_files -> p_file_index ->> 'path';
  select recon_code,detail,outcome into v_code,v_detail,v_outcome from public.parsed_statements
    where batch_id=p_batch_id and file_path=v_path order by parsed_at desc limit 1;
  if v_outcome is distinct from 'failed' or v_code is distinct from 'invalid_response'
    or coalesce(v_detail,'') like 'source_mismatch:%' then
    return jsonb_build_object('ok',false);
  end if;
  insert into public.bank_statement_parse_retries(batch_id,file_index) values(p_batch_id,p_file_index);
  insert into public.bank_statement_pipeline_queue(batch_id,state,reason,next_attempt_at,give_up_at)
    values(p_batch_id,'pending',null,clock_timestamp(),clock_timestamp()+interval '30 minutes')
    on conflict(batch_id) do update set state='pending',reason=null,
      next_attempt_at=excluded.next_attempt_at,give_up_at=excluded.give_up_at;
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.request_bank_parse_retry(uuid,integer,uuid) from public, anon, authenticated;
grant execute on function public.request_bank_parse_retry(uuid,integer,uuid) to service_role;

create or replace function public.claim_bank_pipeline_step(
  p_batch_id uuid, p_step text, p_file_index integer, p_hop integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_lead uuid;
  v_files jsonb;
  v_count integer;
  v_lead_retry timestamptz;
  v_global_retry timestamptz;
  v_retry timestamptz;
  v_id uuid;
  v_now timestamptz;
  v_path text;
begin
  perform pg_advisory_xact_lock(24160000, 1);
  v_now := clock_timestamp();
  select lead_id, files into v_lead, v_files
    from public.bank_statement_uploads where id = p_batch_id;
  if not found then return jsonb_build_object('kind', 'unavailable'); end if;
  if p_step not in ('parse', 'categorise') or p_hop < 0 or p_hop >= 29
     or p_file_index is null or p_step is null or p_hop is null
     or (p_step = 'parse' and (p_file_index < 0 or p_file_index >= jsonb_array_length(v_files)))
     or (p_step = 'categorise' and p_file_index <> -1) then
    return jsonb_build_object('kind', 'blocked');
  end if;
  if p_step = 'parse' then
    v_path := v_files -> p_file_index ->> 'path';
    -- A stale dispatch must not re-run a completed or failed file after its lease
    -- has released. Only one explicitly requested technical retry may pass.
    if exists(select 1 from public.parsed_statements where batch_id=p_batch_id and file_path=v_path)
      and not exists(select 1 from public.bank_statement_parse_retries where batch_id=p_batch_id and file_index=p_file_index and claimed_at is null) then
      return jsonb_build_object('kind','already_claimed');
    end if;
    if exists(select 1 from public.statement_file_decisions where batch_id=p_batch_id and file_index=p_file_index and action='hold') then
      return jsonb_build_object('kind','blocked');
    end if;
  end if;
  if exists(select 1 from public.bank_statement_pipeline_queue where batch_id = p_batch_id and state = 'blocked') then
    return jsonb_build_object('kind', 'blocked');
  end if;
  if exists(select 1 from public.bank_statement_pipeline_steps
    where batch_id = p_batch_id and step = p_step and file_index = p_file_index and outcome = 'claimed') then
    return jsonb_build_object('kind', 'already_claimed');
  end if;
  select count(*) into v_count from public.bank_statement_pipeline_steps where batch_id = p_batch_id;
  if v_count >= 29 then
    insert into public.bank_statement_pipeline_queue(batch_id,state,reason)
      values(p_batch_id,'blocked','batch_steps') on conflict(batch_id) do update set state='blocked',reason='batch_steps';
    return jsonb_build_object('kind', 'blocked');
  end if;
  -- 87 per lead and 300 globally, matching config/auto-pipeline.ts.
  -- The 87th newest claim must leave the window before there is a free slot.
  select created_at + interval '24 hours' into v_lead_retry
    from public.bank_statement_pipeline_steps
    where lead_id = v_lead and created_at > v_now - interval '24 hours'
    order by created_at desc offset 86 limit 1;
  select created_at + interval '24 hours' into v_global_retry
    from public.bank_statement_pipeline_steps
    where created_at > v_now - interval '24 hours'
    order by created_at desc offset 299 limit 1;
  v_retry := greatest(v_lead_retry, v_global_retry);
  if v_retry is not null then
    insert into public.bank_statement_pipeline_queue(batch_id,state,reason,next_attempt_at,give_up_at)
      values(p_batch_id,'paused','daily_allowance',v_retry,v_retry + interval '30 minutes')
      on conflict(batch_id) do update set state='paused', reason='daily_allowance',
        next_attempt_at=v_retry, give_up_at=v_retry + interval '30 minutes';
    return jsonb_build_object('kind','paused','retryAt',v_retry);
  end if;
  insert into public.bank_statement_pipeline_steps(batch_id,lead_id,step,file_index,hop,outcome,created_at)
    values(p_batch_id,v_lead,p_step,p_file_index,p_hop,'claimed',v_now) returning id into v_id;
  if p_step = 'parse' then
    update public.bank_statement_parse_retries set claimed_at=v_now
      where batch_id=p_batch_id and file_index=p_file_index and claimed_at is null;
  end if;
  insert into public.bank_statement_pipeline_queue(batch_id,state,reason,next_attempt_at,give_up_at)
    values(p_batch_id,'pending',null,v_now + interval '10 minutes',v_now + interval '40 minutes')
    on conflict(batch_id) do update set state='pending',reason=null,
      next_attempt_at=excluded.next_attempt_at,give_up_at=excluded.give_up_at;
  return jsonb_build_object('kind','claimed','id',v_id);
end;
$$;
revoke all on function public.claim_bank_pipeline_step(uuid,text,integer,integer) from public, anon, authenticated;
grant execute on function public.claim_bank_pipeline_step(uuid,text,integer,integer) to service_role;
