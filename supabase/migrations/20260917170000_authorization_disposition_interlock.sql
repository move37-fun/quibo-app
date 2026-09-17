-- Make the return snapshot and the editable disposition ledger mutually
-- exclusive under concurrency. A route-level presence check cannot do this:
-- two requests can both pass their reads before either write commits.

alter table public.return_authorizations
  add column if not exists disposition_revision bigint;

-- Existing snapshots predate the revision marker. Record the newest
-- disposition that existed when each was authorised so the evidence remains
-- truthful if this migration lands over non-empty tables.
-- The table's append-only trigger correctly rejects ordinary UPDATEs. This
-- migration holds the table lock while it disables that trigger solely for the
-- one-time backfill; a failure rolls the transaction back with the trigger on.
alter table public.return_authorizations
  disable trigger return_authorizations_append_only;

update public.return_authorizations as ra
set disposition_revision = coalesce((
  select max(disposition.seq)
  from public.transaction_dispositions as disposition
  where disposition.lead_id = ra.lead_id
    and disposition.decided_at <= ra.authorised_at
), 0)
where ra.disposition_revision is null;

alter table public.return_authorizations
  enable trigger return_authorizations_append_only;

alter table public.return_authorizations
  alter column disposition_revision set default 0,
  alter column disposition_revision set not null;

comment on column public.return_authorizations.disposition_revision is
  'Latest transaction_dispositions.seq included in this authorised snapshot; checked atomically when the snapshot is inserted.';

create or replace function public.tg_return_authorizations_current_dispositions()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  current_revision bigint;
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
  return new;
end;
$$;

drop trigger if exists return_authorizations_current_dispositions
  on public.return_authorizations;
create trigger return_authorizations_current_dispositions
  before insert on public.return_authorizations
  for each row
  execute function public.tg_return_authorizations_current_dispositions();

create or replace function public.tg_transaction_dispositions_before_authorization()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.lead_id::text, 9172026)
  );

  if exists (
    select 1
    from public.return_authorizations as ra
    where ra.lead_id = new.lead_id
  ) then
    raise exception 'transaction dispositions are closed after authorization'
      using errcode = '55000';
  end if;
  return new;
end;
$$;

drop trigger if exists transaction_dispositions_before_authorization
  on public.transaction_dispositions;
create trigger transaction_dispositions_before_authorization
  before insert on public.transaction_dispositions
  for each row
  execute function public.tg_transaction_dispositions_before_authorization();

revoke all on function public.tg_return_authorizations_current_dispositions()
  from public, anon, authenticated;
revoke all on function public.tg_transaction_dispositions_before_authorization()
  from public, anon, authenticated;
