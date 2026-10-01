-- PostgREST retries SQLSTATE 40001 as a transaction conflict. A document
-- revision mismatch is a customer-visible stale request, so raise the regular
-- PL/pgSQL exception instead and let the API return a prompt 409.
create or replace function public.tg_return_authorizations_current_dispositions()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  current_revision bigint;
  current_removal_revision bigint;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.lead_id::text, 9172026)
  );

  select coalesce(max(disposition.seq), 0)
    into current_revision
  from public.transaction_dispositions as disposition
  where disposition.lead_id = new.lead_id;
  if current_revision <> new.disposition_revision then
    raise exception 'return authorization disposition revision is stale'
      using errcode = '40001';
  end if;

  select count(*) into current_removal_revision
    from public.customer_document_removals
    where lead_id = new.lead_id;
  if current_removal_revision <> new.document_removal_revision then
    raise exception 'return authorization document revision is stale';
  end if;
  return new;
end;
$$;
revoke all on function public.tg_return_authorizations_current_dispositions()
  from public, anon, authenticated;
