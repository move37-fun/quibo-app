-- Rendering identities survive the 30-day object/artifact cleanup. No artifact FK.
create table public.prepared_return_rendering_profiles (
  artifact_id uuid primary key,
  lead_id uuid not null,
  figure_digest text not null check (figure_digest ~ '^[0-9a-f]{64}$'),
  profile_id text not null check (profile_id in ('legacy-v1', 'gotenberg-v1')),
  created_at timestamptz not null default now()
);
create index prepared_return_rendering_profiles_lead_idx
  on public.prepared_return_rendering_profiles(lead_id);
alter table public.prepared_return_rendering_profiles enable row level security;
revoke all on public.prepared_return_rendering_profiles from public, anon, authenticated;
grant select, insert, delete on public.prepared_return_rendering_profiles to service_role;

create function public.reject_rendering_profile_update() returns trigger
language plpgsql set search_path = public as $$
begin raise exception 'rendering_profile_immutable'; end;
$$;
create trigger rendering_profile_immutable before update on public.prepared_return_rendering_profiles
for each row execute function public.reject_rendering_profile_update();
revoke all on function public.reject_rendering_profile_update() from public, anon, authenticated;

-- Upload precedes this atomic transaction. A failure leaves neither usable metadata row.
create function public.stage_prepared_return_with_profile(
 p_id uuid, p_lead_id uuid, p_figure_digest text, p_replaces_artifact_id uuid,
 p_object_path text, p_content_sha256 text, p_expires_at timestamptz, p_profile_id text
) returns uuid language plpgsql security definer set search_path = public as $$
declare original public.prepared_return_rendering_profiles;
begin
 if p_replaces_artifact_id is not null then
   select * into original from public.prepared_return_rendering_profiles where artifact_id = p_replaces_artifact_id;
   if found then
     if original.lead_id <> p_lead_id or original.figure_digest <> p_figure_digest or original.profile_id <> p_profile_id then
       raise exception 'rendering_profile_mismatch';
     end if;
   elsif p_profile_id <> 'legacy-v1' then raise exception 'rendering_profile_missing';
   end if;
 end if;
 insert into public.prepared_return_artifacts(id,lead_id,figure_digest,replaces_artifact_id,object_path,content_sha256,expires_at)
 values(p_id,p_lead_id,p_figure_digest,p_replaces_artifact_id,p_object_path,p_content_sha256,p_expires_at);
 insert into public.prepared_return_rendering_profiles(artifact_id,lead_id,figure_digest,profile_id)
 values(p_id,p_lead_id,p_figure_digest,p_profile_id);
 return p_id;
end;
$$;
revoke all on function public.stage_prepared_return_with_profile(uuid,uuid,text,uuid,text,text,timestamptz,text) from public, anon, authenticated;
grant execute on function public.stage_prepared_return_with_profile(uuid,uuid,text,uuid,text,text,timestamptz,text) to service_role;
