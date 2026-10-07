-- Run only after the formId writer is deployed, n8n's switch is evidenced,
-- all consent evidence is backed up/backfilled, and the legacy adapter is removed.
-- SET LOCAL quibo.lead_form_contract_verified = 'formId' in the transaction
-- records the operator's verified prerequisite, not inferred approval.
DO $cleanup$
BEGIN
  IF current_setting('quibo.lead_form_contract_verified',true) IS DISTINCT FROM 'formId' THEN
    RAISE EXCEPTION 'The deployed n8n formId contract must be verified first';
  END IF;
  IF EXISTS(SELECT 1 FROM public.leads WHERE import_batch_id IS NOT NULL AND consent_provenance IS NULL) THEN
    RAISE EXCEPTION 'Missing independent consent evidence';
  END IF;
  EXECUTE $rpc$
create or replace function public.create_lead_with_submission(p_lead jsonb, p_payload jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare v_id uuid;
begin
  if not coalesce(p_payload -> 'version' = '1'::jsonb, false)
    or not coalesce(jsonb_typeof(p_payload -> 'entries') = 'array', false)
    then
    raise exception 'invalid capture submission';
  end if;
  insert into public.leads (
    product, source, campaign, name, mobile, email, consent, consent_at,
    consent_method, consent_evidence_ref, consent_statement_version,
    whatsapp_opt_in, consent_provenance, ref, session_id, tax_year,
    tax_year_source, tax_region, cohort
  ) values (
    p_lead ->> 'product', p_lead ->> 'source', p_lead ->> 'campaign',
    p_lead ->> 'name', p_lead ->> 'mobile', p_lead ->> 'email',
    (p_lead ->> 'consent')::boolean,
    (p_lead ->> 'consent_at')::timestamptz,
    p_lead ->> 'consent_method', p_lead ->> 'consent_evidence_ref',
    p_lead ->> 'consent_statement_version',
    (p_lead ->> 'whatsapp_opt_in')::boolean,
    nullif(p_lead -> 'consent_provenance', 'null'::jsonb), p_lead ->> 'ref',
    p_lead ->> 'session_id', p_lead ->> 'tax_year',
    p_lead ->> 'tax_year_source', p_lead ->> 'tax_region',
    p_lead ->> 'cohort'
  ) returning id into v_id;
  if jsonb_array_length(p_payload -> 'entries') > 0 then
    insert into public.question_submissions (lead_id, source, tax_year, payload)
    values (
      v_id,
      case when p_lead ->> 'consent_method' = 'meta_lead_form'
        then 'meta_form' else 'capture' end,
      p_lead ->> 'tax_year',
      p_payload
    );
  end if;
  return v_id;
end;
$$;
revoke all on function public.create_lead_with_submission(jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_lead_with_submission(jsonb, jsonb)
  to service_role;

  $rpc$;
  ALTER TABLE public.leads DROP COLUMN import_batch_id;
  DROP TABLE public.lead_import_batches;
  DROP FUNCTION public.tg_lead_import_batches_append_only();
END $cleanup$;
