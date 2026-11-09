create table public.offer_hero_videos (
  offer text primary key check (offer in ('upfront_49', 'when_ready_99', 'guided_149')),
  url text check (url is null or (length(url) between 1 and 2048 and url like 'https://%')),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table public.offer_hero_videos enable row level security;
revoke all on public.offer_hero_videos from public, anon, authenticated;
grant select, insert, update on public.offer_hero_videos to service_role;

insert into public.offer_hero_videos (offer, url)
select offer, old.url
from (values ('upfront_49'), ('guided_149')) as offers(offer)
cross join public.offer_hero_video as old
where old.id = true;

insert into public.offer_hero_videos (offer, url) values ('when_ready_99', null);
