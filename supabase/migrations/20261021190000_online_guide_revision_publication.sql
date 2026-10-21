-- Publish online-guide revisions without creating a generated-return PDF.
-- Keep the old UUID parameter so a staged worker can still publish during rollout.
do $$
declare constraint_name text; matching_count integer;
begin
  select count(*), min(c.conname) into matching_count, constraint_name
  from pg_catalog.pg_constraint c
  where c.conrelid = 'public.paid_return_revisions'::regclass
    and c.contype = 'c'
    and pg_catalog.pg_get_constraintdef(c.oid) ~* 'artifact_id[[:space:]]+IS[[:space:]]+NOT[[:space:]]+NULL';
  if matching_count <> 1 then
    raise exception 'Expected exactly one published-revision artifact constraint, found %', matching_count;
  end if;
  execute pg_catalog.format('alter table public.paid_return_revisions drop constraint %I', constraint_name);
end $$;

alter table public.paid_return_revisions
  add constraint paid_return_revisions_published_guide_check
  check ((status='draft' and version is null and snapshot is null and published_at is null)
    or (status='published' and version > 0 and snapshot is not null and figure_digest is not null
      and source_version is not null and declaration_id is not null
      and acknowledged_flag_codes is not null and published_at is not null));

create or replace function public.publish_paid_return_revision(p_draft_id uuid,p_lead_id uuid,p_snapshot jsonb,
  p_digest text,p_source_version bigint,p_declaration_id uuid,p_artifact_id uuid,
  p_flag_codes text[],p_acknowledged_flag_codes text[],p_expected_version integer default null,
  p_artifact_digest text default null) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare p public.paid_return_purchases; r public.paid_return_revisions; next_version integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_lead_id::text,9172026));
  select * into r from public.paid_return_revisions where id=p_draft_id and lead_id=p_lead_id for update;
  if not found then return jsonb_build_object('kind','error','code','revision_required'); end if;
  if r.status='published' then
    if r.declaration_id=p_declaration_id and r.figure_digest=p_digest then return jsonb_build_object('kind','published','revision',to_jsonb(r)); end if;
    return jsonb_build_object('kind','error','code','figure_changed');
  end if;
  select * into p from public.paid_return_purchases where id=r.purchase_id for update;
  if p.tax_year is distinct from p_snapshot->>'taxYear' or not exists(select 1 from public.payments
    where id=p.payment_id and status='succeeded' and lead_id=p_lead_id and return_authorization_id=p.original_authorization_id)
    then return jsonb_build_object('kind','error','code','purchase_unavailable'); end if;
  if public.return_revision_source_version(p_lead_id) <> p_source_version
    then return jsonb_build_object('kind','error','code','figure_changed'); end if;
  if not exists(select 1 from public.return_declarations d where d.id=p_declaration_id and d.lead_id=p_lead_id
    and d.revision_id=r.id and d.figure_digest=p_digest and d.confirm_accurate and d.confirm_personally_responsible
    and d.confirm_checked_income_expenses and d.confirm_nothing_omitted)
    then return jsonb_build_object('kind','error','code','declaration_required'); end if;
  -- Legacy callers may still stage a PDF during a staggered deployment.
  -- Guide-only callers pass NULL and require no document artifact.
  if p_artifact_id is not null then
    if not exists(select 1 from public.prepared_return_artifacts a where a.id=p_artifact_id and a.lead_id=p_lead_id
      and a.expires_at>now() and a.status in ('staged','ready')
      and (p_artifact_digest is null or a.figure_digest=p_artifact_digest))
      then return jsonb_build_object('kind','error','code','pdf_unavailable'); end if;
  end if;
  if (select array_agg(distinct x order by x) from unnest(p_flag_codes) x)
    is distinct from (select array_agg(distinct x order by x) from unnest(p_acknowledged_flag_codes) x)
    then return jsonb_build_object('kind','error','code','second_check_flags'); end if;
  select coalesce(max(version),0)+1 into next_version from public.paid_return_revisions where purchase_id=p.id;
  if p_expected_version is not null and p_expected_version<>next_version
    then return jsonb_build_object('kind','error','code','figure_changed'); end if;
  if p_artifact_id is not null then
    update public.prepared_return_artifacts set status='ready' where id=p_artifact_id;
  end if;
  update public.paid_return_revisions set status='published',version=next_version,snapshot=p_snapshot,
    figure_digest=p_digest,source_version=p_source_version,declaration_id=p_declaration_id,
    artifact_id=p_artifact_id,acknowledged_flag_codes=p_acknowledged_flag_codes,published_at=now()
    where id=r.id returning * into r;
  return jsonb_build_object('kind','published','revision',to_jsonb(r));
end; $$;
revoke all on function public.publish_paid_return_revision(uuid,uuid,jsonb,text,bigint,uuid,uuid,text[],text[],integer,text) from public,anon,authenticated;
grant execute on function public.publish_paid_return_revision(uuid,uuid,jsonb,text,bigint,uuid,uuid,text[],text[],integer,text) to service_role;
