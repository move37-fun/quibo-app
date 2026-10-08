-- Removing a statement changes the active manifest, not the remaining bytes.
-- Copy validated readings atomically with that manifest so no runner can see a
-- fresh batch and unnecessarily transmit unchanged statements again.
alter table public.parsed_statements
  add column reused_from_statement_id uuid references public.parsed_statements(id);
alter table public.categorize_proposals
  add column reused_from_proposal_id uuid references public.categorize_proposals(id);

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

      -- Reuse the latest attempt AND latest actual transcription per path.
      -- A later transport failure must not erase a previously usable reading.
      -- Preserve
      -- the original protocol evidence and timestamp; this is no new AI call.
      insert into public.parsed_statements (
        batch_id, lead_id, file_path, outcome, recon_code, source_type, detail,
        parsed, model, usage, parsed_at, prompt_sha256, schema_sha256, rule_version,
        reused_from_statement_id
      )
      select replacement_id, reading.lead_id, reading.file_path, reading.outcome,
        reading.recon_code, reading.source_type, reading.detail, reading.parsed,
        reading.model, null, reading.parsed_at, reading.prompt_sha256,
        reading.schema_sha256, reading.rule_version, reading.id
      from (
        (select distinct on (file_path) * from public.parsed_statements
          where batch_id = p_target_id and lead_id = p_lead_id
            and file_path in (select value->>'path' from jsonb_array_elements(remaining))
          order by file_path, parsed_at desc, id desc)
        union
        (select distinct on (file_path) * from public.parsed_statements
          where batch_id = p_target_id and lead_id = p_lead_id and parsed is not null
            and file_path in (select value->>'path' from jsonb_array_elements(remaining))
          order by file_path, parsed_at desc, id desc)
      ) as reading;

      -- File indexes belong to the replacement manifest. A hold follows its
      -- path, so removing an earlier file cannot hold the wrong statement.
      insert into public.statement_file_decisions (
        lead_id, batch_id, file_index, file_path, source_type, action, decided_at
      )
      select p_lead_id, replacement_id, (file.ordinality - 1)::integer,
        decision.file_path, decision.source_type, decision.action, decision.decided_at
      from jsonb_array_elements(remaining) with ordinality as file(value, ordinality)
      join public.statement_file_decisions as decision
        on decision.batch_id = p_target_id and decision.lead_id = p_lead_id
        and decision.file_path = file.value->>'path' and decision.action = 'hold';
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

-- The server compares reconciled merchant groups before requesting these copies.
-- Keep the original evidence and human corrections, without recording AI usage
-- a second time. Only the immediate removal parent can supply reusable rows.
create function public.reuse_customer_document_proposals(
  p_replacement_batch_id uuid, p_proposal_ids uuid[]
) returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  replacement public.bank_statement_uploads%rowtype;
  parent_id uuid;
begin
  select * into replacement from public.bank_statement_uploads
    where id = p_replacement_batch_id and superseded_at is null;
  if not found then raise exception 'Document not found'; end if;
  perform pg_advisory_xact_lock(hashtextextended(replacement.lead_id::text, 1));
  perform pg_advisory_xact_lock(hashtextextended(replacement.lead_id::text, 9172026));
  if exists (select 1 from public.return_authorizations where lead_id = replacement.lead_id) then
    raise exception 'Return already authorised';
  end if;
  select target_id into parent_id from public.customer_document_removals
    where replacement_batch_id = p_replacement_batch_id
      and lead_id = replacement.lead_id and bucket = 'bank-statements';
  if parent_id is null then raise exception 'Document not found'; end if;

  insert into public.categorize_proposals (
    batch_id, lead_id, tax_year, merchant_key, outcome, category, confidence,
    reason, personal_reason, matched, model, usage, proposed_at, proposed_by,
    prompt_sha256, schema_sha256, rule_version, source_proposal_id,
    model_proposal_id, review_error_type, review_note, reused_from_proposal_id
  )
  select p_replacement_batch_id, proposal.lead_id, proposal.tax_year,
    proposal.merchant_key, proposal.outcome, proposal.category, proposal.confidence,
    proposal.reason, proposal.personal_reason, proposal.matched, proposal.model,
    null, proposal.proposed_at, proposal.proposed_by, proposal.prompt_sha256,
    proposal.schema_sha256, proposal.rule_version, proposal.source_proposal_id,
    proposal.model_proposal_id, proposal.review_error_type, proposal.review_note, proposal.id
  from public.categorize_proposals as proposal
  where proposal.id = any(p_proposal_ids) and proposal.batch_id = parent_id
    and proposal.lead_id = replacement.lead_id
    -- A concurrent categorisation or correction wins over reuse. Never append
    -- an older proposal over a new one, and keep repeated requests idempotent.
    and not exists (
      select 1 from public.categorize_proposals as existing
      where existing.batch_id = p_replacement_batch_id
        and existing.merchant_key = proposal.merchant_key
    );
  return true;
end $$;
revoke all on function public.reuse_customer_document_proposals(uuid, uuid[])
  from public, anon, authenticated;
grant execute on function public.reuse_customer_document_proposals(uuid, uuid[])
  to service_role;
