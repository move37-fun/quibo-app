-- Release C. A privileged operator records target-specific Worker verification
-- in the existing durable audit log. A main promotion cannot contract ahead of B.
do $$ begin
  if not exists (select 1 from public.admin_audit_log where
      action='document_schema_cutover_verified' and outcome='success'
      and metadata->>'identityContract'='v2'
      and metadata->>'workerCommit' ~ '^[a-f0-9]{40}$') then
    raise exception 'Verify canonical identity-v2 Worker before contraction';
  end if;
end $$;

lock table public.cis_documents,public.bank_statement_uploads,
  public.parsed_statements,public.parsed_cis_statements,
  public.bank_statement_pipeline_steps,public.cis_statement_pipeline_steps,
  public.bank_statement_pipeline_queue,public.bank_statement_parse_retries
  in access exclusive mode;
do $$ begin
  if not (public.check_document_inventory()->>'ok')::boolean
    or exists(select 1 from public.document_migration_issues) then
    raise exception 'Document parity must be clean before contraction';
  end if;
  if exists(select 1 from public.upload_links where employer_ref_encrypted is not null)
    or exists(select 1 from public.parsed_statements where reused_from_statement_id is not null) then
    raise exception 'Retained retired-field values require a separate provenance review';
  end if;
  if exists(select 1 from public.bank_statement_pipeline_steps where outcome='claimed'
      and finished_at is null and created_at>now()-interval '10 minutes')
    or exists(select 1 from public.cis_statement_pipeline_steps where outcome='claimed'
      and lease_expires_at>now())
    or exists(select 1 from public.bank_statement_pipeline_queue where state<>'blocked'
      and give_up_at>now()) then
    raise exception 'Legacy document jobs must drain before contraction';
  end if;
end $$;

-- Bank leases historically recorded mutable indices, not immutable file IDs.
-- Archive that evidence honestly at batch level. Archived rows can never claim work.
alter table public.document_pipeline_steps add column historical boolean not null default false;
alter table public.document_pipeline_steps drop constraint document_pipeline_steps_check;
alter table public.document_pipeline_steps add constraint document_pipeline_steps_identity_check check (
  (historical and outcome<>'claimed' and finished_at is not null
    and ((step='bank_categorise' and file_index=-1) or (step<>'bank_categorise' and file_index>=0)))
  or (not historical and (
    (step='bank_categorise' and document_id is null and file_path is null and file_index=-1)
    or (step<>'bank_categorise' and document_id is not null and file_path is not null and file_index>=0)))
);
create function public.guard_document_pipeline_history() returns trigger
language plpgsql set search_path='' as $$ begin
  if new.historical is distinct from old.historical or old.historical then
    raise exception 'Archived document pipeline history is immutable';
  end if;
  return new;
end $$;
create trigger document_pipeline_history_guard before update on public.document_pipeline_steps
  for each row execute function public.guard_document_pipeline_history();
revoke all on function public.guard_document_pipeline_history() from public,anon,authenticated;

-- Namespaced, deterministic IDs preserve cross-source UUID collisions. Every row
-- remains traceable from its original ID without retaining a migration-only column.
insert into public.document_pipeline_steps(id,batch_id,lead_id,step,file_index,hop,
  outcome,detail,created_at,claimed_at,lease_expires_at,finished_at,historical)
select md5('bank_pipeline:'||s.id::text)::uuid,m.canonical_id,s.lead_id,
  case s.step when 'parse' then 'bank_parse' else 'bank_categorise' end,
  s.file_index,s.hop,case when s.outcome='claimed' then 'expired' else s.outcome end,
  s.detail,s.created_at,s.created_at,s.created_at+interval '10 minutes',
  coalesce(s.finished_at,s.created_at+interval '10 minutes'),true
from public.bank_statement_pipeline_steps s join public.document_migration_map m
  on m.source_table='bank_statement_uploads' and m.source_id=s.batch_id;
insert into public.document_pipeline_steps(id,batch_id,document_id,upload_link_id,file_path,
  lead_id,step,file_index,hop,outcome,detail,created_at,claimed_at,lease_expires_at,finished_at,historical)
select md5('cis_pipeline:'||s.id::text)::uuid,d.batch_id,d.id,b.upload_link_id,s.file_path,
  s.lead_id,'cis_parse',s.file_index,s.hop,
  case when s.outcome='claimed' then 'expired' else s.outcome end,
  s.reason,s.created_at,s.claimed_at,s.lease_expires_at,
  coalesce(s.finished_at,s.lease_expires_at),true
from public.cis_statement_pipeline_steps s join public.documents d
  on d.storage_bucket='cis-statements' and d.storage_path=s.file_path and d.document_type='cis'
  and (s.lead_id is null or d.lead_id=s.lead_id)
join public.document_batches b on b.id=d.batch_id;
do $$ begin
  if (select count(*) from public.document_pipeline_steps where historical)
      <> (select count(*) from public.bank_statement_pipeline_steps)
        +(select count(*) from public.cis_statement_pipeline_steps) then
    raise exception 'Every historical pipeline step must be preserved';
  end if;
end $$;

-- Keep terminal/expired queue state and technical retry reservations. Any newer
-- canonical queue state wins over the retired Worker state.
insert into public.document_pipeline_queue(batch_id,state,reason,next_attempt_at,give_up_at)
select m.canonical_id,case when q.give_up_at<=now() then 'blocked' else q.state end,
  case when q.give_up_at<=now() then 'legacy_resume_expired' else q.reason end,
  q.next_attempt_at,q.give_up_at
from public.bank_statement_pipeline_queue q join public.document_migration_map m
  on m.source_table='bank_statement_uploads' and m.source_id=q.batch_id
on conflict(batch_id) do nothing;
insert into public.document_parse_retries(document_id,batch_id,requested_at,claimed_at)
select d.id,d.batch_id,r.requested_at,r.claimed_at
from public.bank_statement_parse_retries r
join public.bank_statement_uploads b on b.id=r.batch_id
join public.documents d on d.storage_bucket='bank-statements'
  and d.storage_path=b.files->r.file_index->>'path'
on conflict(document_id) do nothing;
do $$ begin
  if exists(select 1 from public.bank_statement_parse_retries r
    join public.bank_statement_uploads b on b.id=r.batch_id
    where not exists(select 1 from public.document_parse_retries n join public.documents d on d.id=n.document_id
      where d.storage_bucket='bank-statements' and d.storage_path=b.files->r.file_index->>'path')) then
    raise exception 'Every technical retry must be preserved';
  end if;
end $$;

drop trigger cis_document_inventory_mirror on public.cis_documents;
drop trigger bank_document_inventory_mirror on public.bank_statement_uploads;
drop trigger cis_document_parse_mirror on public.parsed_cis_statements;
drop trigger bank_document_parse_mirror on public.parsed_statements;
drop view public.document_inventory_compatibility;
drop function public.mirror_document_inventory();
drop function public.mirror_document_parse_attempt();
drop function public.check_document_inventory();
drop function public.backfill_document_inventory();
drop function public.sync_document_inventory(text,uuid);
drop function public.sync_document_parse_attempt(text,uuid);
drop function public.commit_document_upload(uuid,text,uuid,jsonb,jsonb);
drop function public.remove_customer_document(uuid,text,uuid,text);
drop function public.reuse_customer_document_proposals(uuid,uuid[]);
drop function public.request_bank_parse_retry(uuid,integer,uuid);
drop function public.claim_bank_pipeline_step(uuid,text,integer,integer);
drop function public.save_cis_document_identity(text,text,text,text,text,text,text,text);
drop table public.bank_statement_pipeline_queue,public.bank_statement_parse_retries,
  public.bank_statement_pipeline_steps,public.cis_statement_pipeline_steps,
  public.parsed_statements,public.parsed_cis_statements,
  public.bank_statement_uploads,public.cis_documents,
  public.document_migration_issues,public.document_migration_map;
drop function public.refresh_bank_pipeline_queue();
drop function public.tg_bank_statement_pipeline_steps_guard();
drop function public.tg_parsed_statements_append_only();

-- The seven-argument caller is verified live before removing this unused contract.
drop function public.claim_canonical_upload_identity(text,text,text,text,text,text,text,text);
alter table public.upload_links drop column employer_ref_encrypted;

-- Keep the existing audit vocabulary while recording this new rollout evidence.
do $$ declare previous text; begin
  select col_description('public.admin_audit_log'::regclass,attnum) into previous
    from pg_attribute where attrelid='public.admin_audit_log'::regclass and attname='action';
  execute format('comment on column public.admin_audit_log.action is %L',
    coalesce(previous,'')||' document_schema_cutover_verified: target canonical Worker/reduced identity contract deployment evidence.');
end $$;
