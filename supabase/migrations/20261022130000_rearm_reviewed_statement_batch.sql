-- An audited retry is an intentional new send. The Queue delivery is not
-- transactional with hold resolution, so the existing batch recovery row must
-- also be rearmed in the same transaction. If enqueue fails after the permit is
-- created, the minute sweep will dispatch it without another staff action.
create or replace function public.resolve_processing_hold(
  p_hold_id uuid,p_actor_id uuid,p_audit_event_id uuid,p_evidence text,p_retry boolean)
returns public.document_processing_holds language plpgsql security invoker set search_path='' as $$
declare v_hold public.document_processing_holds; v_batch_id uuid;
begin
  select * into v_hold from public.document_processing_holds where id=p_hold_id for update;
  if not found or v_hold.resolved_at is not null then raise exception 'Processing hold unavailable'; end if;
  if length(trim(coalesce(p_evidence,'')))<10 or not exists(
    select 1 from public.admin_audit_log a where a.id=p_audit_event_id
      and a.actor_id=p_actor_id and a.action='statement_processing_hold_resolved'
      and a.subject_id=p_hold_id::text and a.outcome='success')
    then raise exception 'Audited resolution required'; end if;
  if p_retry and v_hold.sha256 is null then raise exception 'Fingerprint required for retry'; end if;

  if p_retry and v_hold.family in ('bank','credit_card') then
    -- A hold can follow a byte-identical reupload. Rearm the newest live batch,
    -- not necessarily the original document named by the hold.
    select d.batch_id into v_batch_id from public.documents d
      join public.document_batches b on b.id=d.batch_id
      where d.lead_id=v_hold.lead_id and d.document_type=v_hold.family
        and d.sha256=v_hold.sha256 and d.removed_at is null and b.superseded_at is null
      order by d.uploaded_at desc,d.id desc limit 1;
    if v_batch_id is null then raise exception 'Live statement batch unavailable'; end if;
  end if;

  update public.document_processing_holds set resolved_at=clock_timestamp(),resolved_by=p_actor_id,
    resolution_audit_id=p_audit_event_id,resolution_evidence=p_evidence where id=p_hold_id returning * into v_hold;
  if p_retry then
    insert into public.statement_send_permits(hold_id,lead_id,family,sha256,audit_event_id)
      values(v_hold.id,v_hold.lead_id,v_hold.family,v_hold.sha256,p_audit_event_id);
    if v_batch_id is not null then
      insert into public.document_pipeline_queue(batch_id,state,reason,next_attempt_at,give_up_at)
        values(v_batch_id,'pending',null,clock_timestamp(),clock_timestamp()+interval '30 minutes')
        on conflict(batch_id) do update set state='pending',reason=null,
          next_attempt_at=excluded.next_attempt_at,give_up_at=excluded.give_up_at;
    end if;
  end if;
  return v_hold;
end $$;
