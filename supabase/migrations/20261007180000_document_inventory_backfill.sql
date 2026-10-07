-- Preserve both parents when the previously independent UUID spaces collide.
create table public.document_migration_map (
  source_table text not null check(source_table in ('cis_documents','bank_statement_uploads')),
  source_id uuid not null,
  canonical_id uuid not null unique references public.document_batches(id),
  primary key(source_table,source_id)
);
create table public.document_migration_issues (
  source_table text not null,
  source_id uuid not null,
  file_index integer not null default -1,
  reason text not null,
  primary key(source_table,source_id,file_index,reason)
);
alter table public.document_migration_map enable row level security;
alter table public.document_migration_issues enable row level security;
revoke all on public.document_migration_map, public.document_migration_issues from public,anon,authenticated;
grant all on public.document_migration_map, public.document_migration_issues to service_role;

-- Synchronise one source receipt under its existing row lock. This function is used
-- by the backfill and compatibility triggers, so both representations commit atomically.
create function public.sync_document_inventory(p_source text,p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  f jsonb;
  idx integer;
  target uuid;
  file_id uuid;
  file_batch uuid;
  v_bucket text;
  kind text;
  receipt timestamptz;
  previous public.documents%rowtype;
begin
  if p_source='cis_documents' then
    select to_jsonb(c) into r from public.cis_documents c where id=p_id for update;
    v_bucket := 'cis-statements';
  elsif p_source='bank_statement_uploads' then
    select to_jsonb(b) into r from public.bank_statement_uploads b where id=p_id for update;
    v_bucket := 'bank-statements';
  else raise exception 'Invalid document source'; end if;
  if r is null then return; end if;
  delete from public.document_migration_issues where source_table=p_source and source_id=p_id;
  if p_source='cis_documents' then
    insert into public.upload_links(id,lead_id,upload_token,token_expires_at,created_at,revoked_at,identity_claimed,consent_at,statements_received_at,cis_skipped_at,
      full_name_encrypted,date_of_birth_encrypted,address_encrypted,postcode_encrypted,phone_encrypted,employer_ref_encrypted)
    select c.id,c.lead_id,c.upload_token,c.token_expires_at,c.created_at,c.revoked_at,c.identity_claimed,c.consent_at,c.statements_received_at,c.cis_skipped_at,
      c.full_name_encrypted,c.date_of_birth_encrypted,c.address_encrypted,c.postcode_encrypted,c.phone_encrypted,c.employer_ref_encrypted
    from public.cis_documents c where c.id=p_id
    on conflict(id) do update set revoked_at=excluded.revoked_at,identity_claimed=excluded.identity_claimed,
      consent_at=excluded.consent_at,statements_received_at=excluded.statements_received_at,cis_skipped_at=excluded.cis_skipped_at,
      full_name_encrypted=excluded.full_name_encrypted,date_of_birth_encrypted=excluded.date_of_birth_encrypted,
      address_encrypted=excluded.address_encrypted,postcode_encrypted=excluded.postcode_encrypted,
      phone_encrypted=excluded.phone_encrypted,employer_ref_encrypted=excluded.employer_ref_encrypted;
    -- Old CIS receipts may have no manifest. Recover only committed legacy objects;
    -- a locked empty manifest represents a customer removal and must stay empty.
    if coalesce(jsonb_array_length(r->'files'),0)=0 and not coalesce((r->>'manifest_locked')::boolean,false) then
      select r || jsonb_build_object('files',coalesce(jsonb_agg(jsonb_build_object(
        'name',regexp_replace(o.name,'^.*/',''),'path',o.name,
        'type',o.metadata->>'mimetype','size',o.metadata->'size') order by o.name),'[]'::jsonb))
      into r from storage.objects o where o.bucket_id=v_bucket
        and starts_with(o.name,(r->>'lead_id') || '/' || (r->>'upload_token') || '/')
        and substring(o.name from length((r->>'lead_id') || '/' || (r->>'upload_token') || '/')+1) not like '%/%';
    end if;
  end if;
  select canonical_id into target from public.document_migration_map where source_table=p_source and source_id=p_id;
  if target is null then
    target:=p_id;
    if exists(select 1 from public.document_batches where id=target) then
      target:=md5(p_source || ':' || p_id::text)::uuid;
    end if;
    insert into public.document_batches(id,lead_id,upload_link_id,intake_kind,session_id,account_label,bank_account_id,card_account_id,consent,consent_at,uploaded_at,superseded_at,manifest_locked,removal_version)
    values(target,(r->>'lead_id')::uuid,case when p_source='cis_documents' then p_id end,
      case when p_source='cis_documents' then 'cis' else 'statement' end,
      r->>'session_id',r->>'account_label',(r->>'bank_account_id')::uuid,(r->>'card_account_id')::uuid,
      (r->>'consent')::boolean,(r->>'consent_at')::timestamptz,
      coalesce((r->>'uploaded_at')::timestamptz,(r->>'statements_received_at')::timestamptz,(r->>'created_at')::timestamptz),
      (r->>'superseded_at')::timestamptz,coalesce((r->>'manifest_locked')::boolean,false),coalesce((r->>'removal_version')::integer,0));
    insert into public.document_migration_map values(p_source,p_id,target);
  else
    update public.document_batches set superseded_at=(r->>'superseded_at')::timestamptz,
      manifest_locked=coalesce((r->>'manifest_locked')::boolean,false),removal_version=coalesce((r->>'removal_version')::integer,0)
    where id=target;
  end if;
  if p_source='cis_documents' then
    -- Release removed slots before compacting surviving processing indices.
    update public.documents d set removed_at=coalesce(d.removed_at,now()) where batch_id in (select id from public.document_batches where upload_link_id=p_id)
      and not exists(select 1 from jsonb_array_elements(coalesce(r->'files','[]'::jsonb)) manifest where manifest->>'path'=d.storage_path);
  end if;
  for f,idx in select value,(ordinality-1)::integer from jsonb_array_elements(coalesce(r->'files','[]'::jsonb)) with ordinality loop
    if nullif(f->>'path','') is null or nullif(f->>'name','') is null then
      insert into public.document_migration_issues values(p_source,p_id,idx,'missing_file_identity') on conflict do nothing;
      continue;
    end if;
    kind:=case when p_source='cis_documents' then 'cis' else coalesce(f->>'sourceType','bank') end;
    if kind not in ('cis','bank','credit_card') then
      insert into public.document_migration_issues values(p_source,p_id,idx,'unsupported_document_type') on conflict do nothing;
      continue;
    end if;
    file_id:=md5(target::text || ':' || idx::text)::uuid;
    -- A compacted CIS slot can be reused by a different object. Its identity
    -- must not collide with a survivor or tombstone from the original manifest.
    if p_source='cis_documents' and exists(select 1 from public.documents where id=file_id and storage_path<>f->>'path') then
      file_id:=md5(v_bucket || ':' || (f->>'path'))::uuid;
    end if;
    select fp.received_at into receipt from public.document_fingerprints fp where fp.bucket=v_bucket and fp.path=f->>'path';
    receipt:=coalesce(receipt,(r->>'uploaded_at')::timestamptz,(r->>'statements_received_at')::timestamptz,(r->>'created_at')::timestamptz);
    file_batch:=target;
    if p_source='cis_documents' and receipt is distinct from (select uploaded_at from public.document_batches where id=target) then
      file_batch:=md5(target::text || ':receipt:' || extract(epoch from receipt)::text)::uuid;
      insert into public.document_batches(id,lead_id,upload_link_id,intake_kind,consent_at,uploaded_at)
      values(file_batch,(r->>'lead_id')::uuid,p_id,'cis',(r->>'consent_at')::timestamptz,receipt)
      on conflict(id) do nothing;
    end if;
    select * into previous from public.documents where storage_bucket=v_bucket and storage_path=f->>'path';
    if found and p_source='cis_documents' and previous.lead_id is not distinct from (r->>'lead_id')::uuid
      and exists(select 1 from public.document_batches where id=previous.batch_id and upload_link_id=p_id) then
      -- CIS removal compacts one repeatable link's manifest, unlike statement
      -- replacement batches. Keep receipt/parse identity and refresh its live index.
      update public.documents set file_index=idx,removed_at=null,mime_type=nullif(f->>'type',''),size_bytes=(f->>'size')::bigint where id=previous.id;
      continue;
    end if;
    if found and previous.id<>file_id then
      -- A previous removal already transferred this stable identity. Rerunning
      -- the replacement manifest must not report that transfer as a duplicate.
      if previous.batch_id=file_batch and previous.file_index=idx then continue; end if;
      -- Customer removal can leave the same surviving object in a replacement batch.
      -- Preserve the original file record/history; do not create a second object identity.
      if (r->>'superseded_at') is null then
        if exists(select 1 from public.document_batches where id=previous.batch_id and superseded_at is not null) then
          -- Transfer the surviving object to the replacement processing manifest;
          -- its stable file ID and all parse-attempt references stay unchanged.
          update public.documents set batch_id=file_batch,file_index=idx,removed_at=null where id=previous.id;
        else
          insert into public.document_migration_issues values(p_source,p_id,idx,'duplicate_object_identity') on conflict do nothing;
        end if;
      end if;
      continue;
    end if;
    insert into public.documents(id,lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,name,mime_type,size_bytes,sha256,uploaded_at,removed_at)
    values(file_id,(r->>'lead_id')::uuid,file_batch,kind,idx,v_bucket,f->>'path',f->>'name',nullif(f->>'type',''),(f->>'size')::bigint,f->>'sha256',receipt,(r->>'superseded_at')::timestamptz)
    on conflict(id) do update set mime_type=excluded.mime_type,size_bytes=excluded.size_bytes,removed_at=excluded.removed_at
      where public.documents.batch_id=excluded.batch_id;
  end loop;
  -- Removed CIS objects retain their parse evidence but leave the current inventory.
  if p_source='cis_documents' then
    update public.documents d set removed_at=coalesce(d.removed_at,now()) where batch_id in (select id from public.document_batches where upload_link_id=p_id)
      and not exists(select 1 from jsonb_array_elements(coalesce(r->'files','[]'::jsonb)) manifest where manifest->>'path'=d.storage_path);
  end if;
end $$;
revoke all on function public.sync_document_inventory(text,uuid) from public,anon,authenticated;
grant execute on function public.sync_document_inventory(text,uuid) to service_role;

create function public.sync_document_parse_attempt(p_source text,p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r jsonb; d public.documents%rowtype; attempt_id uuid;
begin
  if p_source='parsed_cis_statements' then
    select to_jsonb(p) into r from public.parsed_cis_statements p where id=p_id;
    select * into d from public.documents where storage_bucket='cis-statements' and storage_path=r->>'file_path';
  elsif p_source='parsed_statements' then
    select to_jsonb(p) into r from public.parsed_statements p where id=p_id;
    select * into d from public.documents where storage_bucket='bank-statements' and storage_path=r->>'file_path';
  else raise exception 'Invalid parse source'; end if;
  if r is null then return; end if;
  if d.id is null then
    insert into public.document_migration_issues values(p_source,p_id,-1,'unmapped_parse_attempt') on conflict do nothing;
    return;
  end if;
  if p_source='parsed_statements' and coalesce(r->>'source_type','bank')<>d.document_type then
    insert into public.document_migration_issues values(p_source,p_id,-1,'parse_document_type_mismatch') on conflict do nothing;
    return;
  end if;
  attempt_id:=p_id;
  if exists(select 1 from public.document_parse_attempts where id=attempt_id and document_id<>d.id) then
    attempt_id:=md5(p_source || ':' || p_id::text)::uuid;
  end if;
  insert into public.document_parse_attempts(id,document_id,document_type,lead_id,outcome,recon_code,detail,parsed,model,usage,parsed_at,prompt_sha256,schema_sha256,rule_version)
  values(attempt_id,d.id,d.document_type,(r->>'lead_id')::uuid,r->>'outcome',r->>'recon_code',r->>'detail',r->'parsed',r->>'model',r->'usage',(r->>'parsed_at')::timestamptz,r->>'prompt_sha256',r->>'schema_sha256',r->>'rule_version')
  on conflict(id) do nothing;
  delete from public.document_migration_issues where source_table=p_source and source_id=p_id;
end $$;
revoke all on function public.sync_document_parse_attempt(text,uuid) from public,anon,authenticated;
grant execute on function public.sync_document_parse_attempt(text,uuid) to service_role;

create function public.backfill_document_inventory() returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  -- Lock inventories while backfilling. Compatibility triggers then cover all later writes.
  lock table public.cis_documents,public.bank_statement_uploads,public.parsed_cis_statements,public.parsed_statements in share row exclusive mode;
  for r in select id from public.cis_documents order by created_at,id loop
    perform public.sync_document_inventory('cis_documents',r.id);
  end loop;
  for r in select id from public.bank_statement_uploads order by uploaded_at,id loop
    perform public.sync_document_inventory('bank_statement_uploads',r.id);
  end loop;
  for r in select id from public.parsed_cis_statements loop perform public.sync_document_parse_attempt('parsed_cis_statements',r.id); end loop;
  for r in select id from public.parsed_statements loop perform public.sync_document_parse_attempt('parsed_statements',r.id); end loop;
end $$;
revoke all on function public.backfill_document_inventory() from public,anon,authenticated;
grant execute on function public.backfill_document_inventory() to service_role;
select public.backfill_document_inventory();

create function public.mirror_document_inventory() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.sync_document_inventory(TG_TABLE_NAME,NEW.id);
  return NEW;
end $$;
revoke all on function public.mirror_document_inventory() from public,anon,authenticated;
grant execute on function public.mirror_document_inventory() to service_role;
create trigger cis_document_inventory_mirror after insert or update on public.cis_documents
  for each row execute function public.mirror_document_inventory();
create trigger bank_document_inventory_mirror after insert or update on public.bank_statement_uploads
  for each row execute function public.mirror_document_inventory();

create function public.mirror_document_parse_attempt() returns trigger
language plpgsql security definer set search_path = '' as $$
begin perform public.sync_document_parse_attempt(TG_TABLE_NAME,NEW.id); return NEW; end $$;
revoke all on function public.mirror_document_parse_attempt() from public,anon,authenticated;
grant execute on function public.mirror_document_parse_attempt() to service_role;
create trigger cis_document_parse_mirror after insert on public.parsed_cis_statements
  for each row execute function public.mirror_document_parse_attempt();
create trigger bank_document_parse_mirror after insert on public.parsed_statements
  for each row execute function public.mirror_document_parse_attempt();

-- This projection carries no credentials, ciphertext or financial line-item data.
create view public.document_inventory_compatibility with (security_invoker=true) as
select d.*, b.intake_kind, coalesce(b.account_label,
  case when d.document_type<>'cis' then latest.parsed->>'accountLabel' end,
  case when d.document_type='credit_card' then latest.parsed->>'cardLabel' end) as account_label,
  latest.parsed->>'periodStart' as period_start,latest.parsed->>'periodEnd' as period_end,
  coalesce(b.upload_link_id,m.source_id) as legacy_batch_id,
  l.name as lead_name,l.tax_year
from public.documents d join public.document_batches b on b.id=d.batch_id
left join public.document_migration_map m on m.canonical_id=b.id
left join public.leads l on l.id=d.lead_id
left join lateral (select a.parsed from public.document_parse_attempts a where a.document_id=d.id
  order by a.parsed_at desc,a.id desc limit 1) latest on true;
revoke all on public.document_inventory_compatibility from public,anon,authenticated;
grant select on public.document_inventory_compatibility to service_role;

-- A read-only rollout gate: malformed/unmapped source records remain visible and
-- must be resolved before any destructive contraction is scheduled.
create function public.check_document_inventory() returns jsonb
language sql security definer set search_path = '' as $$
  with mismatches as (
    select source_table || ':' || source_id::text || ':' || file_index::text || ':' || reason as issue
      from public.document_migration_issues
    union all
    select 'missing_upload_link:' || c.id::text from public.cis_documents c
      where not exists(select 1 from public.upload_links l where l.id=c.id and l.upload_token=c.upload_token
        and l.revoked_at is not distinct from c.revoked_at and l.identity_claimed=c.identity_claimed)
    union all
    select 'missing_cis_file:' || c.id::text || ':' || f.ordinality::text
      from public.cis_documents c cross join lateral jsonb_array_elements(c.files) with ordinality f
      where not exists(select 1 from public.documents d
        where d.storage_bucket='cis-statements' and d.storage_path=f.value->>'path' and d.removed_at is null
          and d.file_index=f.ordinality-1 and d.document_type='cis' and d.lead_id=c.lead_id)
    union all
    select 'missing_file:' || b.id::text || ':' || f.ordinality::text
      from public.bank_statement_uploads b cross join lateral jsonb_array_elements(b.files) with ordinality f
      where b.superseded_at is null and not exists(select 1 from public.documents d
        where d.storage_bucket='bank-statements' and d.storage_path=f.value->>'path' and d.removed_at is null
          and d.file_index=f.ordinality-1 and d.document_type=coalesce(f.value->>'sourceType','bank'))
    union all
    select 'missing_parse_attempt:' || p.id::text from public.parsed_statements p
      where not exists(select 1 from public.document_parse_attempts a where a.id=p.id or a.id=md5('parsed_statements:' || p.id::text)::uuid)
    union all
    select 'missing_parse_attempt:' || p.id::text from public.parsed_cis_statements p
      where not exists(select 1 from public.document_parse_attempts a where a.id=p.id or a.id=md5('parsed_cis_statements:' || p.id::text)::uuid)
  ) select jsonb_build_object('ok',count(*)=0,'mismatches',coalesce(jsonb_agg(issue order by issue),'[]'::jsonb)) from mismatches;
$$;
revoke all on function public.check_document_inventory() from public,anon,authenticated;
grant execute on function public.check_document_inventory() to service_role;

-- Search/sort the complete private inventory before applying the page window.
-- Literal substring matching avoids exposing SQL/PostgREST filter syntax to callers.
create function public.list_documents_page(p_lead_id uuid,p_type text,p_search text,p_sort text,p_ascending boolean,p_offset integer,p_limit integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
  if p_sort not in ('name','lead_name','document_type','size_bytes','uploaded_at') or p_sort is null
    or p_offset<0 or p_offset is null or p_limit<1 or p_limit>500 or p_limit is null
    or (p_type is not null and p_type not in ('cis','bank','credit_card'))
    or length(coalesce(p_search,''))>80 then raise exception 'Invalid document page'; end if;
  execute format($query$
    with filtered as (
      select d.* from public.document_inventory_compatibility d
      where d.removed_at is null and ($1 is null or d.lead_id=$1) and ($2 is null or d.document_type=$2)
        and ($3='' or position(lower($3) in lower(d.name))>0 or position(lower($3) in lower(coalesce(d.lead_name,'')))>0)
    ), page as (select * from filtered order by %I %s nulls last,id asc offset $4 limit $5)
    select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(page)) from page),'[]'::jsonb),'total',(select count(*) from filtered))
  $query$,p_sort,case when p_ascending then 'asc' else 'desc' end)
  into result using p_lead_id,p_type,coalesce(p_search,''),p_offset,p_limit;
  return result;
end $$;
revoke all on function public.list_documents_page(uuid,text,text,text,boolean,integer,integer) from public,anon,authenticated;
grant execute on function public.list_documents_page(uuid,text,text,text,boolean,integer,integer) to service_role;
