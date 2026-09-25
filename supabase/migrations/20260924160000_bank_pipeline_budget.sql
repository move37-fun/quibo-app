-- Only explicitly dispatched uploads enter this queue. Never enroll old uploads
-- by scanning storage. Pauses outlive the normal 30-minute transport retry window.
create table public.bank_statement_pipeline_queue (
  batch_id uuid primary key references public.bank_statement_uploads(id) on delete cascade,
  state text not null default 'pending' check (state in ('pending', 'paused', 'blocked')),
  reason text,
  next_attempt_at timestamptz not null default now(),
  give_up_at timestamptz not null default (now() + interval '30 minutes')
);
alter table public.bank_statement_pipeline_queue enable row level security;
revoke all on public.bank_statement_pipeline_queue from anon, authenticated;
grant all on public.bank_statement_pipeline_queue to service_role;
create index bank_pipeline_queue_due_idx on public.bank_statement_pipeline_queue(next_attempt_at)
  where state <> 'blocked';

-- This lock serializes the count AND reservation across all bank/card claims.
-- Model calls run outside the transaction. Existing history remains the ledger.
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
  insert into public.bank_statement_pipeline_queue(batch_id,state,reason,next_attempt_at,give_up_at)
    values(p_batch_id,'pending',null,v_now + interval '10 minutes',v_now + interval '40 minutes')
    on conflict(batch_id) do update set state='pending',reason=null,
      next_attempt_at=excluded.next_attempt_at,give_up_at=excluded.give_up_at;
  return jsonb_build_object('kind','claimed','id',v_id);
end;
$$;
revoke all on function public.claim_bank_pipeline_step(uuid,text,integer,integer) from public, anon, authenticated;
grant execute on function public.claim_bank_pipeline_step(uuid,text,integer,integer) to service_role;

-- Claim completion also refreshes recovery timing, in the same transaction.
create or replace function public.refresh_bank_pipeline_queue()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.outcome in ('succeeded','failed') and old.outcome = 'claimed' then
    update public.bank_statement_pipeline_queue set
      state = case when new.outcome = 'failed' then 'blocked' else 'pending' end,
      reason = case when new.outcome = 'failed' then coalesce(new.detail,'step_failed') else null end,
      next_attempt_at = clock_timestamp() + interval '1 minute',
      give_up_at = clock_timestamp() + interval '30 minutes'
      where batch_id = new.batch_id;
  end if;
  return new;
end;
$$;
revoke all on function public.refresh_bank_pipeline_queue() from public, anon, authenticated;
grant execute on function public.refresh_bank_pipeline_queue() to service_role;
create trigger bank_pipeline_queue_on_finish after update of outcome on public.bank_statement_pipeline_steps
  for each row execute function public.refresh_bank_pipeline_queue();
