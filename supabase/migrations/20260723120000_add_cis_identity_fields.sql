-- Capture the SA100 page TR 1 personal-details set alongside the existing UTR/NI on a
-- CIS document submission. These are RETURN-quality identity data, collected fresh in
-- cis_documents and kept independent of the marketing `leads` record (lead name/mobile
-- are marketing-quality, not return identity). Every new field is PII and follows the
-- exact utr_encrypted / ni_encrypted pattern: encrypted INSIDE Postgres by the
-- save_cis_documents_pii RPC via pgp_sym_encrypt(value, key). No plaintext identity
-- columns; the values never travel through supabase-js and are never logged.
--
-- Idempotent throughout (add column if not exists / create or replace / drop if exists),
-- so it re-applies cleanly when develop deploys even after being run on quibo-test.

-- pgcrypto (pgp_sym_encrypt/decrypt) — already present from the create migration; re-assert.
create extension if not exists pgcrypto;

-- New encrypted identity columns (bytea ciphertext, like utr_encrypted / ni_encrypted).
-- All nullable at the storage layer; requiredness is enforced by validateSubmission /
-- the RPC's encrypt calls. employer_ref is the only genuinely optional field.
alter table public.cis_documents add column if not exists full_name_encrypted     bytea;
alter table public.cis_documents add column if not exists date_of_birth_encrypted bytea;
alter table public.cis_documents add column if not exists address_encrypted       bytea;
alter table public.cis_documents add column if not exists postcode_encrypted      bytea;
alter table public.cis_documents add column if not exists phone_encrypted         bytea;
alter table public.cis_documents add column if not exists employer_ref_encrypted  bytea;

comment on column public.cis_documents.full_name_encrypted is 'Full legal name (SA100 box 2) encrypted with pgp_sym_encrypt(value, SUPABASE_PII_ENCRYPTION_KEY). Ciphertext only — never plaintext, never logged.';
comment on column public.cis_documents.date_of_birth_encrypted is 'Date of birth (SA100 box 1) encrypted with pgp_sym_encrypt(value, SUPABASE_PII_ENCRYPTION_KEY). Ciphertext only — never plaintext, never logged.';
comment on column public.cis_documents.address_encrypted is 'Address lines (SA100 box 2) encrypted with pgp_sym_encrypt(value, SUPABASE_PII_ENCRYPTION_KEY). Ciphertext only — never plaintext, never logged.';
comment on column public.cis_documents.postcode_encrypted is 'Postcode (SA100 box 2) encrypted with pgp_sym_encrypt(value, SUPABASE_PII_ENCRYPTION_KEY). Ciphertext only — never plaintext, never logged.';
comment on column public.cis_documents.phone_encrypted is 'Phone number (SA100 box 3) encrypted with pgp_sym_encrypt(value, SUPABASE_PII_ENCRYPTION_KEY). Ciphertext only — never plaintext, never logged.';
comment on column public.cis_documents.employer_ref_encrypted is 'Employer reference (SA100 front block, optional) encrypted with pgp_sym_encrypt(value, SUPABASE_PII_ENCRYPTION_KEY). Null when the subbie has none. Ciphertext only — never plaintext, never logged.';

-- save_cis_documents_pii gains the six identity params. The argument list changes, so
-- `create or replace` would add a SECOND overload rather than replacing — drop the old
-- 4-arg signature first (idempotent) so only the new 10-arg function remains.
drop function if exists public.save_cis_documents_pii(text, text, text, text);

create or replace function public.save_cis_documents_pii(
  p_token         text,
  p_utr           text,
  p_ni            text,
  p_full_name     text,
  p_date_of_birth text,
  p_address       text,
  p_postcode      text,
  p_phone         text,
  p_employer_ref  text,
  p_key           text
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
     set utr_encrypted           = pgp_sym_encrypt(p_utr, p_key),
         ni_encrypted            = pgp_sym_encrypt(p_ni,  p_key),
         full_name_encrypted     = pgp_sym_encrypt(p_full_name,     p_key),
         date_of_birth_encrypted = pgp_sym_encrypt(p_date_of_birth, p_key),
         address_encrypted       = pgp_sym_encrypt(p_address,       p_key),
         postcode_encrypted      = pgp_sym_encrypt(p_postcode,      p_key),
         phone_encrypted         = pgp_sym_encrypt(p_phone,         p_key),
         -- employer_ref is optional: store ciphertext only when a value was given.
         employer_ref_encrypted  = case
                                     when p_employer_ref is null or p_employer_ref = '' then null
                                     else pgp_sym_encrypt(p_employer_ref, p_key)
                                   end,
         consent_at    = now(),
         submitted_at  = now()
   where upload_token     = p_token
     and submitted_at    is null
     and token_expires_at > now()
  returning lead_id into v_lead_id;

  -- 0 rows updated => not found / already submitted / expired. Static message only —
  -- never interpolate p_key or any PII into the error (they would land in logs).
  if v_lead_id is null then
    raise exception 'cis_upload_invalid_token' using errcode = 'P0001';
  end if;

  return v_lead_id;
end;
$$;

-- Re-apply the authoritative grant state for the NEW signature (a changed signature is a
-- new function object, so grants must be repeated): service-role only, matching
-- 20260703080845_revoke_cis_pii_public_grants.sql.
revoke all on function public.save_cis_documents_pii(text, text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.save_cis_documents_pii(text, text, text, text, text, text, text, text, text, text) to service_role;

-- read_cis_documents_pii (ops-only) gains the new fields. Adding columns changes the
-- RETURN type, which `create or replace` cannot do — drop first (signature unchanged).
drop function if exists public.read_cis_documents_pii(text, text);

create or replace function public.read_cis_documents_pii(
  p_token text,
  p_key   text
) returns table (
  utr           text,
  ni            text,
  full_name     text,
  date_of_birth text,
  address       text,
  postcode      text,
  phone         text,
  employer_ref  text
)
language sql
security definer
-- pgcrypto (pgp_sym_decrypt) lives in the `extensions` schema on Supabase.
set search_path = public, extensions, pg_catalog
as $$
  -- pgp_sym_decrypt(null, key) returns null, so employer_ref decrypts safely when unset.
  select pgp_sym_decrypt(utr_encrypted,           p_key),
         pgp_sym_decrypt(ni_encrypted,            p_key),
         pgp_sym_decrypt(full_name_encrypted,     p_key),
         pgp_sym_decrypt(date_of_birth_encrypted, p_key),
         pgp_sym_decrypt(address_encrypted,       p_key),
         pgp_sym_decrypt(postcode_encrypted,      p_key),
         pgp_sym_decrypt(phone_encrypted,         p_key),
         pgp_sym_decrypt(employer_ref_encrypted,  p_key)
    from public.cis_documents
   where upload_token = p_token;
$$;

revoke all on function public.read_cis_documents_pii(text, text) from public, anon, authenticated;
grant execute on function public.read_cis_documents_pii(text, text) to service_role;
