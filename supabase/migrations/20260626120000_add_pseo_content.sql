-- Programmatic-SEO content + geography for the trade/town landing pages.
--
-- These tables hold EDITORIAL + GEOGRAPHY data only — hero copy, expense bullets,
-- FAQs, regions and towns. They carry NO tax figures: the regulated trade-average
-- expense % lives in code (config/trade-rates.ts) behind its sign-off gate and is
-- never stored here.
--
-- Read server-side via the Supabase service-role key (see lib/content/store.ts),
-- which bypasses RLS. RLS is enabled with NO policies so anon/authenticated
-- clients can't read or write — server-only by design, like `leads` and `events`.
-- Unpublished rows (is_published = false) simply 404 at the route layer.

/* ── trades ──────────────────────────────────────────────────────────────── */
create table if not exists public.trades (
  id             text primary key,                 -- trade id / slug stem, e.g. 'electrician'
  display_name   text not null,                    -- lower-case noun used mid-sentence ('electrician')
  display_plural text not null,                    -- plural label ('electricians')
  hero_headline  text not null,                    -- h1; may contain a {town} token
  hero_subhead   text not null,                    -- subhead under the h1
  hero_photo_url text not null,                     -- /img/trades/<id>.jpg (real photo)
  intro_body     text,                             -- optional intro paragraph
  is_published   boolean not null default false,   -- publish gate (route 404s unless true)
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

/* ── trade_expenses (the "what you can claim" bullets) ───────────────────── */
create table if not exists public.trade_expenses (
  id          bigint generated always as identity primary key,
  trade_id    text not null references public.trades (id) on delete cascade,
  label       text not null,
  description text,
  sort_order  int  not null default 0
);

/* ── trade_faqs (trade_id null = shared across all trades) ───────────────── */
create table if not exists public.trade_faqs (
  id          bigint generated always as identity primary key,
  trade_id    text references public.trades (id) on delete cascade,  -- null = shared FAQ
  question    text not null,
  answer      text not null,
  sort_order  int  not null default 0
);

/* ── regions (source of the town-page local block) ──────────────────────── */
create table if not exists public.regions (
  id           text primary key,                   -- 'north-east'
  display_name text not null,                       -- 'the North East' (drops into a sentence)
  local_block  text,
  local_stat_1 text,
  local_stat_2 text,
  source_note  text
);

/* ── towns ───────────────────────────────────────────────────────────────── */
create table if not exists public.towns (
  id           text primary key,                   -- 'newcastle'
  display_name text not null,                        -- 'Newcastle'
  region_id    text not null references public.regions (id),
  is_priority  boolean not null default false,
  is_published boolean not null default false        -- publish gate for the town variant
);

/* ── generated_pages (registry for the out-of-scope sitemap/IndexNow layer) ─ */
create table if not exists public.generated_pages (
  id           bigint generated always as identity primary key,
  path         text not null unique,                -- '/electrician-tax-calculator' or '.../newcastle'
  trade_id     text not null references public.trades (id),
  town_id      text references public.towns (id),   -- null = canonical trade page
  is_live      boolean not null default false,
  published_at timestamptz,
  last_pinged  timestamptz,
  created_at   timestamptz not null default now()
);

/* ── RLS: enabled, no policies → server-only via service role ───────────── */
alter table public.trades          enable row level security;
alter table public.trade_expenses  enable row level security;
alter table public.trade_faqs      enable row level security;
alter table public.regions         enable row level security;
alter table public.towns           enable row level security;
alter table public.generated_pages enable row level security;

/* ── Indexes on the query paths ─────────────────────────────────────────── */
create index if not exists trade_expenses_trade_idx  on public.trade_expenses (trade_id, sort_order);
create index if not exists trade_faqs_trade_idx      on public.trade_faqs (trade_id, sort_order);
create index if not exists towns_region_idx          on public.towns (region_id);
create index if not exists generated_pages_trade_idx on public.generated_pages (trade_id);

/* ── Comments ───────────────────────────────────────────────────────────── */
comment on table public.trades is 'pSEO trade content (hero copy, photo, publish flag). No tax figures — the trade-average expense % lives in config/trade-rates.ts. Server-only: RLS on with no policies.';
comment on column public.trades.hero_headline is 'h1 copy; may contain a {town} token interpolated on town pages (stripped on the canonical page).';
comment on column public.trades.is_published is 'Publish gate: the canonical route 404s unless true. Separate from the code-side £-figure sign-off gate (config/trade-rates.ts).';
comment on table public.trade_expenses is 'Ordered "what you can claim" bullets per trade.';
comment on table public.trade_faqs is 'FAQ entries. trade_id null = shared across all trades; merged with trade-specific entries by sort_order at render.';
comment on table public.regions is 'Region copy + stats for the town-page local block.';
comment on table public.towns is 'Towns that get a /{trade}-tax-calculator/{town} variant. is_published gates the town route (alongside the trade).';
comment on table public.generated_pages is 'Registry of generated page paths for the (separate) sitemap/IndexNow layer. Not read by the page routes, which gate on trades.is_published + towns.is_published.';

/* ══════════════════════════════════════════════════════════════════════════
   SEED — one fully-filled trade (electrician) + region (north-east) + 3 towns.
   Idempotent: child rows are cleared for the seeded trade/region before insert,
   keyed rows use ON CONFLICT, so re-applying is safe.
   TODO(aaron): content review of all electrician copy, expenses and FAQs below.
   ══════════════════════════════════════════════════════════════════════════ */

-- Trade
insert into public.trades
  (id, display_name, display_plural, hero_headline, hero_subhead, hero_photo_url, intro_body, is_published)
values
  ('electrician', 'electrician', 'electricians',
   'Electricians in {town} — claim back the CIS tax you overpaid',
   'HMRC takes 20% off your pay at source, before a single tool, mile or test cert is counted. Most CIS electricians overpay — check what you''re owed in 60 seconds.',
   '/img/trades/electrician.jpg',
   'If you''re a self-employed electrician working under CIS, 20% is deducted from your labour before you see it — and before your expenses or tax-free allowance are taken into account. That''s exactly why so many electricians are owed a refund.',
   true)
on conflict (id) do update set
  display_name   = excluded.display_name,
  display_plural = excluded.display_plural,
  hero_headline  = excluded.hero_headline,
  hero_subhead   = excluded.hero_subhead,
  hero_photo_url = excluded.hero_photo_url,
  intro_body     = excluded.intro_body,
  is_published   = excluded.is_published,
  updated_at     = now();

-- Expenses (ordered) — TODO(aaron): content review.
delete from public.trade_expenses where trade_id = 'electrician';
insert into public.trade_expenses (trade_id, label, description, sort_order) values
  ('electrician', 'Van, fuel & mileage', 'Running a van between sites, or mileage if you use your own vehicle for work.', 10),
  ('electrician', 'Tools & test equipment', 'Hand tools, power tools, multimeters, testers and calibration.', 20),
  ('electrician', 'Materials you fronted', 'Cable, consumer units, accessories and parts you paid for before being reimbursed.', 30),
  ('electrician', 'Workwear & PPE', 'Boots, gloves, hi-vis, arc-rated clothing — and the cost of washing it.', 40),
  ('electrician', 'Certification & training', 'NICEIC/NAPIT scheme fees, 18th Edition, ECS card and CPD courses.', 50),
  ('electrician', 'Phone, internet & admin', 'The work share of your phone and broadband, plus accounting software.', 60),
  ('electrician', 'Use of home as office', 'A reasonable allowance for quoting, invoicing and paperwork done from home.', 70);

-- FAQs: shared (trade_id null) + electrician-specific, interleaved by sort_order.
-- TODO(aaron): content review.
delete from public.trade_faqs where trade_id = 'electrician' or trade_id is null;
insert into public.trade_faqs (trade_id, question, answer, sort_order) values
  (null, 'Am I actually owed anything?',
   'If you''re CIS-registered and self-employed, 20% was deducted from your pay before any of your expenses or your tax-free allowance were counted. That''s exactly why most subcontractors overpay. The only way to know your number is to check — it''s free.', 10),
  ('electrician', 'Do electricians usually get a refund?',
   'Very often, yes. Between tools, test gear, a van and scheme/certification fees, electricians carry real costs that come off taxable profit — so the tax actually due is usually well below the 20% withheld.', 20),
  (null, 'What does it cost?',
   'A flat fee, never a percentage of your refund. It''s no-win, no-fee: you''re only charged once your refund is confirmed, and only if it''s worth more than the fee. Checking your estimate is always free.', 30),
  (null, 'Does the money come to me?',
   'Always. The refund is paid straight into your own bank account by HMRC — we never take a cut from it. You file the claim yourself; we''re the software that prepares it.', 40),
  ('electrician', 'I work for one main contractor — does that change things?',
   'No. Whether you work for one contractor or several, CIS is deducted the same way, and you can still reclaim the tax you''ve overpaid against your real expenses.', 50),
  (null, 'Could I just do this myself?',
   'You can — you can claim a CIS refund for free directly at gov.uk. Quibo does the digging, the maths and the paperwork for you, and keeps a full backup pack in case HMRC ever asks questions.', 60);

-- Region
-- NOTE: the two local_stat_* lines below are illustrative placeholders pending
-- sourced figures + sign-off before launch. That status is tracked in source_note,
-- which is an INTERNAL audit field only: it is never selected into the app
-- (see lib/content/store.ts) and never rendered. Do not put anything user-facing,
-- or any "TODO" dev marker, in source_note.
insert into public.regions
  (id, display_name, local_block, local_stat_1, local_stat_2, source_note)
values
  ('north-east', 'the North East',
   'The North East has one of the highest concentrations of CIS subcontractors in the country, with major commercial, housing and infrastructure work running across Tyneside, Wearside and Teesside. If you''ve worked sites here under CIS, there''s a good chance tax has been over-withheld from your pay.',
   'Construction is among the largest sources of self-employment in the North East.',
   'Most CIS subcontractors can claim back up to four tax years.',
   'Internal audit note (never rendered): local stats are illustrative placeholders — replace with sourced figures before launch.')
on conflict (id) do update set
  display_name = excluded.display_name,
  local_block  = excluded.local_block,
  local_stat_1 = excluded.local_stat_1,
  local_stat_2 = excluded.local_stat_2,
  source_note  = excluded.source_note;

-- Towns (priority + published)
insert into public.towns (id, display_name, region_id, is_priority, is_published) values
  ('newcastle',     'Newcastle',     'north-east', true, true),
  ('sunderland',    'Sunderland',    'north-east', true, true),
  ('middlesbrough', 'Middlesbrough', 'north-east', true, true)
on conflict (id) do update set
  display_name = excluded.display_name,
  region_id    = excluded.region_id,
  is_priority  = excluded.is_priority,
  is_published = excluded.is_published;

-- Generated-pages registry: canonical + the three town paths.
delete from public.generated_pages where trade_id = 'electrician';
insert into public.generated_pages (path, trade_id, town_id, is_live, published_at) values
  ('/electrician-tax-calculator',               'electrician', null,            true, now()),
  ('/electrician-tax-calculator/newcastle',     'electrician', 'newcastle',     true, now()),
  ('/electrician-tax-calculator/sunderland',    'electrician', 'sunderland',    true, now()),
  ('/electrician-tax-calculator/middlesbrough', 'electrician', 'middlesbrough', true, now());
