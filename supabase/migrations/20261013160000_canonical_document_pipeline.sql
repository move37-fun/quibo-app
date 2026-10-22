-- Release A: canonical processing state beside the legacy Worker state. The old
-- claim RPC, queue, and lease tables remain valid until the canonical Worker is live.
create table public.document_pipeline_steps (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.document_batches(id),
  document_id uuid references public.documents(id),
  upload_link_id uuid references public.upload_links(id),
  file_path text,
  lead_id uuid,
  step text not null check (step in ('bank_parse','bank_categorise','cis_parse')),
  file_index integer not null,
  hop integer not null check (hop >= 0),
  outcome text not null default 'claimed' check (outcome in ('claimed','succeeded','failed','held','expired','stopped')),
  detail text,
  created_at timestamptz not null default now(),
  claimed_at timestamptz not null default now(),
  lease_expires_at timestamptz not null,
  finished_at timestamptz,
  check ((step='bank_categorise' and document_id is null and file_path is null and file_index=-1)
    or (step<>'bank_categorise' and document_id is not null and file_path is not null and file_index>=0))
);
create unique index document_pipeline_live_claim_idx on public.document_pipeline_steps(batch_id,step,file_index)
  where outcome='claimed';
create index document_pipeline_batch_idx on public.document_pipeline_steps(batch_id,created_at);
create index document_pipeline_link_idx on public.document_pipeline_steps(upload_link_id,created_at)
  where step='cis_parse';
create index document_pipeline_lead_day_idx on public.document_pipeline_steps(lead_id,created_at);
create index document_pipeline_created_idx on public.document_pipeline_steps(created_at);
alter table public.document_pipeline_steps enable row level security;
revoke all on public.document_pipeline_steps from public,anon,authenticated;
grant all on public.document_pipeline_steps to service_role;

create table public.document_pipeline_queue (
  batch_id uuid primary key references public.document_batches(id),
  state text not null default 'pending' check (state in ('pending','paused','blocked')),
  reason text,
  next_attempt_at timestamptz not null default now(),
  give_up_at timestamptz not null default (now()+interval '30 minutes')
);
create index document_pipeline_queue_due_idx on public.document_pipeline_queue(next_attempt_at)
  where state<>'blocked';
alter table public.document_pipeline_queue enable row level security;
revoke all on public.document_pipeline_queue from public,anon,authenticated;
grant all on public.document_pipeline_queue to service_role;

-- A customer's one technical retry is keyed to the stable file ID, not an index
-- that can be compacted by a removal.
create table public.document_parse_retries (
  document_id uuid primary key references public.documents(id),
  batch_id uuid not null references public.document_batches(id),
  requested_at timestamptz not null default now(),
  claimed_at timestamptz
);
alter table public.document_parse_retries enable row level security;
revoke all on public.document_parse_retries from public,anon,authenticated;
grant all on public.document_parse_retries to service_role;

create function public.guard_document_pipeline_step() returns trigger
language plpgsql set search_path = '' as $$
begin
  if TG_OP='DELETE' then raise exception 'document pipeline history cannot be deleted'; end if;
  if new.batch_id is distinct from old.batch_id or new.document_id is distinct from old.document_id
    or new.file_path is distinct from old.file_path
    or new.upload_link_id is distinct from old.upload_link_id or new.lead_id is distinct from old.lead_id
    or new.step is distinct from old.step or new.file_index is distinct from old.file_index
    or new.hop is distinct from old.hop or new.created_at is distinct from old.created_at
    or new.claimed_at is distinct from old.claimed_at then
    raise exception 'document pipeline claim identity is immutable';
  end if;
  return new;
end $$;
create trigger document_pipeline_step_guard before update or delete on public.document_pipeline_steps
  for each row execute function public.guard_document_pipeline_step();
revoke all on function public.guard_document_pipeline_step() from public,anon,authenticated;
grant execute on function public.guard_document_pipeline_step() to service_role;

create function public.refresh_document_pipeline_queue() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.step in ('bank_parse','bank_categorise') and old.outcome='claimed'
    and new.outcome in ('succeeded','failed') then
    update public.document_pipeline_queue set
      state=case when new.outcome='failed' then 'blocked' else 'pending' end,
      reason=case when new.outcome='failed' then coalesce(new.detail,'step_failed') else null end,
      next_attempt_at=clock_timestamp()+interval '1 minute',
      give_up_at=clock_timestamp()+interval '30 minutes'
      where batch_id=new.batch_id;
  end if;
  return new;
end $$;
create trigger document_pipeline_queue_on_finish after update of outcome on public.document_pipeline_steps
  for each row execute function public.refresh_document_pipeline_queue();
revoke all on function public.refresh_document_pipeline_queue() from public,anon,authenticated;
grant execute on function public.refresh_document_pipeline_queue() to service_role;

create function public.claim_canonical_bank_pipeline_step(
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
      order by created_at desc offset 299 limit 1;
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

create function public.claim_canonical_cis_pipeline_file(
  p_upload_link_id uuid,p_document_id uuid,p_file_index integer,p_hop integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_document public.documents%rowtype;
  v_batch public.document_batches%rowtype;
  v_now timestamptz;
  v_id uuid;
  v_processing_index integer;
begin
  perform pg_advisory_xact_lock(24160001,2);
  v_now:=clock_timestamp();
  select * into v_document from public.documents where id=p_document_id and removed_at is null;
  if not found then return jsonb_build_object('kind','unavailable'); end if;
  select * into v_batch from public.document_batches where id=v_document.batch_id for update;
  if not found or v_batch.intake_kind<>'cis' or v_batch.upload_link_id is distinct from p_upload_link_id
    or v_document.document_type<>'cis'
    or p_hop is null or p_hop<0 or p_hop>=30 then
    return jsonb_build_object('kind','blocked');
  end if;
  select count(*) into v_processing_index from public.documents d
    join public.document_batches b on b.id=d.batch_id
    where b.upload_link_id=p_upload_link_id and d.document_type='cis' and d.removed_at is null
      and (d.uploaded_at,d.file_index,d.id)<(v_document.uploaded_at,v_document.file_index,v_document.id);
  if p_file_index is distinct from v_processing_index then
    return jsonb_build_object('kind','blocked');
  end if;
  perform 1 from public.payments where lead_id=v_batch.lead_id for update;
  if exists(select 1 from public.payments where lead_id=v_batch.lead_id and status='succeeded') then
    return jsonb_build_object('kind','blocked');
  end if;
  if exists(select 1 from public.document_parse_attempts where document_id=p_document_id) then
    return jsonb_build_object('kind','blocked');
  end if;
  update public.document_pipeline_steps set outcome='expired',detail='lease_expired',finished_at=v_now
    where step='cis_parse' and upload_link_id=p_upload_link_id and outcome='claimed'
      and lease_expires_at<v_now;
  if exists(select 1 from public.document_pipeline_steps where step='cis_parse'
    and document_id=p_document_id and outcome='claimed') then
    return jsonb_build_object('kind','busy');
  end if;
  if (select count(*) from public.document_pipeline_steps where step='cis_parse'
      and upload_link_id=p_upload_link_id)>=30
    or (select count(*) from public.document_pipeline_steps where step='cis_parse'
      and lead_id=v_batch.lead_id and created_at>=date_trunc('day',v_now at time zone 'utc') at time zone 'utc')>=90
    or (select count(*) from public.document_pipeline_steps where step='cis_parse'
      and created_at>=date_trunc('day',v_now at time zone 'utc') at time zone 'utc')>=600 then
    return jsonb_build_object('kind','blocked');
  end if;
  insert into public.document_pipeline_steps(batch_id,document_id,upload_link_id,file_path,lead_id,
    step,file_index,hop,outcome,created_at,claimed_at,lease_expires_at)
    values(v_batch.id,p_document_id,p_upload_link_id,v_document.storage_path,v_batch.lead_id,'cis_parse',p_file_index,
      p_hop,'claimed',v_now,v_now,v_now+interval '10 minutes') returning id into v_id;
  return jsonb_build_object('kind','claimed','id',v_id,'documentId',p_document_id,
    'uploadLinkId',p_upload_link_id,'leadId',v_batch.lead_id,
    'filePath',v_document.storage_path,'fileIndex',p_file_index);
end $$;
revoke all on function public.claim_canonical_cis_pipeline_file(uuid,uuid,integer,integer)
  from public,anon,authenticated;
grant execute on function public.claim_canonical_cis_pipeline_file(uuid,uuid,integer,integer) to service_role;
