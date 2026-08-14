-- The mileage-vs-actuals method lock.
--
-- KEYED ON profile_id, NOT lead_id. A new tax year means a new lead row, so
-- keying on the case is exactly how a subbie silently switches methods across
-- two returns we filed. Append-only for the same reason as the answers: a
-- changed method is a material event, not a correction to overwrite.

create table if not exists public.expense_method_locks (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null,
  method text not null check (method in ('mileage', 'actuals')),
  first_tax_year text not null,
  chosen_at timestamptz not null default now()
);

create index if not exists expense_method_locks_profile_id_idx
  on public.expense_method_locks (profile_id, chosen_at);

alter table public.expense_method_locks enable row level security;
revoke all on public.expense_method_locks from anon, authenticated;

create or replace function public.tg_expense_method_locks_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'expense_method_locks is append-only (attempted %)', tg_op;
end;
$$;

drop trigger if exists expense_method_locks_append_only on public.expense_method_locks;
create trigger expense_method_locks_append_only
  before update or delete on public.expense_method_locks
  for each statement execute function public.tg_expense_method_locks_append_only();

revoke all on function public.tg_expense_method_locks_append_only() from public, anon, authenticated;

comment on table public.expense_method_locks is
  'Append-only mileage-vs-actuals choice, keyed on the PERSON so it carries across tax years.';
