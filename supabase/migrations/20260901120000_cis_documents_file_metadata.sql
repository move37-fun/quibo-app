-- Per-file metadata for CIS uploads, so the CIS side stops being the only upload
-- path with no record of what was actually sent.
--
-- bank_statement_uploads has carried `files` jsonb ({name,type,size,path}) since
-- 20260701130000, and the parse route depends on it: it range-checks an index and
-- reads `files[i].path` without touching storage. cis_documents has held NOTHING
-- about its files, so lib/admin/files.ts enumerates them by LISTING the bucket --
-- "the cis_documents table has no file list". That works for a download link and
-- fails for everything else: no size, no MIME, no stable ordering, and no record
-- at all once an object is removed.
--
-- Requested as file size specifically (Gabriel, 1 Sep 2026: "We don't need to
-- display it yet, but it's good file metadata to have available for later"), but
-- stored as the same {name,type,size,path} shape the bank side already uses. A
-- second, narrower shape here would mean two things to learn and two things to
-- join, for one extra field.
--
-- NOT NULL with a '[]' default rather than nullable. There is no three-state
-- question here -- unlike leads.whatsapp_opt_in or leads.tax_year_source, "we did
-- not record it" and "there were no files" do not need to stay distinguishable:
-- a submitted CIS document always had at least one file, and the rows predating
-- this column are identifiable by the empty array plus their submitted_at. An
-- empty array on an old row therefore reads as "written before this column
-- existed", and the bucket listing remains the source of truth for those.
--
-- NO BACKFILL, and it cannot be done from the database alone: sizes live only on
-- the storage objects. lib/admin/files.ts already receives Supabase Storage
-- FileObject entries carrying `metadata.size`, so a historical size is readable
-- there if one is ever needed -- deliberately not duplicated into this column,
-- because a backfill of derived data that then drifts is worse than a lookup.
--
-- Idempotent (`if not exists`) like the rest of the schema: this may meet a
-- database where a prior run already added the column, and `db push` must succeed
-- either way.
alter table public.cis_documents
  add column if not exists files jsonb not null default '[]'::jsonb;

comment on column public.cis_documents.files is
  'Per-file metadata for this submission: [{name, type, size, path}], mirroring '
  'bank_statement_uploads.files. Never the bytes. An empty array means the row '
  'predates this column (1 Sep 2026) -- list the cis-statements bucket at prefix '
  'lead_id/upload_token for those. Written after the files land in storage and '
  'BEFORE the token is claimed, so it is present even if save_cis_documents_pii '
  'then fails.';

-- No index. Nothing queries INTO this column: every read is "give me the row for
-- this upload_token" (already served by that column's unique index) or "for this
-- lead_id" (served by its own index), and the jsonb is then read whole. A GIN
-- index here would serve no query this codebase issues, and would cost a write on
-- every submission to do it.
