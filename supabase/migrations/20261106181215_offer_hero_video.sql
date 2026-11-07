-- One externally hosted video shared by the £49 and £149 offer-page heroes.
create table public.offer_hero_video (
  id boolean primary key default true check (id),
  url text check (url is null or (length(url) between 1 and 2048 and url like 'https://%')),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table public.offer_hero_video enable row level security;
revoke all on public.offer_hero_video from public, anon, authenticated;
grant select, insert, update on public.offer_hero_video to service_role;

insert into public.offer_hero_video (id, url) values (true, null);

comment on table public.offer_hero_video is
  'Shared £49 and £149 offer-page hero video URL, managed by staff. Null keeps the stock-image placeholder.';

comment on column public.admin_audit_log.action is
  'Admin actions include offer_hero_video_updated for staff changes to the shared offer-page hero video, and the existing admin action vocabulary. No CHECK constraint so audited writes cannot be blocked by vocabulary drift.';
