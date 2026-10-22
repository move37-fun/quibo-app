-- Temporarily triple the shared bank/card rolling-day allowance for campaign launch.
-- The per-lead (87) and per-batch (29) guards are unchanged.
create or replace function public.claim_canonical_bank_pipeline_step(
  p_batch_id uuid,p_step text,p_document_id uuid,p_file_index integer,p_hop integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_batch public.document_batches%rowtype;
  v_document public.documents%rowtype;
  v_step text;
  v_now timestamptz;
  v_lead_retry timestamptz;
  v_global_retry timestamptz;
  v_retry timestamptz;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(24160001,1);
  v_now:=clock_timestamp();
  select * into v_batch from public.document_batches where id=p_batch_id for update;
  if not found then return jsonb_build_object('kind','unavailable'); end if;
  if v_batch.intake_kind<>'statement' or p_step not in ('parse','categorise')
    or p_file_index is null or p_hop is null or p_hop<0 or p_hop>=29 then
    return jsonb_build_object('kind','blocked');
  end if;
  perform 1 from public.payments where lead_id=v_batch.lead_id for update;
  if exists(select 1 from public.payments where lead_id=v_batch.lead_id and status='succeeded') then
    return jsonb_build_object('kind','blocked');
  end if;
  v_step:=case when p_step='parse' then 'bank_parse' else 'bank_categorise' end;
  if p_step='parse' then
    select * into v_document from public.documents where id=p_document_id and batch_id=p_batch_id
      and file_index=p_file_index and removed_at is null;
    if not found or v_document.document_type not in ('bank','credit_card') then
      return jsonb_build_object('kind','blocked');
    end if;
    -- A stale dispatch cannot re-transmit a file after any completed attempt.
    -- Only a single explicit technical retry may override this guard.
    if exists(select 1 from public.document_parse_attempts where document_id=p_document_id)
      and not exists(select 1 from public.document_parse_retries where document_id=p_document_id and claimed_at is null) then
      return jsonb_build_object('kind','already_claimed');
    end if;
  elsif p_file_index<>-1 or p_document_id is not null then
    return jsonb_build_object('kind','blocked');
  end if;
  if exists(select 1 from public.document_pipeline_queue where batch_id=p_batch_id and state='blocked') then
    return jsonb_build_object('kind','blocked');
  end if;
  -- Expire abandoned leases inside the same transaction as the new reservation.
  update public.document_pipeline_steps set outcome='expired',detail='lease expired',finished_at=v_now
    where batch_id=p_batch_id and step in ('bank_parse','bank_categorise')
      and outcome='claimed' and lease_expires_at<v_now;
  if exists(select 1 from public.document_pipeline_steps where batch_id=p_batch_id
    and step=v_step and file_index=p_file_index and outcome='claimed') then
    return jsonb_build_object('kind','already_claimed');
  end if;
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
  select created_at+interval '24 hours' into v_global_retry from public.document_pipeline_steps
    where step in ('bank_parse','bank_categorise') and created_at>v_now-interval '24 hours'
      order by created_at desc offset 899 limit 1;
  v_retry:=greatest(v_lead_retry,v_global_retry);
  if v_retry is not null then
    insert into public.document_pipeline_queue(batch_id,state,reason,next_attempt_at,give_up_at)
      values(p_batch_id,'paused','daily_allowance',v_retry,v_retry+interval '30 minutes')
      on conflict(batch_id) do update set state='paused',reason='daily_allowance',
        next_attempt_at=v_retry,give_up_at=v_retry+interval '30 minutes';
    return jsonb_build_object('kind','paused','retryAt',v_retry);
  end if;
  insert into public.document_pipeline_steps(batch_id,document_id,file_path,lead_id,step,file_index,hop,
    outcome,created_at,claimed_at,lease_expires_at)
    values(p_batch_id,p_document_id,case when p_step='parse' then v_document.storage_path end,
      v_batch.lead_id,v_step,p_file_index,p_hop,
      'claimed',v_now,v_now,v_now+interval '10 minutes') returning id into v_id;
  if p_step='parse' then
    update public.document_parse_retries set claimed_at=v_now
      where document_id=p_document_id and claimed_at is null;
  end if;
  insert into public.document_pipeline_queue(batch_id,state,reason,next_attempt_at,give_up_at)
    values(p_batch_id,'pending',null,v_now+interval '10 minutes',v_now+interval '40 minutes')
    on conflict(batch_id) do update set state='pending',reason=null,
      next_attempt_at=excluded.next_attempt_at,give_up_at=excluded.give_up_at;
  return jsonb_build_object('kind','claimed','id',v_id);
end $$;
revoke all on function public.claim_canonical_bank_pipeline_step(uuid,text,uuid,integer,integer)
  from public,anon,authenticated;
grant execute on function public.claim_canonical_bank_pipeline_step(uuid,text,uuid,integer,integer) to service_role;


-- Resume only batches paused by the former shared ceiling. The normal claim
-- function still checks every limit and the parse-send ledger before model use.
update public.document_pipeline_queue
set state='pending', reason=null, next_attempt_at=clock_timestamp(),
    give_up_at=clock_timestamp()+interval '30 minutes'
where state='paused' and reason='daily_allowance';
