-- A payment purchases an immutable original, with same-year revisions included.
-- All source writes and publication serialize on the existing authorization lock.
alter table public.payments add column return_authorization_id uuid
  references public.return_authorizations(id) on delete restrict;
create table public.paid_return_purchases (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete restrict,
  tax_year text not null,
  payment_id uuid not null unique references public.payments(id) on delete restrict,
  original_authorization_id uuid not null references public.return_authorizations(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique(lead_id,tax_year)
);
create table public.paid_return_revisions (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.paid_return_purchases(id) on delete restrict,
  lead_id uuid not null references public.leads(id) on delete restrict,
  predecessor_id uuid references public.paid_return_revisions(id) on delete restrict,
  profile_id uuid,
  filing_status text not null check(filing_status in ('not_filed','filed')),
  guidance_acknowledged boolean not null default false,
  status text not null default 'draft' check(status in ('draft','published')),
  version integer,
  snapshot jsonb,
  figure_digest text check(figure_digest ~ '^[0-9a-f]{64}$'),
  source_version bigint,
  declaration_id uuid references public.return_declarations(id) on delete restrict,
  artifact_id uuid references public.prepared_return_artifacts(id) on delete restrict,
  acknowledged_flag_codes text[],
  created_at timestamptz not null default now(),
  published_at timestamptz,
  check(filing_status <> 'filed' or guidance_acknowledged),
  check((status='draft' and version is null and snapshot is null and published_at is null)
    or (status='published' and version > 0 and snapshot is not null and figure_digest is not null
      and source_version is not null and declaration_id is not null and artifact_id is not null
      and acknowledged_flag_codes is not null and published_at is not null)),
  unique(purchase_id,version)
);
create unique index paid_return_revisions_one_draft on public.paid_return_revisions(purchase_id) where status='draft';
alter table public.return_declarations add column revision_id uuid references public.paid_return_revisions(id) on delete restrict,
  add column figure_digest text check(figure_digest ~ '^[0-9a-f]{64}$');
alter table public.question_submissions add column return_revision_id uuid references public.paid_return_revisions(id) on delete restrict;
create table public.return_revision_sources (
  lead_id uuid primary key references public.leads(id) on delete restrict,
  version bigint not null default 0 check(version >= 0)
);
alter table public.paid_return_purchases enable row level security;
alter table public.paid_return_revisions enable row level security;
alter table public.return_revision_sources enable row level security;
revoke all on public.paid_return_purchases, public.paid_return_revisions, public.return_revision_sources from public, anon, authenticated;
grant select, insert, update on public.paid_return_purchases, public.paid_return_revisions, public.return_revision_sources to service_role;

create function public.tg_paid_return_purchase() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op <> 'INSERT' then raise exception 'paid purchase is immutable'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.lead_id::text,9172026));
  if not exists(select 1 from public.payments p join public.return_authorizations a
    on a.id = new.original_authorization_id where p.id=new.payment_id
      and p.lead_id=new.lead_id and p.status='succeeded'
      and p.return_authorization_id=a.id and a.lead_id=new.lead_id and a.tax_year=new.tax_year)
    then raise exception 'purchase requires bound successful payment'; end if;
  return new;
end; $$;
create trigger paid_return_purchase_guard before insert or update or delete on public.paid_return_purchases
  for each row execute function public.tg_paid_return_purchase();
revoke all on function public.tg_paid_return_purchase() from public,anon,authenticated;

create function public.tg_paid_return_revision() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' or (tg_op='UPDATE' and old.status='published') then
    raise exception 'published revision is immutable'; end if;
  if not exists(select 1 from public.paid_return_purchases p where p.id=new.purchase_id and p.lead_id=new.lead_id)
    then raise exception 'revision purchase ownership mismatch'; end if;
  if new.predecessor_id is not null and not exists(select 1 from public.paid_return_revisions r
    where r.id=new.predecessor_id and r.purchase_id=new.purchase_id and r.status='published')
    then raise exception 'revision predecessor ownership mismatch'; end if;
  if tg_op='UPDATE' and (new.purchase_id,new.lead_id,new.predecessor_id,new.filing_status,new.guidance_acknowledged,new.profile_id,new.created_at)
    is distinct from (old.purchase_id,old.lead_id,old.predecessor_id,old.filing_status,old.guidance_acknowledged,old.profile_id,old.created_at)
    then raise exception 'revision context is immutable'; end if;
  return new;
end; $$;
create trigger paid_return_revision_guard before insert or update or delete on public.paid_return_revisions
  for each row execute function public.tg_paid_return_revision();
revoke all on function public.tg_paid_return_revision() from public,anon,authenticated;

-- Revision declarations are permanent evidence even before their PDF publishes.
create function public.tg_revision_declaration_immutable() returns trigger language plpgsql set search_path='' as $$
begin
  if old.revision_id is not null or (tg_op='UPDATE' and new.revision_id is not null)
    then raise exception 'revision declaration is immutable'; end if;
  return case when tg_op='DELETE' then old else new end;
end; $$;
create trigger revision_declaration_immutable before update or delete on public.return_declarations
  for each row execute function public.tg_revision_declaration_immutable();
revoke all on function public.tg_revision_declaration_immutable() from public,anon,authenticated;

-- Authorization bindings are write-once, including for failed/pending charges.
create function public.tg_payment_return_binding() returns trigger language plpgsql set search_path='' as $$
begin
  if old.return_authorization_id is not null and new.return_authorization_id is distinct from old.return_authorization_id
    then raise exception 'payment return binding is immutable'; end if;
  if new.return_authorization_id is not null and not exists(select 1 from public.return_authorizations a
    where a.id=new.return_authorization_id and a.lead_id=new.lead_id)
    then raise exception 'payment authorization ownership mismatch'; end if;
  return new;
end; $$;
create trigger payment_return_binding before update on public.payments for each row execute function public.tg_payment_return_binding();
revoke all on function public.tg_payment_return_binding() from public,anon,authenticated;

create function public.return_revision_source_version(p_lead_id uuid) returns bigint
language sql stable security invoker set search_path='' as $$
  select coalesce((select version from public.return_revision_sources where lead_id=p_lead_id),0);
$$;
revoke all on function public.return_revision_source_version(uuid) from public,anon,authenticated;
grant execute on function public.return_revision_source_version(uuid) to service_role;

-- A row lock alone cannot lock the absent counter. The lead advisory lock can.
create function public.bump_return_revision_source(p_lead_id uuid) returns void
language plpgsql security invoker set search_path='' as $$
begin
  if p_lead_id is null or not exists(select 1 from public.leads where id=p_lead_id) then return; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_lead_id::text,9172026));
  insert into public.return_revision_sources(lead_id,version) values(p_lead_id,1)
    on conflict(lead_id) do update set version=public.return_revision_sources.version+1;
end; $$;
revoke all on function public.bump_return_revision_source(uuid) from public,anon,authenticated;
grant execute on function public.bump_return_revision_source(uuid) to service_role;

create function public.tg_return_revision_source() returns trigger language plpgsql set search_path='' as $$
declare row_data jsonb; previous jsonb; affected uuid; actor uuid;
begin
  row_data := case when tg_op='DELETE' then to_jsonb(old) else to_jsonb(new) end;
  previous := case when tg_op='INSERT' then null else to_jsonb(old) end;
  if tg_op='UPDATE' and row_data=previous then return new; end if;
  if tg_table_name='leads' then
    -- Ownership affects answer projection; unrelated marketing fields do not.
    if tg_op='UPDATE' and (row_data->'tax_year',row_data->'tax_region',row_data->'verified_profile_id')
      is not distinct from (previous->'tax_year',previous->'tax_region',previous->'verified_profile_id') then return new; end if;
    perform public.bump_return_revision_source((row_data->>'id')::uuid);
  else
    affected := (row_data->>'lead_id')::uuid;
    perform public.bump_return_revision_source(affected);
    if tg_op='UPDATE' and previous->>'lead_id' is distinct from row_data->>'lead_id' then
      perform public.bump_return_revision_source((previous->>'lead_id')::uuid); end if;
    -- Person-owned vehicle choices affect every adopted case, including other years.
    if tg_table_name in ('vehicles','question_submissions') then
      actor := (row_data->>'profile_id')::uuid;
      for affected in select id from public.leads where verified_profile_id=actor
        or (tg_op='UPDATE' and verified_profile_id=(previous->>'profile_id')::uuid) order by id
      loop perform public.bump_return_revision_source(affected); end loop;
      if tg_table_name='vehicles' then perform public.bump_return_revision_source((row_data->>'created_lead_id')::uuid); end if;
    end if;
  end if;
  return case when tg_op='DELETE' then old else new end;
end; $$;
revoke all on function public.tg_return_revision_source() from public,anon,authenticated;
do $$ declare t text; begin
  foreach t in array array['question_submissions','customer_document_removals','bank_statement_uploads',
    'parsed_statements','categorize_proposals','statement_file_decisions','cis_documents','parsed_cis_statements',
    'cis_review_confirmations','cis_statement_pipeline_steps','vehicles','leads'] loop
    execute format('create trigger return_revision_source after insert or update or delete on public.%I for each row execute function public.tg_return_revision_source()',t);
  end loop;
end; $$;

-- Replace the original close with an owned active-revision exception. Unpaid
-- authorization remains closed, and permanent vehicle-method triggers remain.
create or replace function public.tg_question_submissions_before_authorization()
returns trigger language plpgsql set search_path='' as $$
declare p public.paid_return_purchases;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.lead_id::text,9172026));
  select * into p from public.paid_return_purchases where lead_id=new.lead_id
    and (new.tax_year is null or tax_year=new.tax_year);
  if found then
    if not exists(select 1 from public.paid_return_revisions r where r.id=new.return_revision_id
      and r.purchase_id=p.id and r.lead_id=new.lead_id and r.status='draft'
      and (new.profile_id is null or exists(select 1 from public.leads
        where id=new.lead_id and verified_profile_id=new.profile_id)))
      then raise exception 'revision_required' using errcode='55000'; end if;
  elsif new.return_revision_id is not null then raise exception 'revision_required' using errcode='55000';
  elsif exists(select 1 from jsonb_array_elements(new.payload->'entries') e where e->>'type'='disposition')
    and exists(select 1 from public.return_authorizations where lead_id=new.lead_id)
    then raise exception 'transaction decisions are closed after authorization' using errcode='55000';
  end if;
  return new;
end; $$;
revoke all on function public.tg_question_submissions_before_authorization() from public,anon,authenticated;

create function public.start_paid_return_revision(p_purchase_id uuid,p_predecessor_id uuid,
  p_filing_status text,p_guidance_acknowledged boolean,p_profile_id uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare p public.paid_return_purchases; r public.paid_return_revisions;
begin
  select * into p from public.paid_return_purchases where id=p_purchase_id;
  if not found then return null; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p.lead_id::text,9172026));
  perform 1 from public.paid_return_purchases where id=p.id for update;
  if p_filing_status not in ('not_filed','filed') then raise exception 'invalid filing status'; end if;
  if p_filing_status='filed' and not coalesce(p_guidance_acknowledged,false) then raise exception 'guidance_required'; end if;
  if p_predecessor_id is not null and not exists(select 1 from public.paid_return_revisions
    where id=p_predecessor_id and purchase_id=p.id and status='published') then raise exception 'invalid predecessor'; end if;
  if p_profile_id is not null and not exists(select 1 from public.leads where id=p.lead_id and verified_profile_id=p_profile_id)
    then raise exception 'revision actor ownership mismatch'; end if;
  select * into r from public.paid_return_revisions where purchase_id=p.id and status='draft';
  if found then return to_jsonb(r); end if;
  insert into public.paid_return_revisions(purchase_id,lead_id,predecessor_id,filing_status,guidance_acknowledged,profile_id)
    values(p.id,p.lead_id,p_predecessor_id,p_filing_status,p_guidance_acknowledged,p_profile_id) returning * into r;
  return to_jsonb(r);
end; $$;
revoke all on function public.start_paid_return_revision(uuid,uuid,text,boolean,uuid) from public,anon,authenticated;
grant execute on function public.start_paid_return_revision(uuid,uuid,text,boolean,uuid) to service_role;

create function public.publish_paid_return_revision(p_draft_id uuid,p_lead_id uuid,p_snapshot jsonb,
  p_digest text,p_source_version bigint,p_declaration_id uuid,p_artifact_id uuid,
  p_flag_codes text[],p_acknowledged_flag_codes text[],p_expected_version integer default null,
  p_artifact_digest text default null) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare p public.paid_return_purchases; r public.paid_return_revisions; next_version integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_lead_id::text,9172026));
  select * into r from public.paid_return_revisions where id=p_draft_id and lead_id=p_lead_id for update;
  if not found then return jsonb_build_object('kind','error','code','revision_required'); end if;
  if r.status='published' then
    if r.declaration_id=p_declaration_id and r.figure_digest=p_digest then return jsonb_build_object('kind','published','revision',to_jsonb(r)); end if;
    return jsonb_build_object('kind','error','code','figure_changed');
  end if;
  select * into p from public.paid_return_purchases where id=r.purchase_id for update;
  if p.tax_year is distinct from p_snapshot->>'taxYear' or not exists(select 1 from public.payments
    where id=p.payment_id and status='succeeded' and lead_id=p_lead_id and return_authorization_id=p.original_authorization_id)
    then return jsonb_build_object('kind','error','code','purchase_unavailable'); end if;
  if public.return_revision_source_version(p_lead_id) <> p_source_version
    then return jsonb_build_object('kind','error','code','figure_changed'); end if;
  if not exists(select 1 from public.return_declarations d where d.id=p_declaration_id and d.lead_id=p_lead_id
    and d.revision_id=r.id and d.figure_digest=p_digest and d.confirm_accurate and d.confirm_personally_responsible
    and d.confirm_checked_income_expenses and d.confirm_nothing_omitted)
    then return jsonb_build_object('kind','error','code','declaration_required'); end if;
  if not exists(select 1 from public.prepared_return_artifacts a where a.id=p_artifact_id and a.lead_id=p_lead_id
    and a.expires_at>now() and a.status in ('staged','ready')
    and (p_artifact_digest is null or a.figure_digest=p_artifact_digest))
    then return jsonb_build_object('kind','error','code','pdf_unavailable'); end if;
  if (select array_agg(distinct x order by x) from unnest(p_flag_codes) x)
    is distinct from (select array_agg(distinct x order by x) from unnest(p_acknowledged_flag_codes) x)
    then return jsonb_build_object('kind','error','code','second_check_flags'); end if;
  select coalesce(max(version),0)+1 into next_version from public.paid_return_revisions where purchase_id=p.id;
  if p_expected_version is not null and p_expected_version<>next_version
    then return jsonb_build_object('kind','error','code','figure_changed'); end if;
  update public.prepared_return_artifacts set status='ready' where id=p_artifact_id;
  update public.paid_return_revisions set status='published',version=next_version,snapshot=p_snapshot,
    figure_digest=p_digest,source_version=p_source_version,declaration_id=p_declaration_id,
    artifact_id=p_artifact_id,acknowledged_flag_codes=p_acknowledged_flag_codes,published_at=now()
    where id=r.id returning * into r;
  return jsonb_build_object('kind','published','revision',to_jsonb(r));
end; $$;
revoke all on function public.publish_paid_return_revision(uuid,uuid,jsonb,text,bigint,uuid,uuid,text[],text[],integer,text) from public,anon,authenticated;
grant execute on function public.publish_paid_return_revision(uuid,uuid,jsonb,text,bigint,uuid,uuid,text[],text[],integer,text) to service_role;

-- Preserve old named-argument callers through a defaulted additive parameter.
-- Creating a vehicle and its revision-tagged declaration is one transaction.
drop function if exists public.create_vehicle_with_submission(uuid,uuid,text,text,text);
create function public.create_vehicle_with_submission(
  p_lead_id uuid,p_profile_id uuid,p_label text,p_kind text,p_tax_year text,
  p_return_revision_id uuid default null
) returns uuid language plpgsql security invoker set search_path='' as $$
declare v_id uuid;
begin
  if length(btrim(p_label)) not between 1 and 60 or p_kind not in ('car','van','motorcycle')
    or p_lead_id is null then raise exception 'invalid vehicle declaration'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_lead_id::text,9172026));
  if p_profile_id is not null and not exists(select 1 from public.leads
    where id=p_lead_id and verified_profile_id=p_profile_id) then raise exception 'vehicle lead is not owned by verified profile'; end if;
  insert into public.vehicles(profile_id,lead_id,created_lead_id)
    values(p_profile_id,case when p_profile_id is null then p_lead_id else null end,p_lead_id) returning id into v_id;
  insert into public.question_submissions(lead_id,profile_id,tax_year,source,payload,return_revision_id)
    values(p_lead_id,p_profile_id,p_tax_year,'questions',
      jsonb_build_object('version',1,'entries',jsonb_build_array(jsonb_build_object('type','vehicle',
        'vehicleId',v_id,'label',btrim(p_label),'kind',p_kind))),p_return_revision_id);
  return v_id;
end; $$;
revoke all on function public.create_vehicle_with_submission(uuid,uuid,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.create_vehicle_with_submission(uuid,uuid,text,text,text,uuid) to service_role;
