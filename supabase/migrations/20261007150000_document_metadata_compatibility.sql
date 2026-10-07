-- Compatibility phase: deploy identifier-free readers/writers before dropping columns.
-- Token consumption is operational state, independent of a document receipt date.
alter table public.cis_documents add column identity_claimed boolean not null default false;
update public.cis_documents set
  identity_claimed = submitted_at is not null,
  statements_received_at = coalesce(statements_received_at, submitted_at);
comment on column public.cis_documents.identity_claimed is 'Internal single-use guard for identity uploads. Files-only uploads do not claim a link.';

-- The new RPC has no tax identifier arguments.
create or replace function public.save_cis_document_identity(
  p_token         text,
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
  if nullif(btrim(p_full_name), '') is null or nullif(p_key, '') is null then
    raise exception 'cis_upload_invalid_token' using errcode = 'P0001';
  end if;
  update public.cis_documents
     set full_name_encrypted     = pgp_sym_encrypt(p_full_name,     p_key),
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
         identity_claimed = true,
         statements_received_at = coalesce(statements_received_at, now())
   where upload_token     = p_token
     and identity_claimed = false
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
revoke all on function public.save_cis_document_identity(text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.save_cis_document_identity(text, text, text, text, text, text, text, text) to service_role;

-- Keep the previous worker usable during rollout, without storing its identifiers.
create or replace function public.save_cis_documents_pii(
  p_token text, p_utr text, p_ni text, p_full_name text, p_date_of_birth text,
  p_address text, p_postcode text, p_phone text, p_employer_ref text, p_key text
) returns uuid language sql security definer set search_path = public
as $$
  select public.save_cis_document_identity(p_token, p_full_name, p_date_of_birth,
    p_address, p_postcode, p_phone, p_employer_ref, p_key);
$$;
revoke all on function public.save_cis_documents_pii(text, text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.save_cis_documents_pii(text, text, text, text, text, text, text, text, text, text) to service_role;

create or replace function public.commit_document_upload(
  p_lead_id uuid, p_bucket text, p_target_id uuid, p_files jsonb, p_metadata jsonb
) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  file jsonb;
  accepted jsonb := '[]'::jsonb;
  duplicates jsonb := '[]'::jsonb;
  previous public.document_fingerprints%rowtype;
  existing_files jsonb;
  received timestamptz := now();
  inserted_count integer;
begin
  if p_bucket not in ('bank-statements', 'cis-statements') or jsonb_typeof(p_files) <> 'array' then
    raise exception 'Invalid upload';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_lead_id::text, 1));
  if p_bucket = 'cis-statements' then
    select files into existing_files from public.cis_documents
      where id = p_target_id and lead_id = p_lead_id and revoked_at is null
      and token_expires_at > now() for update;
    if not found then raise exception 'Invalid upload'; end if;
  end if;
  for file in select value from jsonb_array_elements(p_files) loop
    insert into public.document_fingerprints(lead_id, sha256, bucket, path, name, account_label, received_at)
      values(p_lead_id, file->>'sha256', p_bucket, file->>'path', file->>'name', p_metadata->>'account_label', received)
      on conflict (lead_id, sha256) do nothing;
    get diagnostics inserted_count = row_count;
    if inserted_count = 0 then
      select * into previous from public.document_fingerprints
        where lead_id = p_lead_id and sha256 = file->>'sha256';
      duplicates := duplicates || jsonb_build_array(jsonb_build_object(
        'name', file->>'name', 'originalName', previous.name,
        'accountLabel', previous.account_label, 'receivedAt', previous.received_at));
    else
      accepted := accepted || jsonb_build_array(file);
    end if;
  end loop;
  if jsonb_array_length(accepted) > 0 then
    if p_bucket = 'bank-statements' then
      insert into public.bank_statement_uploads(
        id, lead_id, session_id, account_label, bank_account_id, card_account_id,
        files, file_count, consent, consent_at, uploaded_at
      ) values (
        p_target_id, p_lead_id, p_metadata->>'session_id', p_metadata->>'account_label',
        (p_metadata->>'bank_account_id')::uuid, (p_metadata->>'card_account_id')::uuid,
        accepted, jsonb_array_length(accepted), true, (p_metadata->>'consent_at')::timestamptz, received
      );
    else
      update public.cis_documents set
        files = coalesce(existing_files, '[]'::jsonb) || accepted,
        statements_received_at = coalesce(statements_received_at, received),
        consent_at = coalesce(consent_at, (p_metadata->>'consent_at')::timestamptz)
        where id = p_target_id and lead_id = p_lead_id;
    end if;
  end if;
  return jsonb_build_object('id', p_target_id, 'acceptedCount', jsonb_array_length(accepted),
    'acceptedPaths', (select coalesce(jsonb_agg(value->>'path'), '[]'::jsonb) from jsonb_array_elements(accepted)),
    'duplicates', duplicates);
end $$;
revoke all on function public.commit_document_upload(uuid, text, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.commit_document_upload(uuid, text, uuid, jsonb, jsonb) to service_role;

create or replace function public.remove_customer_document(
  p_lead_id uuid, p_bucket text, p_target_id uuid, p_path text
) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  bank_row public.bank_statement_uploads%rowtype;
  cis_row public.cis_documents%rowtype;
  active_files jsonb;
  remaining jsonb;
  replacement_id uuid;
  original_count integer;
  legacy_prefix text;
begin
  if p_lead_id is null or p_target_id is null or nullif(p_path, '') is null
    or p_bucket not in ('cis-statements', 'bank-statements') then
    raise exception 'Invalid document removal';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_lead_id::text, 1));
  perform pg_advisory_xact_lock(hashtextextended(p_lead_id::text, 9172026));
  if exists (select 1 from public.return_authorizations where lead_id = p_lead_id) then
    raise exception 'Return already authorised';
  end if;

  if p_bucket = 'cis-statements' then
    select * into cis_row from public.cis_documents
      where id = p_target_id and lead_id = p_lead_id for update;
    if not found or jsonb_typeof(cis_row.files) <> 'array' then
      raise exception 'Document not found';
    end if;
    active_files := cis_row.files;
    if jsonb_array_length(active_files) = 0 and not cis_row.manifest_locked then
      legacy_prefix := p_lead_id::text || '/' || cis_row.upload_token || '/';
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'name', regexp_replace(stored_object.name, '^.*/', ''),
          'path', stored_object.name
        ) order by stored_object.name
      ), '[]'::jsonb) into active_files
      from storage.objects as stored_object
      where stored_object.bucket_id = 'cis-statements'
        and stored_object.name like legacy_prefix || '%'
        and stored_object.name not like legacy_prefix || '%/%';
    end if;
    original_count := jsonb_array_length(active_files);
    select coalesce(jsonb_agg(value order by ordinality), '[]'::jsonb)
      into remaining
      from jsonb_array_elements(active_files) with ordinality
      where value->>'path' is distinct from p_path;
    if original_count - jsonb_array_length(remaining) <> 1 then
      raise exception 'Document not found';
    end if;
    update public.cis_documents set files = remaining,
      manifest_locked = true, removal_version = removal_version + 1
      where id = p_target_id;
  else
    select * into bank_row from public.bank_statement_uploads
      where id = p_target_id and lead_id = p_lead_id
      and superseded_at is null for update;
    if not found then raise exception 'Document not found'; end if;
    original_count := jsonb_array_length(bank_row.files);
    select coalesce(jsonb_agg(value order by ordinality), '[]'::jsonb)
      into remaining
      from jsonb_array_elements(bank_row.files) with ordinality
      where value->>'path' is distinct from p_path;
    if original_count - jsonb_array_length(remaining) <> 1 then
      raise exception 'Document not found';
    end if;
    update public.bank_statement_uploads set superseded_at = now()
      where id = p_target_id;
    if jsonb_array_length(remaining) > 0 then
      insert into public.bank_statement_uploads (
        lead_id, session_id, account_label, bank_account_id,
        card_account_id, files, file_count,
        consent, consent_at, uploaded_at
      ) values (
        bank_row.lead_id, bank_row.session_id, bank_row.account_label,
        bank_row.bank_account_id, bank_row.card_account_id,
        remaining,
        jsonb_array_length(remaining), bank_row.consent,
        bank_row.consent_at, now()
      ) returning id into replacement_id;
    end if;
  end if;

  delete from public.document_fingerprints
    where lead_id = p_lead_id and bucket = p_bucket and path = p_path;
  insert into public.customer_document_removals (
    lead_id, bucket, target_id, file_path, replacement_batch_id
  ) values (p_lead_id, p_bucket, p_target_id, p_path, replacement_id);
  return jsonb_build_object('replacementBatchId', replacement_id);
end $$;
revoke all on function public.remove_customer_document(uuid, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.remove_customer_document(uuid, text, uuid, text)
  to service_role;
