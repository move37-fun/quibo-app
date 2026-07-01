-- Concierge bank-statement uploads (the "first way to get real transaction data in").
-- After the calculator → lead-capture step, a subbie uploads their bank statements
-- (images / PDFs), one account/batch at a time. Each submission is ONE batch (one
-- account + period) and becomes its own row — repeatable, many rows per lead (a subbie
-- may bank with more than one institution). Writes happen server-side via the Supabase
-- service-role key (see lib/bank-statements/store.ts + app/api/bank-statements/submit),
-- which bypasses RLS. RLS is enabled with NO policies so anon/authenticated clients
-- cannot read or write — the table is server-only by design, exactly like public.leads,
-- public.contact_enquiries and public.cis_documents.
--
-- This is purely "get the file in and stored correctly" — there is NO parsing /
-- categorisation / reconciliation here (that is a separate, already-tracked task).
--
-- The statement FILES live in the private `bank-statements` storage bucket (created
-- below), reachable only via short-lived signed URLs generated server-side with the
-- service role. This row records only NON-sensitive metadata (account label, period,
-- filenames/paths). There is deliberately NO pgcrypto column encryption here: unlike the
-- CIS flow's UTR/NI (discrete identifiers), the sensitive data is the statement files
-- themselves, which are protected by the private bucket (encrypted at rest, signed-URL-
-- only access) — mirroring how cis_documents stores its statement files. File contents,
-- and the paths to them, must never be logged.

create table if not exists public.bank_statement_uploads (
  id            uuid primary key default gen_random_uuid(),
  -- The lead this batch belongs to; cascade so deleting a lead clears its uploads.
  lead_id       uuid references public.leads(id) on delete cascade,
  -- Anonymous browser session id (qb_sid) at upload time. The store requires this to
  -- match the session_id stamped on the lead at capture — defence-in-depth binding on
  -- top of the unguessable lead_id. Also useful for audit.
  session_id    text,
  -- Free-text account label, e.g. "Barclays current account". Optional (nullable).
  account_label text,
  -- Statement period the batch covers. Optional; a subbie may not know exact dates.
  period_start  date,
  period_end    date,
  -- Per-file metadata for this batch: [{ name, type, size, path }]. NEVER file contents.
  files         jsonb not null default '[]'::jsonb,
  -- Denormalised count of files in the batch, for quick reporting.
  file_count    integer not null default 0,
  -- Explicit consent to store the statements; required true before a row is written.
  consent       boolean not null default false,
  -- Server-stamped on submit (never client-supplied); the moment consent was given.
  consent_at    timestamptz,
  -- Server-stamped batch timestamp (DB default). NEVER client-supplied.
  uploaded_at   timestamptz not null default now()
);

alter table public.bank_statement_uploads enable row level security;

-- List a lead's batches, and report by recency.
create index if not exists bank_statement_uploads_lead_id_idx
  on public.bank_statement_uploads (lead_id);
create index if not exists bank_statement_uploads_uploaded_at_idx
  on public.bank_statement_uploads (uploaded_at desc);

comment on table public.bank_statement_uploads is 'Concierge bank-statement uploads (account/period metadata + statement files). Server-only: written via the service role; RLS on with no policies blocks client access. Files live in the private bank-statements bucket, reached only via signed URLs; never log file contents or paths.';
comment on column public.bank_statement_uploads.lead_id is 'Captured lead this batch belongs to (public.leads); cascade-deleted with the lead.';
comment on column public.bank_statement_uploads.session_id is 'qb_sid session id at upload time; must match the lead''s session_id (binding + audit).';
comment on column public.bank_statement_uploads.account_label is 'Free-text account label, e.g. "Barclays current account". Optional.';
comment on column public.bank_statement_uploads.period_start is 'Statement period start. Optional.';
comment on column public.bank_statement_uploads.period_end is 'Statement period end. Optional.';
comment on column public.bank_statement_uploads.files is 'Per-file metadata [{name,type,size,path}] in the private bucket. Never file contents.';
comment on column public.bank_statement_uploads.file_count is 'Number of files in the batch (denormalised).';
comment on column public.bank_statement_uploads.consent_at is 'Moment the subbie consented to Quibo storing the statements (UK GDPR), server-stamped on submit. Never client-supplied.';
comment on column public.bank_statement_uploads.uploaded_at is 'Server-stamped batch time (DB default now()). Never client-supplied.';

-- ── Private storage bucket for bank-statement files ───────────────────────────
-- Created from the migration so it is reproducible across the test and live projects
-- (migrations are the source of truth). Private: files are reached ONLY via short-lived
-- signed URLs generated server-side with the service role. Path convention:
--   bank-statements/{lead_id}/{upload_id}/{original_filename}
insert into storage.buckets (id, name, public)
values ('bank-statements', 'bank-statements', false)
on conflict (id) do nothing;

-- storage.objects already has RLS enabled by the Supabase platform default. We add NO
-- policies on purpose — that leaves the bucket reachable only by the service role and
-- short-lived signed URLs, mirroring the "RLS on, no policies" posture above and the
-- cis-statements bucket. (anon / authenticated roles get nothing.)
