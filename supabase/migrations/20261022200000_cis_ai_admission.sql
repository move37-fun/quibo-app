-- Phase 2 is additive and default-off. The existing CIS claim remains for rollback.
-- CIS work is keyed by upload link, which may span multiple document batches.
create table public.cis_pipeline_queue (
  upload_link_id uuid primary key,
  state text not null default 'pending' check (state in ('pending','paused','blocked')),
  reason text,
  hop integer not null default 0 check (hop>=0),
  next_attempt_at timestamptz not null default clock_timestamp(),
  give_up_at timestamptz not null default (clock_timestamp()+interval '30 minutes'),
  created_at timestamptz not null default clock_timestamp()
);
create index cis_pipeline_queue_due_idx on public.cis_pipeline_queue(next_attempt_at)
  where state in ('pending','paused');
alter table public.cis_pipeline_queue enable row level security;
revoke all on public.cis_pipeline_queue from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.cis_pipeline_queue to service_role;

create function public.claim_budgeted_cis_pipeline_file(
  p_upload_link_id uuid,p_document_id uuid,p_file_index integer,p_hop integer,p_admission_id uuid
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_document public.documents%rowtype;
  v_batch public.document_batches%rowtype;
  v_now timestamptz;
  v_processing_index integer;
  v_admission jsonb;
  v_retry timestamptz;
begin
  perform pg_advisory_xact_lock(24160001,2);
  v_now:=clock_timestamp();
  select * into v_document from public.documents where id=p_document_id and removed_at is null;
  if not found then return jsonb_build_object('kind','unavailable'); end if;
  select * into v_batch from public.document_batches where id=v_document.batch_id for update;
  if not found or v_batch.intake_kind<>'cis'
    or v_batch.upload_link_id is distinct from p_upload_link_id
    or v_document.document_type<>'cis' or v_batch.lead_id is null
    or v_document.lead_id is distinct from v_batch.lead_id
    or p_upload_link_id is null
    or p_hop is null or p_hop<0 or p_hop>=30 or p_admission_id is null then
    return jsonb_build_object('kind','blocked');
  end if;
  select count(*) into v_processing_index from public.documents d
    join public.document_batches b on b.id=d.batch_id
    where b.upload_link_id=p_upload_link_id and d.document_type='cis' and d.removed_at is null
      and (d.uploaded_at,d.file_index,d.id)<(v_document.uploaded_at,v_document.file_index,v_document.id);
  if p_file_index is distinct from v_processing_index then
    return jsonb_build_object('kind','blocked');
  end if;
  if exists(select 1 from public.cis_pipeline_queue
      where upload_link_id=p_upload_link_id and state='blocked') then
    return jsonb_build_object('kind','blocked');
  end if;
  select next_attempt_at into v_retry from public.cis_pipeline_queue
    where upload_link_id=p_upload_link_id and state='paused';
  if found and v_retry>v_now then
    return jsonb_build_object('kind','paused','retryAt',v_retry);
  end if;
  perform 1 from public.payments where lead_id=v_batch.lead_id for update;
  if exists(select 1 from public.payments where lead_id=v_batch.lead_id and status='succeeded')
    or exists(select 1 from public.document_parse_attempts where document_id=p_document_id) then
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
      and upload_link_id=p_upload_link_id)>=30 then
    insert into public.cis_pipeline_queue(upload_link_id,state,reason,hop)
      values(p_upload_link_id,'blocked','submission_steps',p_hop)
      on conflict(upload_link_id) do update set state='blocked',reason='submission_steps',hop=excluded.hop;
    return jsonb_build_object('kind','blocked');
  end if;
  if (select count(*) from public.document_pipeline_steps where step='cis_parse'
      and lead_id=v_batch.lead_id
      and created_at>=date_trunc('day',v_now at time zone 'utc') at time zone 'utc')>=90 then
    v_retry:=date_trunc('day',v_now at time zone 'utc') at time zone 'utc'+interval '1 day';
    insert into public.cis_pipeline_queue(upload_link_id,state,reason,hop,next_attempt_at,give_up_at)
      values(p_upload_link_id,'paused','lead_daily_allowance',p_hop,v_retry,v_retry+interval '30 minutes')
      on conflict(upload_link_id) do update set state='paused',reason='lead_daily_allowance',
        hop=excluded.hop,next_attempt_at=excluded.next_attempt_at,give_up_at=excluded.give_up_at;
    return jsonb_build_object('kind','paused','retryAt',v_retry);
  end if;
  v_admission:=public.prepare_statement_ai_admission(p_admission_id,v_batch.lead_id,
    v_batch.id,p_document_id,'cis_parse','claude-opus-5',64000);
  if v_admission->>'kind' in ('waiting_capacity','budget_hold','provider_hold') then
    v_retry:=case when v_admission->>'kind'='budget_hold' then v_now+interval '5 minutes'
      else (v_admission->>'retryAt')::timestamptz end;
    insert into public.cis_pipeline_queue(upload_link_id,state,reason,hop,next_attempt_at,give_up_at)
      values(p_upload_link_id,'paused',v_admission->>'kind',p_hop,v_retry,v_retry+interval '30 minutes')
      on conflict(upload_link_id) do update set state='paused',reason=excluded.reason,
        hop=excluded.hop,next_attempt_at=excluded.next_attempt_at,give_up_at=excluded.give_up_at;
    return v_admission;
  elsif v_admission->>'kind'<>'prepared' then
    return jsonb_build_object('kind','unavailable');
  end if;
  insert into public.document_pipeline_steps(id,batch_id,document_id,upload_link_id,file_path,lead_id,
    step,file_index,hop,outcome,created_at,claimed_at,lease_expires_at)
    values(p_admission_id,v_batch.id,p_document_id,p_upload_link_id,v_document.storage_path,
      v_batch.lead_id,'cis_parse',p_file_index,p_hop,'claimed',v_now,v_now,v_now+interval '14 minutes');
  insert into public.cis_pipeline_queue(upload_link_id,state,reason,hop,next_attempt_at,give_up_at)
    values(p_upload_link_id,'pending',null,p_hop+1,v_now+interval '14 minutes',v_now+interval '44 minutes')
    on conflict(upload_link_id) do update set state='pending',reason=null,hop=excluded.hop,
      next_attempt_at=excluded.next_attempt_at,give_up_at=excluded.give_up_at;
  return jsonb_build_object('kind','claimed','id',p_admission_id,'documentId',p_document_id,
    'uploadLinkId',p_upload_link_id,'leadId',v_batch.lead_id,
    'filePath',v_document.storage_path,'fileIndex',p_file_index);
end $$;
revoke all on function public.claim_budgeted_cis_pipeline_file(uuid,uuid,integer,integer,uuid)
  from public,anon,authenticated;
grant execute on function public.claim_budgeted_cis_pipeline_file(uuid,uuid,integer,integer,uuid)
  to service_role;

-- The existing audited hold resolution inserts a one-use send permit. Rearm
-- the matching CIS due row in that same transaction, so a lost Queue delivery
-- cannot strand an approved retry. A missing live document rolls the approval
-- back instead of leaving a permit with no recoverable work.
create function public.rearm_reviewed_cis_pipeline()
returns trigger language plpgsql security invoker set search_path='' as $$
declare v_upload_link_id uuid; v_now timestamptz; v_hop integer;
begin
  if new.family<>'cis' then return new; end if;
  select b.upload_link_id into v_upload_link_id from public.documents d
    join public.document_batches b on b.id=d.batch_id
    where d.lead_id=new.lead_id and d.document_type='cis'
      and d.sha256=new.sha256 and d.removed_at is null
      and b.intake_kind='cis' and b.superseded_at is null
    order by d.uploaded_at desc,d.id desc limit 1;
  if v_upload_link_id is null then raise exception 'Live CIS submission unavailable'; end if;
  select count(*) into v_hop from public.document_pipeline_steps
    where upload_link_id=v_upload_link_id and step='cis_parse';
  v_now:=clock_timestamp();
  insert into public.cis_pipeline_queue(upload_link_id,state,reason,hop,next_attempt_at,give_up_at)
    values(v_upload_link_id,'pending',null,v_hop,v_now,v_now+interval '30 minutes')
    on conflict(upload_link_id) do update set state='pending',reason=null,
      hop=excluded.hop,next_attempt_at=excluded.next_attempt_at,
      give_up_at=excluded.give_up_at;
  return new;
end $$;
revoke all on function public.rearm_reviewed_cis_pipeline() from public,anon,authenticated;
grant execute on function public.rearm_reviewed_cis_pipeline() to service_role;
create trigger rearm_reviewed_cis_pipeline after insert on public.statement_send_permits
  for each row execute function public.rearm_reviewed_cis_pipeline();
