-- Durable, service-role-only evidence for ambiguous statement AI requests.
create table public.document_processing_holds (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id),
  lead_id uuid not null references public.leads(id),
  family text not null check (family in ('bank','credit_card','cis')),
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  reason text not null check (reason in ('uncertain_ai','missing_fingerprint','deadline_interrupted')),
  source_claim_id uuid references public.document_pipeline_steps(id),
  source_request_id uuid references public.ai_api_requests(id),
  detected_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz,
  resolved_by uuid,
  resolution_audit_id uuid references public.admin_audit_log(id),
  resolution_evidence text,
  check ((resolved_at is null and resolved_by is null and resolution_audit_id is null and resolution_evidence is null)
    or (resolved_at is not null and resolved_by is not null and resolution_audit_id is not null and length(trim(resolution_evidence))>0))
);
create unique index document_processing_holds_fingerprint_active
  on public.document_processing_holds(lead_id,family,sha256) where resolved_at is null and sha256 is not null;
create unique index document_processing_holds_document_active
  on public.document_processing_holds(document_id) where resolved_at is null;
create index document_processing_holds_lead_idx on public.document_processing_holds(lead_id,detected_at desc);
alter table public.document_processing_holds enable row level security;
revoke all on public.document_processing_holds from public,anon,authenticated,service_role;
grant select,insert,update on public.document_processing_holds to service_role;

create function public.guard_document_processing_hold() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' then raise exception 'Processing hold history cannot be deleted'; end if;
  if row(new.id,new.document_id,new.lead_id,new.family,new.sha256,new.reason,
      new.source_claim_id,new.source_request_id,new.detected_at)
    is distinct from row(old.id,old.document_id,old.lead_id,old.family,old.sha256,old.reason,
      old.source_claim_id,old.source_request_id,old.detected_at) then
    raise exception 'Processing hold provenance is immutable';
  end if;
  if old.resolved_at is not null and new is distinct from old then
    raise exception 'Processing hold resolution is immutable';
  end if;
  return new;
end $$;
create trigger document_processing_hold_guard before update or delete on public.document_processing_holds
  for each row execute function public.guard_document_processing_hold();
revoke all on function public.guard_document_processing_hold() from public,anon,authenticated;
grant execute on function public.guard_document_processing_hold() to service_role;

-- A staff resolution authorizes one intentional additional disclosure. It cannot be
-- reused by a duplicate Queue delivery or a second admin tab.
create table public.statement_send_permits (
  id uuid primary key default gen_random_uuid(),
  hold_id uuid not null unique references public.document_processing_holds(id),
  lead_id uuid not null references public.leads(id),
  family text not null check (family in ('bank','credit_card','cis')),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  audit_event_id uuid not null references public.admin_audit_log(id),
  created_at timestamptz not null default clock_timestamp(),
  consumed_at timestamptz,
  consumed_request_id uuid unique references public.ai_api_requests(id)
);
create unique index statement_send_permits_unconsumed on public.statement_send_permits(lead_id,family,sha256)
  where consumed_at is null;
alter table public.statement_send_permits enable row level security;
revoke all on public.statement_send_permits from public,anon,authenticated,service_role;
grant select,insert,update on public.statement_send_permits to service_role;

create function public.guard_statement_send_permit() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' then raise exception 'Statement send permit history cannot be deleted'; end if;
  if row(new.id,new.hold_id,new.lead_id,new.family,new.sha256,new.audit_event_id,new.created_at)
    is distinct from row(old.id,old.hold_id,old.lead_id,old.family,old.sha256,old.audit_event_id,old.created_at)
    or old.consumed_at is not null and new is distinct from old then
    raise exception 'Statement send permit is immutable';
  end if;
  return new;
end $$;
create trigger statement_send_permit_guard before update or delete on public.statement_send_permits
  for each row execute function public.guard_statement_send_permit();
revoke all on function public.guard_statement_send_permit() from public,anon,authenticated;
grant execute on function public.guard_statement_send_permit() to service_role;

-- Use the same transaction lock in record_processing_hold and the guarded AI begin.
-- The first key is constant so the second key has a stable lock domain.
create function public.statement_fingerprint_lock(p_lead_id uuid,p_family text,p_sha256 text,p_document_id uuid)
returns void language plpgsql security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(24160002,hashtext(p_lead_id::text||':'||p_family||':'||coalesce(p_sha256,p_document_id::text)));
end $$;
revoke all on function public.statement_fingerprint_lock(uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.statement_fingerprint_lock(uuid,text,text,uuid) to service_role;

create function public.find_processing_hold(p_document_id uuid,p_lead_id uuid,p_family text,p_sha256 text)
returns public.document_processing_holds language sql stable security invoker set search_path='' as $$
  select h from public.document_processing_holds h
  where h.resolved_at is null and h.lead_id=p_lead_id and h.family=p_family
    and (h.document_id=p_document_id or (p_sha256 is not null and h.sha256=p_sha256))
  order by (h.document_id=p_document_id) desc, h.detected_at desc limit 1;
$$;
revoke all on function public.find_processing_hold(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.find_processing_hold(uuid,uuid,text,text) to service_role;

create function public.record_processing_hold(
  p_document_id uuid,p_lead_id uuid,p_family text,p_sha256 text,p_reason text,
  p_source_claim_id uuid default null,p_source_request_id uuid default null)
returns public.document_processing_holds language plpgsql security invoker set search_path='' as $$
declare v_hold public.document_processing_holds; v_doc public.documents;
begin
  select * into v_doc from public.documents where id=p_document_id;
  if not found or v_doc.lead_id is distinct from p_lead_id or v_doc.document_type<>p_family
    or v_doc.sha256 is distinct from p_sha256 or p_reason not in ('uncertain_ai','missing_fingerprint','deadline_interrupted')
    then raise exception 'Invalid processing hold identity'; end if;
  perform public.statement_fingerprint_lock(p_lead_id,p_family,p_sha256,p_document_id);
  select * into v_hold from public.find_processing_hold(p_document_id,p_lead_id,p_family,p_sha256);
  if v_hold.id is not null then return v_hold; end if;
  insert into public.document_processing_holds(document_id,lead_id,family,sha256,reason,source_claim_id,source_request_id)
    values(p_document_id,p_lead_id,p_family,p_sha256,p_reason,p_source_claim_id,p_source_request_id)
    returning * into v_hold;
  return v_hold;
end $$;
revoke all on function public.record_processing_hold(uuid,uuid,text,text,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.record_processing_hold(uuid,uuid,text,text,text,uuid,uuid) to service_role;

create function public.resolve_processing_hold(
  p_hold_id uuid,p_actor_id uuid,p_audit_event_id uuid,p_evidence text,p_retry boolean)
returns public.document_processing_holds language plpgsql security invoker set search_path='' as $$
declare v_hold public.document_processing_holds;
begin
  select * into v_hold from public.document_processing_holds where id=p_hold_id for update;
  if not found or v_hold.resolved_at is not null then raise exception 'Processing hold unavailable'; end if;
  if length(trim(coalesce(p_evidence,'')))<10 or not exists(
    select 1 from public.admin_audit_log a where a.id=p_audit_event_id
      and a.actor_id=p_actor_id and a.action='statement_processing_hold_resolved'
      and a.subject_id=p_hold_id::text and a.outcome='success')
    then raise exception 'Audited resolution required'; end if;
  if p_retry and v_hold.sha256 is null then raise exception 'Fingerprint required for retry'; end if;
  update public.document_processing_holds set resolved_at=clock_timestamp(),resolved_by=p_actor_id,
    resolution_audit_id=p_audit_event_id,resolution_evidence=p_evidence where id=p_hold_id returning * into v_hold;
  if p_retry then
    insert into public.statement_send_permits(hold_id,lead_id,family,sha256,audit_event_id)
      values(v_hold.id,v_hold.lead_id,v_hold.family,v_hold.sha256,p_audit_event_id);
  end if;
  return v_hold;
end $$;
revoke all on function public.resolve_processing_hold(uuid,uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.resolve_processing_hold(uuid,uuid,uuid,text,boolean) to service_role;

-- Existing claims used ten-minute leases. Replace both canonical functions to
-- grant Queue jobs a fourteen-minute lease, while retaining their other checks.
do $$ declare definition text; signature regprocedure; begin
  foreach signature in array array[
    'public.claim_canonical_bank_pipeline_step(uuid,text,uuid,integer,integer)'::regprocedure,
    'public.claim_canonical_cis_pipeline_file(uuid,uuid,integer,integer)'::regprocedure
  ] loop
    select pg_get_functiondef(signature) into definition;
    if position('interval ''10 minutes''' in definition)=0 then
      raise exception 'Expected canonical ten-minute lease missing: %',signature;
    end if;
    execute replace(definition,'interval ''10 minutes''','interval ''14 minutes''');
  end loop;
end $$;
