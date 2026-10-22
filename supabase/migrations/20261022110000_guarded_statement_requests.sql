-- One atomic authorization for every live statement disclosure, including admin
-- parse routes. The advisory lock has the same identity as hold creation.
create function public.begin_guarded_statement_request(
  p_request_id uuid,p_operation_id uuid,p_attempt_number integer,
  p_document_id uuid,p_lead_id uuid,p_batch_id uuid,p_stage text,
  p_requested_model text,p_started_at timestamptz,p_sha256 text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_doc public.documents;
  v_previous public.ai_api_requests;
  v_permit public.statement_send_permits;
  v_family text;
begin
  v_family:=case p_stage when 'bank_parse' then 'bank'
    when 'card_parse' then 'credit_card' when 'cis_parse' then 'cis' else null end;
  if v_family is null or p_attempt_number<>0 then return jsonb_build_object('kind','needs_review'); end if;
  select * into v_doc from public.documents where id=p_document_id and removed_at is null;
  if not found or v_doc.lead_id is distinct from p_lead_id
    or v_doc.document_type<>v_family or v_doc.batch_id is distinct from p_batch_id
    or v_doc.sha256 is distinct from p_sha256 then
    return jsonb_build_object('kind','needs_review');
  end if;
  if exists(select 1 from public.document_batches b where b.id=v_doc.batch_id and b.superseded_at is not null) then
    return jsonb_build_object('kind','needs_review');
  end if;
  perform public.statement_fingerprint_lock(p_lead_id,v_family,p_sha256,p_document_id);
  if p_sha256 is null then
    perform public.record_processing_hold(p_document_id,p_lead_id,v_family,null,'missing_fingerprint',null,null);
    return jsonb_build_object('kind','needs_review');
  end if;
  if exists(select 1 from public.document_processing_holds h where h.resolved_at is null
    and h.lead_id=p_lead_id and h.family=v_family and (h.document_id=p_document_id or h.sha256=p_sha256)) then
    return jsonb_build_object('kind','needs_review');
  end if;
  -- A staff permit is a deliberate exception to historical request evidence.
  select * into v_permit from public.statement_send_permits where lead_id=p_lead_id
    and family=v_family and sha256=p_sha256 and consumed_at is null for update;
  if not found then
    select r.* into v_previous from public.ai_api_requests r
      join public.documents d on d.id=r.document_id
      where r.lead_id=p_lead_id and d.document_type=v_family and d.sha256=p_sha256
        and r.stage=p_stage and r.test_run_id is null
      order by r.started_at desc,r.id desc limit 1;
    if v_previous.id is not null then
      -- A completed, durably stored parse attempt proves that the last model
      -- response reached the application. A ledger completion alone cannot.
      if not exists(select 1 from public.document_parse_attempts a
        where a.document_id=v_previous.document_id and a.parsed is not null
          and a.parsed_at>=v_previous.started_at) then
        perform public.record_processing_hold(p_document_id,p_lead_id,v_family,p_sha256,
          'uncertain_ai',null,v_previous.id);
        return jsonb_build_object('kind','needs_review');
      end if;
    end if;
  end if;
  insert into public.ai_api_requests(id,operation_id,attempt_number,lead_id,document_id,batch_id,
    test_run_id,stage,requested_model,started_at)
    values(p_request_id,p_operation_id,p_attempt_number,p_lead_id,p_document_id,p_batch_id,
      null,p_stage,p_requested_model,p_started_at);
  if v_permit.id is not null then
    update public.statement_send_permits set consumed_at=clock_timestamp(),consumed_request_id=p_request_id
      where id=v_permit.id;
  end if;
  return jsonb_build_object('kind','begun');
end $$;
revoke all on function public.begin_guarded_statement_request(uuid,uuid,integer,uuid,uuid,uuid,text,text,timestamptz,text)
  from public,anon,authenticated;
grant execute on function public.begin_guarded_statement_request(uuid,uuid,integer,uuid,uuid,uuid,text,text,timestamptz,text)
  to service_role;

-- Recovery uses the same identity and uncertainty rule, without creating a new
-- AI ledger row. A saved parsed payload after the latest request is the only safe
-- evidence that a prior model outcome was durably consumed.
create function public.assess_statement_transmission(
  p_document_id uuid,p_lead_id uuid,p_family text,p_sha256 text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_doc public.documents; v_previous public.ai_api_requests; v_stage text;
begin
  v_stage:=case p_family when 'bank' then 'bank_parse'
    when 'credit_card' then 'card_parse' when 'cis' then 'cis_parse' else null end;
  if v_stage is null then return jsonb_build_object('kind','needs_review'); end if;
  select * into v_doc from public.documents where id=p_document_id and removed_at is null;
  if not found or v_doc.lead_id is distinct from p_lead_id or v_doc.document_type<>p_family
    or v_doc.sha256 is distinct from p_sha256 then return jsonb_build_object('kind','needs_review'); end if;
  perform public.statement_fingerprint_lock(p_lead_id,p_family,p_sha256,p_document_id);
  if p_sha256 is null then
    perform public.record_processing_hold(p_document_id,p_lead_id,p_family,null,'missing_fingerprint',null,null);
    return jsonb_build_object('kind','needs_review');
  end if;
  if exists(select 1 from public.document_processing_holds h where h.resolved_at is null
    and h.lead_id=p_lead_id and h.family=p_family and (h.document_id=p_document_id or h.sha256=p_sha256)) then
    return jsonb_build_object('kind','needs_review');
  end if;
  -- A staff decision creates one unconsumed permit. The guarded begin will
  -- consume it atomically; a read-only recovery assessment must not recreate
  -- the very hold the staff member just resolved.
  if exists(select 1 from public.statement_send_permits p where p.lead_id=p_lead_id
    and p.family=p_family and p.sha256=p_sha256 and p.consumed_at is null) then
    return jsonb_build_object('kind','safe_to_send');
  end if;
  select r.* into v_previous from public.ai_api_requests r
    join public.documents d on d.id=r.document_id
    where r.lead_id=p_lead_id and d.document_type=p_family and d.sha256=p_sha256
      and r.stage=v_stage and r.test_run_id is null
    order by r.started_at desc,r.id desc limit 1;
  if v_previous.id is not null and not exists(
    select 1 from public.document_parse_attempts a where a.document_id=v_previous.document_id
      and a.parsed is not null and a.parsed_at>=v_previous.started_at) then
    perform public.record_processing_hold(p_document_id,p_lead_id,p_family,p_sha256,
      'uncertain_ai',null,v_previous.id);
    return jsonb_build_object('kind','needs_review');
  end if;
  return jsonb_build_object('kind','safe_to_send');
end $$;
revoke all on function public.assess_statement_transmission(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.assess_statement_transmission(uuid,uuid,text,text) to service_role;
