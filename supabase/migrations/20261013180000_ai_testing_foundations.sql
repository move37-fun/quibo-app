-- Admin-only test cases share the canonical case and document inventory.
-- The test flag is server-set and every live listing must filter it in SQL.
alter table public.leads add column is_test boolean not null default false;
alter table public.leads drop constraint leads_consent_method_check;
alter table public.leads add constraint leads_consent_method_check
  check (consent_method in ('web_form','meta_lead_form','admin_test'));
alter table public.leads add constraint leads_admin_test_consent_check
  check ((is_test and consent=false and consent_method='admin_test')
    or (not is_test and consent_method<>'admin_test'));
create index leads_customer_created_idx on public.leads(created_at desc,id) where is_test=false;
create index leads_test_created_idx on public.leads(created_at desc,id) where is_test=true;

create table public.ai_prompt_versions (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('bank_parse','card_parse','cis_parse','merchant_category')),
  version integer not null check (version>0),
  status text not null check (status in ('draft','published')),
  is_active boolean not null default false,
  prompt_text text not null check (length(btrim(prompt_text))>0),
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  change_note text,
  created_by text not null,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  publication_evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(publication_evidence)='array'),
  unique(kind,version),
  check (not is_active or status='published')
);
create unique index ai_prompt_versions_one_active_kind
  on public.ai_prompt_versions(kind) where is_active;

-- A used draft is revised by inserting another version. The prompt bytes and
-- authorship of every historical version remain immutable after insertion.
create function public.guard_ai_prompt_version() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.kind is distinct from old.kind or new.version is distinct from old.version
    or new.prompt_text is distinct from old.prompt_text
    or new.content_sha256 is distinct from old.content_sha256
    or new.change_note is distinct from old.change_note
    or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at then
    raise exception 'AI prompt version content is immutable' using errcode='23514';
  end if;
  return new;
end $$;
create trigger ai_prompt_version_guard before update on public.ai_prompt_versions
  for each row execute function public.guard_ai_prompt_version();
revoke all on function public.guard_ai_prompt_version() from public,anon,authenticated;

create table public.ai_test_runs (
  id uuid primary key default gen_random_uuid(),
  test_lead_id uuid not null references public.leads(id),
  status text not null check (status in ('queued','running','completed','failed','cancelled')),
  manifest jsonb not null check (jsonb_typeof(manifest)='array'),
  prompt_version_ids jsonb not null check (jsonb_typeof(prompt_version_ids)='object'),
  settings_snapshot jsonb not null check (jsonb_typeof(settings_snapshot)='object'),
  schema_hashes jsonb not null check (jsonb_typeof(schema_hashes)='object'),
  request_snapshots jsonb not null default '[]'::jsonb check (jsonb_typeof(request_snapshots)='array'),
  errors jsonb not null default '[]'::jsonb check (jsonb_typeof(errors)='array'),
  note text,
  created_by text not null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create unique index ai_test_runs_one_active_per_case
  on public.ai_test_runs(test_lead_id) where status in ('queued','running');
create index ai_test_runs_case_created_idx on public.ai_test_runs(test_lead_id,created_at desc,id);

create function public.guard_ai_test_run_lead() returns trigger
language plpgsql set search_path='' as $$
begin
  if not exists(select 1 from public.leads where id=new.test_lead_id and is_test=true) then
    raise exception 'AI test run requires a test lead' using errcode='23514';
  end if;
  return new;
end $$;
create trigger ai_test_run_lead_guard before insert or update of test_lead_id on public.ai_test_runs
  for each row execute function public.guard_ai_test_run_lead();
revoke all on function public.guard_ai_test_run_lead() from public,anon,authenticated;

alter table public.document_parse_attempts
  add column test_run_id uuid references public.ai_test_runs(id);
create index document_parse_attempts_test_run_idx
  on public.document_parse_attempts(test_run_id,document_id,parsed_at,id) where test_run_id is not null;
alter table public.categorize_proposals
  add column test_run_id uuid references public.ai_test_runs(id);
create index categorize_proposals_test_run_idx
  on public.categorize_proposals(test_run_id,batch_id,proposed_at,id) where test_run_id is not null;

alter table public.ai_prompt_versions enable row level security;
alter table public.ai_test_runs enable row level security;
revoke all on public.ai_prompt_versions,public.ai_test_runs from public,anon,authenticated;
grant all on public.ai_prompt_versions,public.ai_test_runs to service_role;
