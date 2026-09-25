-- Account identity survives repeat uploads. Batches remain separate processing units.
create table public.statement_accounts (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  family text not null check (family in ('bank', 'credit_card')),
  label text not null,
  created_at timestamptz not null default now(),
  unique (id, lead_id)
);
create index statement_accounts_lead_id_idx on public.statement_accounts(lead_id);
alter table public.statement_accounts enable row level security;
revoke all on public.statement_accounts from public, anon, authenticated;
grant all on public.statement_accounts to service_role;

-- Two references also preserve older batches containing both bank and card files.
alter table public.bank_statement_uploads
  add column bank_account_id uuid,
  add column card_account_id uuid,
  add constraint bank_statement_uploads_bank_account_fkey
    foreign key (bank_account_id, lead_id) references public.statement_accounts(id, lead_id),
  add constraint bank_statement_uploads_card_account_fkey
    foreign key (card_account_id, lead_id) references public.statement_accounts(id, lead_id);
create index bank_statement_uploads_bank_account_idx on public.bank_statement_uploads(bank_account_id, lead_id);
create index bank_statement_uploads_card_account_idx on public.bank_statement_uploads(card_account_id, lead_id);

-- Preserve existing labeled groups. Never infer an account for an unlabeled batch.
do $$
declare
  batch record;
  source_family text;
  account_key uuid;
  account_name text;
begin
  for batch in select * from public.bank_statement_uploads where lead_id is not null order by uploaded_at, id loop
    for source_family in
      select distinct coalesce(file->>'sourceType', 'bank')
      from jsonb_array_elements(batch.files) file
    loop
      if source_family not in ('bank', 'credit_card') then continue; end if;
      account_key := null;
      account_name := nullif(btrim(batch.account_label), '');
      if account_name is not null then
        select id into account_key from public.statement_accounts
          where lead_id = batch.lead_id and family = source_family
          and lower(label) = lower(account_name) limit 1;
      end if;
      if account_key is null then
        account_key := gen_random_uuid();
        if account_name is null then
          account_name := 'Unlabelled ' || case when source_family = 'bank' then 'bank' else 'card' end
            || ' upload ' || (select count(*) + 1 from public.statement_accounts where lead_id = batch.lead_id and family = source_family);
        end if;
        insert into public.statement_accounts(id, lead_id, family, label)
          values (account_key, batch.lead_id, source_family, account_name);
      end if;
      if source_family = 'bank' then
        update public.bank_statement_uploads set bank_account_id = account_key where id = batch.id;
      else
        update public.bank_statement_uploads set card_account_id = account_key where id = batch.id;
      end if;
    end loop;
  end loop;
end $$;

-- Called only after proving token ownership. Serialize numbering across tabs.
-- The client supplies a fresh UUID for a new account so a failed upload can retry
-- against that same account; knowing another account's UUID never grants access.
create function public.resolve_statement_account(
  p_lead_id uuid, p_family text, p_account_id uuid, p_new_account_id uuid
) returns table(id uuid, label text)
language plpgsql security definer set search_path = public
as $$
declare
  candidate uuid;
  account_name text;
  account_number integer := 1;
begin
  if p_family not in ('bank', 'credit_card') or
    (p_account_id is null) = (p_new_account_id is null) then
    raise exception 'Invalid account selection';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_lead_id::text, 0));
  candidate := coalesce(p_account_id, p_new_account_id);
  if exists (select 1 from public.statement_accounts a where a.id = candidate) then
    return query select a.id, a.label from public.statement_accounts a
      where a.id = candidate and a.lead_id = p_lead_id and a.family = p_family;
    if not found then raise exception 'Invalid account selection'; end if;
    return;
  end if;
  if p_account_id is not null then raise exception 'Invalid account selection'; end if;
  loop
    account_name := case when p_family = 'bank' then 'Bank account ' else 'Credit card ' end || account_number;
    exit when not exists (select 1 from public.statement_accounts a
      where a.lead_id = p_lead_id and a.family = p_family and lower(a.label) = lower(account_name));
    account_number := account_number + 1;
  end loop;
  insert into public.statement_accounts(id, lead_id, family, label)
    values (candidate, p_lead_id, p_family, account_name);
  return query select candidate, account_name;
end $$;
revoke all on function public.resolve_statement_account(uuid, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.resolve_statement_account(uuid, text, uuid, uuid) to service_role;
