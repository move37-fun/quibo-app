-- One externally hosted walkthrough. The boolean key prevents a video catalogue.
create table public.journey_video (
  id boolean primary key default true check (id),
  url text not null check (length(url) between 1 and 2048 and url like 'https://%'),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table public.journey_video enable row level security;
revoke all on public.journey_video from public, anon, authenticated;
grant select, insert, update on public.journey_video to service_role;

insert into public.journey_video (id, url)
values (true, 'https://youtu.be/4TYv2PhG89A');

comment on table public.journey_video is
  'Single public walkthrough URL, edited by staff through the service-role API. Video files remain externally hosted.';
