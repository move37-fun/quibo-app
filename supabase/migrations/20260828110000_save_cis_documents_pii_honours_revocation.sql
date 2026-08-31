-- Make revocation actually revoke the door that matters: the tax-identity write.
--
-- 20260828100000 added cis_documents.revoked_at and wired resolveToken /
-- findLeadForUnexpiredToken to honour it, but save_cis_documents_pii -- the RPC that
-- actually accepts UTR, NI, date of birth, address, phone and claims the token -- never
-- checked it. POST /api/cis-documents/submit calls submitCisDocuments directly with no
-- resolveToken pre-check, so a REVOKED link still accepted a full tax-identity
-- submission: exactly the forwarded-link scenario revocation exists to close. This adds
-- `revoked_at is null` to the same WHERE clause that already guards single-use and
-- expiry, so the three checks stay atomic together.
--
-- Signature is UNCHANGED (still the 10-arg form from 20260723120000), so
-- `create or replace` replaces the existing function object in place -- no drop, and no
-- re-grant is needed: grants attach to the function OID, which `create or replace`
-- preserves when the signature matches. Contrast this with 20260723120000 itself, which
-- DID drop first because it was changing the argument list.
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
     and revoked_at      is null
  returning lead_id into v_lead_id;

  -- 0 rows updated => not found / already submitted / expired / revoked. Static message
  -- only -- never interpolate p_key or any PII into the error (they would land in logs),
  -- and never distinguish revoked from the other three: the caller must not be able to
  -- tell a withdrawn link apart from a lapsed or already-used one.
  if v_lead_id is null then
    raise exception 'cis_upload_invalid_token' using errcode = 'P0001';
  end if;

  return v_lead_id;
end;
$$;

-- Re-assert the service-role-only grant state. `create or replace` with an unchanged
-- signature preserves the existing grants at the database level, but every migration in
-- this repo that (re)declares a SECURITY DEFINER function repeats its own revoke/grant
-- pair rather than relying on an earlier migration's -- test/migrations.test.ts enforces
-- this repo-wide (the newest api-role revoke must not predate the newest `create`).
revoke all on function public.save_cis_documents_pii(text, text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.save_cis_documents_pii(text, text, text, text, text, text, text, text, text, text) to service_role;
