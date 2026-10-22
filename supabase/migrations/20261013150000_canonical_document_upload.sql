-- Additive canonical upload entry point. Keep the legacy RPC for the deployed Worker.
create function public.commit_canonical_document_upload(
  p_flow text, p_lead_id uuid, p_bucket text, p_batch_id uuid,
  p_upload_token text, p_files jsonb, p_metadata jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_file jsonb;
  v_index integer;
  v_kind text;
  v_link_id uuid;
  v_received timestamptz := now();
  v_accepted jsonb := '[]'::jsonb;
  v_duplicates jsonb := '[]'::jsonb;
  v_previous public.document_fingerprints%rowtype;
  v_inserted integer;
begin
  if p_flow not in ('customer_session','customer_token','customer_verified')
    or p_bucket not in ('bank-statements','cis-statements')
    or jsonb_typeof(p_files) <> 'array'
    or nullif(p_metadata->>'consent_at','') is null then
    raise exception 'Invalid upload';
  end if;
  if (p_flow='customer_token' or p_bucket='cis-statements') and p_upload_token is null then
    raise exception 'Invalid upload';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_lead_id::text, 1));
  perform 1 from public.payments where lead_id=p_lead_id for update;
  if exists(select 1 from public.payments where lead_id=p_lead_id and status='succeeded') then
    raise exception 'Please contact support to change your completed form.' using errcode='PT409';
  end if;
  if p_upload_token is not null then
    select id into v_link_id from public.upload_links
      where lead_id=p_lead_id and upload_token=p_upload_token
        and revoked_at is null and token_expires_at>now() for update;
    if v_link_id is null then raise exception 'Invalid upload'; end if;
  end if;
  for v_file in select value from jsonb_array_elements(p_files) loop
    v_kind := case when p_bucket='cis-statements' then 'cis'
      else coalesce(v_file->>'sourceType','bank') end;
    if v_kind not in ('cis','bank','credit_card')
      or nullif(v_file->>'name','') is null
      or nullif(v_file->>'path','') is null
      or (v_file->>'sha256') !~ '^[0-9a-f]{64}$' then
      raise exception 'Invalid upload';
    end if;
    insert into public.document_fingerprints(lead_id,sha256,bucket,path,name,account_label,received_at)
      values(p_lead_id,v_file->>'sha256',p_bucket,v_file->>'path',v_file->>'name',p_metadata->>'account_label',v_received)
      on conflict(lead_id,sha256) do nothing;
    get diagnostics v_inserted = row_count;
    if v_inserted=0 then
      select * into v_previous from public.document_fingerprints
        where lead_id=p_lead_id and sha256=v_file->>'sha256';
      v_duplicates := v_duplicates || jsonb_build_array(jsonb_build_object(
        'name',v_file->>'name','originalName',v_previous.name,
        'accountLabel',v_previous.account_label,'receivedAt',v_previous.received_at));
    else
      v_accepted := v_accepted || jsonb_build_array(v_file);
    end if;
  end loop;
  if jsonb_array_length(v_accepted)>0 then
    insert into public.document_batches(
      id,lead_id,upload_link_id,intake_kind,session_id,account_label,
      bank_account_id,card_account_id,consent,consent_at,uploaded_at
    ) values (
      p_batch_id,p_lead_id,v_link_id,
      case when p_bucket='cis-statements' then 'cis' else 'statement' end,
      p_metadata->>'session_id',p_metadata->>'account_label',
      (p_metadata->>'bank_account_id')::uuid,(p_metadata->>'card_account_id')::uuid,
      true,(p_metadata->>'consent_at')::timestamptz,v_received
    );
    for v_file,v_index in
      select value,(ordinality-1)::integer from jsonb_array_elements(v_accepted) with ordinality
    loop
      v_kind := case when p_bucket='cis-statements' then 'cis'
        else coalesce(v_file->>'sourceType','bank') end;
      insert into public.documents(
        lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,
        name,mime_type,size_bytes,sha256,uploaded_at
      ) values (
        p_lead_id,p_batch_id,v_kind,v_index,p_bucket,v_file->>'path',
        v_file->>'name',v_file->>'type',(v_file->>'size')::bigint,v_file->>'sha256',v_received
      );
    end loop;
    if p_bucket='cis-statements' then
      update public.upload_links set
        statements_received_at=coalesce(statements_received_at,v_received),
        consent_at=coalesce(consent_at,(p_metadata->>'consent_at')::timestamptz)
        where id=v_link_id;
    end if;
  end if;
  return jsonb_build_object(
    'id',p_batch_id,'acceptedCount',jsonb_array_length(v_accepted),
    'acceptedPaths',(select coalesce(jsonb_agg(value->>'path'),'[]'::jsonb)
      from jsonb_array_elements(v_accepted)),
    'duplicates',v_duplicates
  );
end $$;
revoke all on function public.commit_canonical_document_upload(text,uuid,text,uuid,text,jsonb,jsonb)
  from public,anon,authenticated;
grant execute on function public.commit_canonical_document_upload(text,uuid,text,uuid,text,jsonb,jsonb)
  to service_role;

-- Identity remains a distinct one-time claim. File uploads never spend the link.
create function public.claim_canonical_upload_identity(
  p_token text, p_full_name text, p_date_of_birth text, p_address text,
  p_postcode text, p_phone text, p_employer_ref text, p_key text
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
    employer_ref_encrypted=case when nullif(p_employer_ref,'') is null then null
      else extensions.pgp_sym_encrypt(p_employer_ref,p_key) end,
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
revoke all on function public.claim_canonical_upload_identity(text,text,text,text,text,text,text,text)
  from public,anon,authenticated;
grant execute on function public.claim_canonical_upload_identity(text,text,text,text,text,text,text,text)
  to service_role;
