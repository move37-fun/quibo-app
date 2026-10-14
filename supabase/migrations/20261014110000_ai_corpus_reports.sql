-- Private, test-only corpus linkage and evidence. A deleted test case removes
-- links/reports through the case FK; raw model evidence follows its test run.
create table public.ai_corpus_case_links (
  id uuid primary key default gen_random_uuid(),
  scenario_id text not null check (length(btrim(scenario_id)) between 1 and 200),
  fixture_version text not null check (length(btrim(fixture_version)) between 1 and 40),
  document_sha256 text not null check (document_sha256 ~ '^[0-9a-f]{64}$'),
  role text not null check (role in ('single','grouped')),
  case_id uuid not null references public.leads(id) on delete cascade,
  document_id uuid references public.documents(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (role='single' or document_id is null),
  unique (scenario_id,fixture_version,document_sha256,role)
);
create index ai_corpus_case_links_case_idx on public.ai_corpus_case_links(case_id);

create table public.ai_corpus_reports (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique check (idempotency_key ~ '^[0-9a-f]{64}$'),
  scenario_id text not null,
  fixture_version text not null,
  case_id uuid not null references public.leads(id) on delete cascade,
  run_id uuid references public.ai_test_runs(id) on delete cascade,
  status text not null check (status in ('passed','failed','unreviewed','blocked','known_defect')),
  report jsonb not null check (jsonb_typeof(report)='object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ai_corpus_reports_case_created_idx
  on public.ai_corpus_reports(case_id,created_at desc,id);
create index ai_corpus_reports_scenario_created_idx
  on public.ai_corpus_reports(scenario_id,created_at desc,id);

create table public.ai_corpus_model_responses (
  id uuid primary key default gen_random_uuid(),
  test_run_id uuid not null references public.ai_test_runs(id) on delete cascade,
  document_id uuid references public.documents(id) on delete cascade,
  stage text not null check (stage in ('bank_parse','card_parse','cis_parse','merchant_category')),
  raw_response text not null check (octet_length(raw_response) <= 1048576),
  created_at timestamptz not null default now()
);
create index ai_corpus_model_responses_run_idx
  on public.ai_corpus_model_responses(test_run_id,created_at,id);

-- Defensive row guards also protect against accidental direct service-role writes.
create function public.guard_ai_corpus_case_row() returns trigger
language plpgsql set search_path='' as $$
begin
  if not exists(select 1 from public.leads where id=new.case_id and is_test=true
    and test_deletion_started_at is null) then
    raise exception 'Corpus case must be an active test lead' using errcode='23514';
  end if;
  if new.document_id is not null and not exists(select 1 from public.documents
    where id=new.document_id and lead_id=new.case_id and removed_at is null
      and sha256=new.document_sha256) then
    raise exception 'Corpus document does not belong to test case' using errcode='23514';
  end if;
  return new;
end $$;
create trigger ai_corpus_case_row_guard before insert or update on public.ai_corpus_case_links
  for each row execute function public.guard_ai_corpus_case_row();

create function public.guard_ai_corpus_report_row() returns trigger
language plpgsql set search_path='' as $$
begin
  if not exists(select 1 from public.leads where id=new.case_id and is_test=true
    and test_deletion_started_at is null) then
    raise exception 'Corpus report must belong to an active test case' using errcode='23514';
  end if;
  if new.run_id is not null and not exists(select 1 from public.ai_test_runs
    where id=new.run_id and test_lead_id=new.case_id) then
    raise exception 'Corpus run does not belong to test case' using errcode='23514';
  end if;
  if jsonb_typeof(new.report->'caseIds') is distinct from 'array'
    or new.report->'caseIds'->>0 is distinct from new.case_id::text
    or new.report->>'scenarioId' is distinct from new.scenario_id
    or new.report->>'status' is distinct from new.status then
    raise exception 'Corpus report metadata differs from its row' using errcode='23514';
  end if;
  if exists(select 1 from jsonb_array_elements_text(new.report->'caseIds') entry
    where not exists(select 1 from public.leads l where l.id=entry.value::uuid
      and l.is_test=true and l.test_deletion_started_at is null)) then
    raise exception 'Corpus report references a customer case' using errcode='23514';
  end if;
  if jsonb_typeof(new.report->'runIds') is distinct from 'array'
    or (new.run_id is not null and new.report->'runIds'->>0 is distinct from new.run_id::text) then
    raise exception 'Corpus report run metadata differs from its row' using errcode='23514';
  end if;
  if exists(select 1 from jsonb_array_elements_text(new.report->'runIds') entry
    where not exists(select 1 from public.ai_test_runs r where r.id=entry.value::uuid
      and exists(select 1 from jsonb_array_elements_text(new.report->'caseIds') case_entry
        where case_entry.value::uuid=r.test_lead_id))) then
    raise exception 'Corpus report references another run' using errcode='23514';
  end if;
  new.updated_at=now();
  return new;
end $$;
create trigger ai_corpus_report_row_guard before insert or update on public.ai_corpus_reports
  for each row execute function public.guard_ai_corpus_report_row();

create function public.guard_ai_corpus_model_response_row() returns trigger
language plpgsql set search_path='' as $$
declare v_case_id uuid;
begin
  select r.test_lead_id into v_case_id from public.ai_test_runs r
    join public.leads l on l.id=r.test_lead_id
    where r.id=new.test_run_id and l.is_test=true and l.test_deletion_started_at is null;
  if v_case_id is null then
    raise exception 'Corpus evidence requires an active test run' using errcode='23514';
  end if;
  if new.document_id is not null and not exists(select 1 from public.documents
    where id=new.document_id and lead_id=v_case_id) then
    raise exception 'Corpus evidence document belongs to another case' using errcode='23514';
  end if;
  return new;
end $$;
create trigger ai_corpus_model_response_row_guard before insert on public.ai_corpus_model_responses
  for each row execute function public.guard_ai_corpus_model_response_row();

-- Atomic lookup-or-link. Existing same-hash links win even if two runners race.
create function public.link_ai_corpus_case(
  p_scenario_id text,p_fixture_version text,p_document_sha256 text,p_role text,
  p_case_id uuid,p_document_id uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_link public.ai_corpus_case_links%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(
    p_scenario_id||':'||p_fixture_version||':'||p_document_sha256||':'||p_role,1));
  if not exists(select 1 from public.leads where id=p_case_id and is_test=true
    and test_deletion_started_at is null for share) then
    raise exception 'Corpus case must be an active test lead' using errcode='23514';
  end if;
  insert into public.ai_corpus_case_links(
    scenario_id,fixture_version,document_sha256,role,case_id,document_id)
    values(p_scenario_id,p_fixture_version,p_document_sha256,p_role,p_case_id,p_document_id)
    on conflict (scenario_id,fixture_version,document_sha256,role) do nothing;
  select * into v_link from public.ai_corpus_case_links
    where scenario_id=p_scenario_id and fixture_version=p_fixture_version
      and document_sha256=p_document_sha256 and role=p_role;
  if not exists(select 1 from public.leads where id=v_link.case_id and is_test=true
    and test_deletion_started_at is null) then
    raise exception 'Corpus link target is deleting' using errcode='23514';
  end if;
  if v_link.case_id=p_case_id and v_link.document_id is null and p_document_id is not null then
    update public.ai_corpus_case_links set document_id=p_document_id where id=v_link.id
      returning * into v_link;
  end if;
  return jsonb_build_object('caseId',v_link.case_id,'documentId',v_link.document_id);
end $$;

create function public.save_ai_corpus_model_response(
  p_run_id uuid,p_document_id uuid,p_stage text,p_raw_response text
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
  insert into public.ai_corpus_model_responses(test_run_id,document_id,stage,raw_response)
    values(p_run_id,p_document_id,p_stage,p_raw_response) returning id into v_id;
  return v_id;
end $$;

alter table public.ai_corpus_case_links enable row level security;
alter table public.ai_corpus_reports enable row level security;
alter table public.ai_corpus_model_responses enable row level security;
revoke all on public.ai_corpus_case_links,public.ai_corpus_reports,
  public.ai_corpus_model_responses from public,anon,authenticated;
grant all on public.ai_corpus_case_links,public.ai_corpus_reports,
  public.ai_corpus_model_responses to service_role;
revoke all on function public.guard_ai_corpus_case_row() from public,anon,authenticated;
revoke all on function public.guard_ai_corpus_report_row() from public,anon,authenticated;
revoke all on function public.guard_ai_corpus_model_response_row() from public,anon,authenticated;
revoke all on function public.link_ai_corpus_case(text,text,text,text,uuid,uuid)
  from public,anon,authenticated;
revoke all on function public.save_ai_corpus_model_response(uuid,uuid,text,text)
  from public,anon,authenticated;
grant execute on function public.link_ai_corpus_case(text,text,text,text,uuid,uuid) to service_role;
grant execute on function public.save_ai_corpus_model_response(uuid,uuid,text,text) to service_role;
comment on column public.admin_audit_log.action is
  'Admin actions include ai_corpus_runner_action (scoped staging test-runner mutation), alongside existing admin action vocabulary.';
