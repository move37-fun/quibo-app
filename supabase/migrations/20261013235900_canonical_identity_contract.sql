-- Add the reduced identity contract before its Worker caller ships. The old
-- overload remains for the deployed Worker until separately verified contraction.
create function public.claim_canonical_upload_identity(
  p_token text, p_full_name text, p_date_of_birth text, p_address text,
  p_postcode text, p_phone text, p_key text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_lead_id uuid;
begin
  if nullif(btrim(p_full_name),'') is null or nullif(p_key,'') is null then
    raise exception 'cis_upload_invalid_token' using errcode='P0001';
  end if;
  update public.upload_links set
    full_name_encrypted=extensions.pgp_sym_encrypt(p_full_name,p_key),
    date_of_birth_encrypted=extensions.pgp_sym_encrypt(p_date_of_birth,p_key),
    address_encrypted=extensions.pgp_sym_encrypt(p_address,p_key),
    postcode_encrypted=extensions.pgp_sym_encrypt(p_postcode,p_key),
    phone_encrypted=extensions.pgp_sym_encrypt(p_phone,p_key),
    consent_at=coalesce(consent_at,now()),
    identity_claimed=true,
    statements_received_at=coalesce(statements_received_at,now())
  where upload_token=p_token and identity_claimed=false
    and token_expires_at>now() and revoked_at is null
  returning lead_id into v_lead_id;
  if v_lead_id is null then
    raise exception 'cis_upload_invalid_token' using errcode='P0001';
  end if;
  return v_lead_id;
end $$;
revoke all on function public.claim_canonical_upload_identity(text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.claim_canonical_upload_identity(text,text,text,text,text,text,text) to service_role;
