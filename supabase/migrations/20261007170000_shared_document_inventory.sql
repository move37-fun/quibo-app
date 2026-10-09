-- Expand first. Existing writers remain valid until the separately verified cutover.
-- Tokens are credentials, not documents. Empty links never create inventory rows.
create table public.upload_links (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid references public.leads(id),
  upload_token text not null unique,
  token_expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  identity_claimed boolean not null default false,
  consent_at timestamptz,
  statements_received_at timestamptz,
  cis_skipped_at timestamptz,
  full_name_encrypted bytea,
  date_of_birth_encrypted bytea,
  address_encrypted bytea,
  postcode_encrypted bytea,
  phone_encrypted bytea,
  employer_ref_encrypted bytea
);
create index upload_links_lead_id_idx on public.upload_links(lead_id, created_at desc);

-- Batch boundaries preserve processing order, account identity and receipt consent.
-- Type belongs to each file: one statement batch can contain both bank and card files.
create table public.document_batches (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid references public.leads(id),
  upload_link_id uuid references public.upload_links(id),
  intake_kind text not null check(intake_kind in ('cis','statement')),
  session_id text,
  account_label text,
  bank_account_id uuid references public.statement_accounts(id),
  card_account_id uuid references public.statement_accounts(id),
  consent boolean,
  consent_at timestamptz,
  uploaded_at timestamptz not null default now(),
  superseded_at timestamptz,
  manifest_locked boolean not null default false,
  removal_version integer not null default 0 check(removal_version >= 0)
);
create index document_batches_lead_id_idx on public.document_batches(lead_id, uploaded_at desc);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid references public.leads(id),
  batch_id uuid not null references public.document_batches(id),
  document_type text not null check(document_type in ('cis','bank','credit_card')),
  file_index integer not null check(file_index >= 0),
  storage_bucket text not null check(storage_bucket in ('cis-statements','bank-statements')),
  storage_path text not null check(length(storage_path) > 0),
  name text not null check(length(name) > 0),
  mime_type text,
  size_bytes bigint check(size_bytes >= 0),
  sha256 text check(sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_at timestamptz not null default now(),
  removed_at timestamptz,
  unique(storage_bucket, storage_path)
);
-- Removal compacts the live processing manifest. Tombstones retain historical
-- indices without reserving a slot in that current manifest.
create unique index documents_active_batch_index on public.documents(batch_id,file_index) where removed_at is null;
create index documents_lead_type_uploaded_idx on public.documents(lead_id,document_type,uploaded_at desc,id);
create index documents_batch_id_idx on public.documents(batch_id);

-- All historical attempts survive. The document discriminator determines which
-- existing validated payload/reconciliation vocabulary its adapters may read.
create table public.document_parse_attempts (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id),
  document_type text not null check(document_type in ('cis','bank','credit_card')),
  lead_id uuid,
  outcome text not null check(outcome in ('reconciled','failed')),
  recon_code text,
  detail text,
  parsed jsonb,
  model text not null,
  usage jsonb,
  parsed_at timestamptz not null default now(),
  prompt_sha256 text,
  schema_sha256 text,
  rule_version text
);
create index document_parse_attempts_document_time_idx on public.document_parse_attempts(document_id,parsed_at,id);
create index document_parse_attempts_lead_idx on public.document_parse_attempts(lead_id);

create function public.guard_document_parse_attempt() returns trigger
language plpgsql set search_path = '' as $$
begin
  if TG_OP <> 'INSERT' then
    raise exception 'document_parse_attempts is append-only';
  end if;
  if not exists(select 1 from public.documents d where d.id = NEW.document_id and d.document_type = NEW.document_type) then
    raise exception 'document parse type mismatch';
  end if;
  return NEW;
end $$;
create trigger document_parse_attempt_guard before insert or update or delete
  on public.document_parse_attempts for each row execute function public.guard_document_parse_attempt();
revoke all on function public.guard_document_parse_attempt() from public, anon, authenticated;
grant execute on function public.guard_document_parse_attempt() to service_role;

alter table public.upload_links enable row level security;
alter table public.document_batches enable row level security;
alter table public.documents enable row level security;
alter table public.document_parse_attempts enable row level security;
revoke all on public.upload_links, public.document_batches, public.documents, public.document_parse_attempts
  from public, anon, authenticated;
grant all on public.upload_links, public.document_batches, public.documents, public.document_parse_attempts to service_role;
comment on table public.documents is 'Canonical private file inventory. A token without files is an upload link, never a document.';
