-- Admin dashboard: user profiles (identity + role), mirroring auth.users.
--
-- One profiles table serves both admins and (future) end users, so role-routing
-- and a later "impersonate user" feature have a single subject. RLS is ENABLED
-- with NO policies — identical to every other table in this schema: the row is
-- reachable only through the service-role client on the server, and the role is
-- read there (never trusted from a client claim, never via an RLS policy).

-- Idempotent: the objects may already exist on an environment where a prior run
-- (or a manual apply) created them, so guard every create. This lets `db push`
-- succeed whether the schema is fresh (live) or already present (test).
do $$
begin
  if not exists (select 1 from pg_type where typname = 'app_role') then
    create type public.app_role as enum ('admin', 'user');
  end if;
end
$$;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  role public.app_role not null default 'user',
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.profiles is
  'Authenticated-user profiles for the admin dashboard. id FK -> auth.users. '
  'Server-only: RLS on with no policies; role is read via the service role, '
  'never from a client-trusted claim. Role routing: admin -> /admin, else -> /dashboard.';

alter table public.profiles enable row level security;

-- Deny-by-default: no policies, and revoke the implicit PostgREST grants so the
-- anon/authenticated roles cannot reach it at all.
revoke all on table public.profiles from anon, authenticated;

-- Auto-provision a profile row whenever an auth user is created (default role
-- 'user'). Admins are elevated afterwards by the seed/invite path. SECURITY
-- DEFINER with a pinned search_path so it can write public.profiles safely.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep updated_at current on any row change. Pinned empty search_path (only uses
-- now(), from pg_catalog) so it isn't flagged as search_path-mutable.
create or replace function public.tg_profiles_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.tg_profiles_updated_at();

-- These run only as triggers — nobody should call them over the REST API. Revoke
-- EXECUTE from the API roles (handle_new_user is SECURITY DEFINER, so this matters).
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.tg_profiles_updated_at() from public, anon, authenticated;
