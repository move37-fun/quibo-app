-- A customer may remove an uploaded statement before authorising a return.
-- Parsed rows and proposals are append-only evidence, so a bank/card batch is
-- superseded and its surviving files are copied into a new processing batch.
-- Customer-facing readers see only active batches; old analysis stays auditable.
alter table public.bank_statement_uploads
  add column superseded_at timestamptz;
create index bank_statement_uploads_active_lead_idx
  on public.bank_statement_uploads (lead_id, uploaded_at desc)
  where superseded_at is null;

-- An empty CIS manifest used to mean "look in the legacy storage folder".
-- After a customer removes the final file it must mean genuinely empty.
alter table public.cis_documents
  add column manifest_locked boolean not null default false,
  add column removal_version integer not null default 0;

create table public.customer_document_removals (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null,
  bucket text not null check (bucket in ('cis-statements', 'bank-statements')),
  target_id uuid not null,
  file_path text not null,
  replacement_batch_id uuid,
  removed_at timestamptz not null default now()
);
create index customer_document_removals_lead_idx
  on public.customer_document_removals (lead_id, removed_at desc);
alter table public.customer_document_removals enable row level security;
revoke all on public.customer_document_removals from public, anon, authenticated;
grant all on public.customer_document_removals to service_role;

-- The route resolves the token and opaque file reference before calling this.
-- Re-check lead, file membership and authorisation inside the same transaction.
-- The upload RPC uses advisory lock key 1 for fingerprints; sharing that lock
-- makes a concurrent re-upload unable to race the fingerprint deletion.
create function public.remove_customer_document(
  p_lead_id uuid, p_bucket text, p_target_id uuid, p_path text
) returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  bank_row public.bank_statement_uploads%rowtype;
  cis_row public.cis_documents%rowtype;
  remaining jsonb;
  replacement_id uuid;
  original_count integer;
begin
  if p_lead_id is null or p_target_id is null or nullif(p_path, '') is null
    or p_bucket not in ('cis-statements', 'bank-statements') then
    raise exception 'Invalid document removal';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_lead_id::text, 1));
  if exists (select 1 from public.return_authorizations where lead_id = p_lead_id) then
    raise exception 'Return already authorised';
  end if;

  if p_bucket = 'cis-statements' then
    select * into cis_row from public.cis_documents
      where id = p_target_id and lead_id = p_lead_id for update;
    if not found or jsonb_typeof(cis_row.files) <> 'array' then
      raise exception 'Document not found';
    end if;
    original_count := jsonb_array_length(cis_row.files);
    select coalesce(jsonb_agg(value order by ordinality), '[]'::jsonb)
      into remaining
      from jsonb_array_elements(cis_row.files) with ordinality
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
        card_account_id, period_start, period_end, files, file_count,
        consent, consent_at, uploaded_at
      ) values (
        bank_row.lead_id, bank_row.session_id, bank_row.account_label,
        bank_row.bank_account_id, bank_row.card_account_id,
        bank_row.period_start, bank_row.period_end, remaining,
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
