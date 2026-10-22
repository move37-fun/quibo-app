-- A separate trusted flow through the canonical inventory. It never creates a
-- customer token, consent receipt, account association or pipeline job.
create function public.commit_admin_test_document_upload(
  p_lead_id uuid, p_bucket text, p_batch_id uuid, p_files jsonb
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_file jsonb;
  v_index integer;
  v_kind text;
  v_received timestamptz := now();
  v_accepted jsonb := '[]'::jsonb;
  v_duplicates jsonb := '[]'::jsonb;
  v_previous public.document_fingerprints%rowtype;
  v_inserted integer;
begin
  if p_bucket not in ('bank-statements','cis-statements')
    or jsonb_typeof(p_files)<>'array' or jsonb_array_length(p_files)=0 then
    raise exception 'Invalid test upload';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_lead_id::text,1));
  if not exists(select 1 from public.leads where id=p_lead_id and is_test=true for update) then
    raise exception 'Test case not found' using errcode='PT404';
  end if;
  for v_file in select value from jsonb_array_elements(p_files) loop
    v_kind := case when p_bucket='cis-statements' then 'cis'
      else v_file->>'sourceType' end;
    if v_kind not in ('cis','bank','credit_card')
      or (p_bucket='cis-statements' and v_kind<>'cis')
      or nullif(v_file->>'name','') is null
      or nullif(v_file->>'path','') is null
      or not starts_with(v_file->>'path','test/' || p_lead_id::text || '/')
      or (v_file->>'sha256') !~ '^[0-9a-f]{64}$'
      or (v_file->>'type')<>'application/pdf'
      or coalesce((v_file->>'size')::bigint,0)<=0 then
      raise exception 'Invalid test upload';
    end if;
    insert into public.document_fingerprints(lead_id,sha256,bucket,path,name,account_label,received_at)
      values(p_lead_id,v_file->>'sha256',p_bucket,v_file->>'path',v_file->>'name',null,v_received)
      on conflict(lead_id,sha256) do nothing;
    get diagnostics v_inserted=row_count;
    if v_inserted=0 then
      select * into v_previous from public.document_fingerprints
        where lead_id=p_lead_id and sha256=v_file->>'sha256';
      v_duplicates := v_duplicates || jsonb_build_array(jsonb_build_object(
        'name',v_file->>'name','originalName',v_previous.name,
        'accountLabel',null,'receivedAt',v_previous.received_at));
    else
      v_accepted := v_accepted || jsonb_build_array(v_file);
    end if;
  end loop;
  if jsonb_array_length(v_accepted)>0 then
    insert into public.document_batches(id,lead_id,intake_kind,uploaded_at)
      values(p_batch_id,p_lead_id,case when p_bucket='cis-statements' then 'cis' else 'statement' end,v_received);
    for v_file,v_index in
      select value,(ordinality-1)::integer from jsonb_array_elements(v_accepted) with ordinality
    loop
      v_kind := case when p_bucket='cis-statements' then 'cis' else v_file->>'sourceType' end;
      insert into public.documents(lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,
        name,mime_type,size_bytes,sha256,uploaded_at)
      values(p_lead_id,p_batch_id,v_kind,v_index,p_bucket,v_file->>'path',v_file->>'name',
        v_file->>'type',(v_file->>'size')::bigint,v_file->>'sha256',v_received);
    end loop;
  end if;
  return jsonb_build_object('id',p_batch_id,'acceptedCount',jsonb_array_length(v_accepted),
    'acceptedPaths',(select coalesce(jsonb_agg(value->>'path'),'[]'::jsonb)
      from jsonb_array_elements(v_accepted)), 'duplicates',v_duplicates);
end $$;
revoke all on function public.commit_admin_test_document_upload(uuid,text,uuid,jsonb)
  from public,anon,authenticated;
grant execute on function public.commit_admin_test_document_upload(uuid,text,uuid,jsonb)
  to service_role;

-- Even a future accidental caller of the ordinary customer services cannot
-- mint a customer link or Stripe mandate for a flagged test case.
create function public.reject_test_lead_customer_artifact() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.lead_id is not null and exists(
    select 1 from public.leads where id=new.lead_id and is_test=true
  ) then
    raise exception 'Customer artifact refused for test case' using errcode='23514';
  end if;
  return new;
end $$;
create trigger upload_links_no_test_lead before insert or update of lead_id on public.upload_links
  for each row execute function public.reject_test_lead_customer_artifact();
create trigger payments_no_test_lead before insert or update of lead_id on public.payments
  for each row execute function public.reject_test_lead_customer_artifact();
revoke all on function public.reject_test_lead_customer_artifact() from public,anon,authenticated;

create function public.guard_test_document_batch() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.lead_id is not null and exists(
    select 1 from public.leads where id=new.lead_id and is_test=true
  ) and (new.upload_link_id is not null or new.consent is not null
    or new.consent_at is not null or new.session_id is not null
    or new.bank_account_id is not null or new.card_account_id is not null) then
    raise exception 'Customer document flow refused for test case' using errcode='23514';
  end if;
  return new;
end $$;
create trigger document_batches_test_isolation before insert or update on public.document_batches
  for each row execute function public.guard_test_document_batch();
revoke all on function public.guard_test_document_batch() from public,anon,authenticated;

comment on column public.admin_audit_log.action is
  'What was done. Current actions: file_opened, message_sent, admin_invited, '
  'admin_role_changed, profile_updated, lead_owner_changed, lead_note_added, '
  'table_exported, signed_in, signed_out, login_link_generated, '
  'upload_link_generated, statements_parsed, categorise_proposed, thread_handled, '
  'customer_mfa_unenrolled, upload_link_revoked, categorise_overridden, '
  'whatsapp_opt_in_changed, waitlist_launch_batch, waitlist_invite_reviewed, '
  'ai_test_case_created, ai_test_documents_uploaded. No CHECK constraint so '
  'audited writes cannot be blocked by vocabulary drift.';
