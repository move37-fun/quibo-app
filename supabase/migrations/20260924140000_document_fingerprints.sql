-- Exact-file deduplication is claim-scoped, never a cross-customer lookup.
create table public.document_fingerprints (
  lead_id uuid not null references public.leads(id) on delete cascade,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  bucket text not null check (bucket in ('bank-statements', 'cis-statements')),
  path text not null,
  name text not null,
  account_label text,
  received_at timestamptz not null,
  primary key (lead_id, sha256)
);
alter table public.document_fingerprints enable row level security;
revoke all on public.document_fingerprints from public, anon, authenticated;
grant all on public.document_fingerprints to service_role;

-- Fingerprints and file metadata commit together. A concurrent uploader either
-- wins the unique fingerprint or receives a duplicate receipt; it cannot create
-- a second batch for the same bytes. CIS appends also hold a row lock so parallel
-- uploads of different files cannot overwrite each other's metadata.
create function public.commit_document_upload(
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
        period_start, period_end, files, file_count, consent, consent_at, uploaded_at
      ) values (
        p_target_id, p_lead_id, p_metadata->>'session_id', p_metadata->>'account_label',
        (p_metadata->>'bank_account_id')::uuid, (p_metadata->>'card_account_id')::uuid,
        (p_metadata->>'period_start')::date, (p_metadata->>'period_end')::date,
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
