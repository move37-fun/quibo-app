-- Tokenised sensitive-document upload for CIS subbies (the "first 20" manual flow).
-- Ops mints a single-use, expiring link (app/api/cis-documents/link) and sends ONLY
-- that link over WhatsApp; the subbie submits their UTR, NI number, and CIS statement
-- files through app/upload/[token]. Writes happen server-side via the Supabase
-- service-role key (see lib/cis-documents/store.ts + app/api/cis-documents/*), which
-- bypasses RLS. RLS is enabled with NO policies so anon/authenticated clients cannot
-- read or write — the table is server-only by design, exactly like public.leads and
-- public.contact_enquiries.
--
-- This table holds tax-identity PII. UTR and NI are NEVER stored in plaintext: they
-- are encrypted with pgcrypto's pgp_sym_encrypt() into bytea columns, using a symmetric
-- key held server-side in the SUPABASE_PII_ENCRYPTION_KEY env var. The key, the
-- plaintext values, and uploaded file contents must NEVER be logged. Decryption only
-- ever happens server-side with the service role (read_cis_documents_pii, ops-only).

-- Idempotent and harmless — pgcrypto is already enabled (v1.3) on both projects. Kept
-- so this migration is self-contained (pgp_sym_encrypt / pgp_sym_decrypt live here).
create extension if not exists pgcrypto;

create table if not exists public.cis_documents (
  id               uuid primary key default gen_random_uuid(),
  -- Ties the document set to a captured lead; cascade so deleting a lead clears its docs.
  lead_id          uuid references public.leads(id) on delete cascade,
  -- The tokenised link identifier (the only thing that travels over WhatsApp). Unique
  -- so the index also serves the per-token lookup. Cryptographically random (CSRNG).
  upload_token     text not null unique,
  -- Link validity window — see UPLOAD_TOKEN_TTL_HOURS in config/uploads.ts.
  token_expires_at timestamptz not null,
  -- UTR / NI, pgcrypto ciphertext (pgp_sym_encrypt). NEVER plaintext, NEVER logged.
  utr_encrypted    bytea,
  ni_encrypted     bytea,
  -- Server-stamped on submit (never client-supplied); null until the form completes.
  consent_at       timestamptz,
  submitted_at     timestamptz,
  created_at       timestamptz not null default now()
);

alter table public.cis_documents enable row level security;

-- Reporting is by recency; the token lookup is already covered by the unique constraint.
create index if not exists cis_documents_created_at_idx on public.cis_documents (created_at desc);

comment on table public.cis_documents is 'Tokenised CIS document uploads (UTR/NI + statement files). Server-only: written via the service role; RLS on with no policies blocks client access. UTR/NI stored pgcrypto-encrypted (bytea); never log the key, plaintext PII, or file contents.';
comment on column public.cis_documents.lead_id is 'Captured lead this document set belongs to (public.leads); cascade-deleted with the lead.';
comment on column public.cis_documents.upload_token is 'Cryptographically random single-use link identifier. The only value sent over WhatsApp; never holds PII.';
comment on column public.cis_documents.token_expires_at is 'Link expiry (now + UPLOAD_TOKEN_TTL_HOURS at mint time). Past this, the link is rejected.';
comment on column public.cis_documents.utr_encrypted is 'UTR encrypted with pgp_sym_encrypt(value, SUPABASE_PII_ENCRYPTION_KEY). Ciphertext only — never plaintext, never logged.';
comment on column public.cis_documents.ni_encrypted is 'NI number encrypted with pgp_sym_encrypt(value, SUPABASE_PII_ENCRYPTION_KEY). Ciphertext only — never plaintext, never logged.';
comment on column public.cis_documents.consent_at is 'Moment the subbie consented to Quibo storing the documents (UK GDPR), server-stamped on submit. Never client-supplied.';
comment on column public.cis_documents.submitted_at is 'Set when the form is completed (server-stamped). Null = not yet submitted; non-null = single-use link already spent.';

-- ── Encrypt + atomically claim the token ──────────────────────────────────────
-- pgp_sym_encrypt is a Postgres function, so encryption must run inside the database
-- (supabase-js cannot wrap a column in a function call in a normal insert/update).
-- The single-WHERE update is the AUTHORITATIVE single-use + expiry guard: two
-- concurrent submits of the same link race on `submitted_at is null`, and only one
-- wins (the other updates 0 rows and gets the static error below). pgp_sym_encrypt
-- randomises the session key/IV per call, so the same UTR yields different ciphertext
-- each time — the bytea columns are opaque PGP ciphertext, never readable text.
create or replace function public.save_cis_documents_pii(
  p_token text,
  p_utr   text,
  p_ni    text,
  p_key   text
) returns uuid
language plpgsql
security definer
-- pgcrypto (pgp_sym_encrypt) lives in the `extensions` schema on Supabase, so it must
-- be on the pinned search_path or the call fails to resolve.
set search_path = public, extensions, pg_catalog
as $$
declare
  v_lead_id uuid;
begin
  update public.cis_documents
     set utr_encrypted = pgp_sym_encrypt(p_utr, p_key),
         ni_encrypted  = pgp_sym_encrypt(p_ni,  p_key),
         consent_at    = now(),
         submitted_at  = now()
   where upload_token     = p_token
     and submitted_at    is null
     and token_expires_at > now()
  returning lead_id into v_lead_id;

  -- 0 rows updated => not found / already submitted / expired. Static message only —
  -- never interpolate p_key / p_utr / p_ni into the error (they would land in logs).
  if v_lead_id is null then
    raise exception 'cis_upload_invalid_token' using errcode = 'P0001';
  end if;

  return v_lead_id;
end;
$$;

-- Server-role only: strip the default PUBLIC execute grant (which would otherwise let
-- anon/authenticated call it), then grant execute back to the service role explicitly so
-- the server-side RPC keeps working. Revoking from PUBLIC alone can also drop the service
-- role's implicit grant, so the explicit grant is required, not redundant.
revoke all on function public.save_cis_documents_pii(text, text, text, text) from public;
grant execute on function public.save_cis_documents_pii(text, text, text, text) to service_role;

-- ── Ops-only decryption ───────────────────────────────────────────────────────
-- Created but NOT imported into any route — for manual server-side ops reads later
-- (service role + the env key only). Kept here so the encrypt/decrypt pair is
-- reviewable in one place. Decryption never happens client-side.
create or replace function public.read_cis_documents_pii(
  p_token text,
  p_key   text
) returns table (utr text, ni text)
language sql
security definer
-- pgcrypto (pgp_sym_decrypt) lives in the `extensions` schema on Supabase.
set search_path = public, extensions, pg_catalog
as $$
  select pgp_sym_decrypt(utr_encrypted, p_key),
         pgp_sym_decrypt(ni_encrypted,  p_key)
    from public.cis_documents
   where upload_token = p_token;
$$;

revoke all on function public.read_cis_documents_pii(text, text) from public;
grant execute on function public.read_cis_documents_pii(text, text) to service_role;

-- ── Private storage bucket for CIS statement files ────────────────────────────
-- Created from the migration so it is reproducible across the test and live projects
-- (migrations are the source of truth). Private: files are reached ONLY via short-lived
-- signed URLs generated server-side with the service role. Path convention:
--   cis-statements/{lead_id}/{upload_token}/{original_filename}
insert into storage.buckets (id, name, public)
values ('cis-statements', 'cis-statements', false)
on conflict (id) do nothing;

-- storage.objects already has RLS enabled by the Supabase platform default. We add NO
-- policies on purpose — that leaves the bucket reachable only by the service role and
-- short-lived signed URLs, mirroring the "RLS on, no policies" table posture above.
-- (anon / authenticated roles get nothing.)
