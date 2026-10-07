-- Add independent consent evidence before retiring import batch relationships.
alter table public.leads add column if not exists consent_provenance jsonb;
alter table public.leads add constraint leads_consent_provenance_object
  check (consent_provenance is null or jsonb_typeof(consent_provenance) = 'object');
update public.leads l set consent_provenance = jsonb_build_object(
  'statement', b.consent_statement, 'statementSource', b.consent_statement_source,
  'privacyNoticeUrl', b.privacy_notice_url, 'formId', b.form_id,
  'formName', b.form_name, 'campaignId', b.campaign_id, 'campaignName', b.campaign_name,
  'channel', b.platform, 'whatsappNamedInConsent', b.whatsapp_named_in_consent,
  'configVersion', null)
from public.lead_import_batches b
where l.import_batch_id = b.id and l.consent_provenance is null;
comment on column public.leads.consent_provenance is
  'Original consent evidence, independent of import execution records. Unknown declarations remain null; current withdrawal state is separate.';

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
    whatsapp_opt_in, import_batch_id, consent_provenance, ref, session_id, tax_year,
    tax_year_source, tax_region, cohort
  ) values (
    p_lead ->> 'product', p_lead ->> 'source', p_lead ->> 'campaign',
    p_lead ->> 'name', p_lead ->> 'mobile', p_lead ->> 'email',
    (p_lead ->> 'consent')::boolean,
    (p_lead ->> 'consent_at')::timestamptz,
    p_lead ->> 'consent_method', p_lead ->> 'consent_evidence_ref',
    p_lead ->> 'consent_statement_version',
    (p_lead ->> 'whatsapp_opt_in')::boolean,
    (p_lead ->> 'import_batch_id')::uuid, nullif(p_lead -> 'consent_provenance', 'null'::jsonb), p_lead ->> 'ref',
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
