-- Staging's affected bank file has six HTTP-200 pending AI request rows and no
-- saved parse. This scan also covers an old document whose bytes were reuploaded
-- under a new live document ID. It never sends anything to the model.
create function public.reconcile_uncertain_statement_requests(p_limit integer default 1000)
returns integer language plpgsql security invoker set search_path='' as $$
declare v record; v_count integer:=0;
begin
  if p_limit<1 or p_limit>1000 then raise exception 'Invalid recovery limit'; end if;
  for v in
    select d.id as document_id,d.lead_id,d.document_type as family,d.sha256,
      last_request.id as request_id,
      (select s.id from public.document_pipeline_steps s where s.document_id=last_request.document_id
        and s.claimed_at<=last_request.started_at order by s.claimed_at desc limit 1) as claim_id
    from public.documents d
    join public.document_batches b on b.id=d.batch_id
    join lateral (
      select r.id,r.document_id,r.started_at from public.ai_api_requests r
      join public.documents source on source.id=r.document_id
      where r.lead_id=d.lead_id and r.test_run_id is null
        and r.stage=case d.document_type when 'bank' then 'bank_parse'
          when 'credit_card' then 'card_parse' else 'cis_parse' end
        and source.document_type=d.document_type
        and (source.sha256=d.sha256 or (d.sha256 is null and source.id=d.id))
      order by r.started_at desc,r.id desc limit 1
    ) last_request on true
    where d.removed_at is null and b.superseded_at is null
      and last_request.started_at<=clock_timestamp()-interval '14 minutes'
      and not exists(select 1 from public.document_parse_attempts a
        where a.document_id=last_request.document_id and a.parsed is not null
          and a.parsed_at>=last_request.started_at)
      and not exists(select 1 from public.document_processing_holds h
        where h.resolved_at is null and h.lead_id=d.lead_id and h.family=d.document_type
          and (h.document_id=d.id or (d.sha256 is not null and h.sha256=d.sha256)))
      -- A reviewed request stays reviewed, including the interval between a
      -- staff retry decision and the next Queue claim. A later request starts
      -- after that resolution and can create a fresh hold if still uncertain.
      and not exists(select 1 from public.document_processing_holds h
        where h.resolved_at is not null and h.detected_at>=last_request.started_at
          and h.lead_id=d.lead_id and h.family=d.document_type
          and (h.document_id=d.id or (d.sha256 is not null and h.sha256=d.sha256)))
    order by last_request.started_at asc,d.uploaded_at asc
    limit p_limit
  loop
    perform public.record_processing_hold(v.document_id,v.lead_id,v.family,v.sha256,
      case when v.sha256 is null then 'missing_fingerprint' else 'uncertain_ai' end,
      v.claim_id,v.request_id);
    v_count:=v_count+1;
  end loop;
  return v_count;
end $$;
revoke all on function public.reconcile_uncertain_statement_requests(integer) from public,anon,authenticated;
grant execute on function public.reconcile_uncertain_statement_requests(integer) to service_role;
