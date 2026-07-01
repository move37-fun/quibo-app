-- Seed + publish the remaining five trades (plumber, roofer, brickie,
-- groundworker, other) so every trade in config/trades.ts has Supabase content
-- and the home-page links resolve instead of 404ing.
--
-- Editorial content only — no tax figures (trade-average % stays in code behind
-- the config/trade-rates.ts sign-off gate). Shared FAQs (trade_id null) already
-- exist from the previous migration and apply to these trades too.
-- Idempotent: trades upsert; child rows are cleared per trade before insert.
-- TODO(aaron): content review of all copy, expenses and FAQs below.

/* ── trades ──────────────────────────────────────────────────────────────── */
insert into public.trades
  (id, display_name, display_plural, hero_headline, hero_subhead, hero_photo_url, intro_body, is_published)
values
  ('plumber', 'plumber', 'plumbers',
   'Plumbers in {town} — claim back the CIS tax you overpaid',
   'Most subcontractor plumbers overpay through CIS. Check your conservative estimate in 60 seconds — free.',
   '/img/trades/plumber.jpg',
   'If you''re a self-employed plumber under CIS, 20% is taken off your labour before your tools, van, parts or tax-free allowance are counted. That''s why so many plumbers are owed money back.',
   true),
  ('roofer', 'roofer', 'roofers',
   'Roofers in {town} — your CIS tax refund, estimated free',
   'High tools, access and travel costs mean roofers are often owed more than they think. Check yours in 60 seconds.',
   '/img/trades/roofer.jpg',
   'Roofing carries heavy costs — access equipment, materials, safety gear — that all come off your taxable profit. Under CIS, 20% is withheld before any of that is counted, so a refund is common.',
   true),
  ('brickie', 'bricklayer', 'bricklayers',
   'Bricklayers in {town} — see your CIS refund estimate',
   'If you''re CIS-registered and self-employed, you''ve likely overpaid. Find out by how much — free, in about a minute.',
   '/img/trades/brickie.jpg',
   'As a self-employed bricklayer under CIS, 20% comes off your labour before your tools, materials and allowance are taken into account — which is exactly why most are owed a refund.',
   true),
  ('groundworker', 'groundworker', 'groundworkers',
   'Groundworkers in {town} — how big is your CIS refund?',
   'Heavy plant, travel and gear add up. Get a conservative, no-jargon estimate in 60 seconds.',
   '/img/trades/groundworker.jpg',
   'Groundwork means real costs — plant hire, materials, fuel and safety kit — all deductible against profit. CIS withholds 20% before any of it counts, so refunds are common.',
   true),
  ('other', 'subcontractor', 'any other trade',
   'CIS subcontractors in {town} — how much tax are you owed back?',
   'Window fitter, scaffolder, plasterer — whatever you do, if CIS came off your pay you''ve likely overpaid. Check free in 60 seconds.',
   '/img/trades/other.jpg',
   'Whatever your trade, if you''re self-employed and CIS-registered, 20% is deducted from your labour before your expenses or tax-free allowance are counted — so a refund is common across every trade.',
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

/* ── trade_expenses ──────────────────────────────────────────────────────── */
delete from public.trade_expenses
  where trade_id in ('plumber', 'roofer', 'brickie', 'groundworker', 'other');
insert into public.trade_expenses (trade_id, label, description, sort_order) values
  -- plumber
  ('plumber', 'Van, fuel & mileage', 'Running a van between jobs, or mileage if you use your own vehicle for work.', 10),
  ('plumber', 'Tools & equipment', 'Wrenches, pipe cutters, pressure testers and power tools.', 20),
  ('plumber', 'Materials you fronted', 'Pipe, fittings, boiler parts and fixtures you paid for before being reimbursed.', 30),
  ('plumber', 'Workwear & PPE', 'Boots, gloves, knee pads and overalls — and the cost of washing them.', 40),
  ('plumber', 'Certification & training', 'Gas Safe registration, water-regs and CPD courses.', 50),
  ('plumber', 'Phone, internet & admin', 'The work share of your phone and broadband, plus accounting software.', 60),
  ('plumber', 'Use of home as office', 'A reasonable allowance for quoting, invoicing and paperwork done from home.', 70),
  -- roofer
  ('roofer', 'Van, fuel & mileage', 'Running a van between sites, or mileage in your own vehicle.', 10),
  ('roofer', 'Tools & equipment', 'Nail guns, ladders, harnesses and hand tools.', 20),
  ('roofer', 'Materials you fronted', 'Felt, battens, tiles, lead and fixings you paid for up front.', 30),
  ('roofer', 'Scaffold & access hire', 'Scaffolding, towers and access equipment you hired for a job.', 40),
  ('roofer', 'Workwear & PPE', 'Boots, gloves, hi-vis and fall-protection gear.', 50),
  ('roofer', 'Training & cards', 'CSCS, working-at-height and asbestos-awareness training.', 60),
  ('roofer', 'Phone, internet & admin', 'The work share of your phone and broadband, plus accounting software.', 70),
  -- brickie
  ('brickie', 'Van, fuel & mileage', 'Running a van between sites, or mileage in your own vehicle.', 10),
  ('brickie', 'Tools & equipment', 'Trowels, levels, mixers and hand tools.', 20),
  ('brickie', 'Materials you fronted', 'Sand, cement, blocks and sundries you paid for before reimbursement.', 30),
  ('brickie', 'Workwear & PPE', 'Boots, gloves, hi-vis and the cost of washing workwear.', 40),
  ('brickie', 'Training & cards', 'CSCS card and NVQ assessment costs.', 50),
  ('brickie', 'Phone, internet & admin', 'The work share of your phone and broadband, plus accounting software.', 60),
  ('brickie', 'Use of home as office', 'A reasonable allowance for quoting, invoicing and paperwork done from home.', 70),
  -- groundworker
  ('groundworker', 'Van, fuel & mileage', 'Running a van between sites, or mileage in your own vehicle.', 10),
  ('groundworker', 'Plant & tool hire', 'Excavators, compactors, breakers and other plant you hired.', 20),
  ('groundworker', 'Materials you fronted', 'Aggregate, pipe, concrete and sundries you paid for up front.', 30),
  ('groundworker', 'Workwear & PPE', 'Boots, gloves, hi-vis and wet-weather gear.', 40),
  ('groundworker', 'Training & cards', 'CPCS/NPORS plant tickets and CSCS card.', 50),
  ('groundworker', 'Phone, internet & admin', 'The work share of your phone and broadband, plus accounting software.', 60),
  ('groundworker', 'Use of home as office', 'A reasonable allowance for quoting, invoicing and paperwork done from home.', 70),
  -- other
  ('other', 'Van, fuel & mileage', 'Running a van for work, or mileage if you use your own vehicle.', 10),
  ('other', 'Tools & equipment', 'The tools and equipment you buy and maintain for the job.', 20),
  ('other', 'Materials you fronted', 'Any materials or parts you paid for before being reimbursed.', 30),
  ('other', 'Workwear & PPE', 'Boots, gloves, hi-vis and the cost of washing workwear.', 40),
  ('other', 'Training, cards & certification', 'Scheme membership, cards and the courses your trade requires.', 50),
  ('other', 'Phone, internet & admin', 'The work share of your phone and broadband, plus accounting software.', 60),
  ('other', 'Use of home as office', 'A reasonable allowance for quoting, invoicing and paperwork done from home.', 70);

/* ── trade_faqs (trade-specific; shared FAQs already exist) ──────────────── */
delete from public.trade_faqs
  where trade_id in ('plumber', 'roofer', 'brickie', 'groundworker', 'other');
insert into public.trade_faqs (trade_id, question, answer, sort_order) values
  ('plumber', 'Do plumbers usually get a refund?',
   'Very often. Between tools, a van, parts you front and Gas Safe registration, plumbers carry real costs that come off taxable profit — so the tax actually due is usually well below the 20% withheld.', 20),
  ('plumber', 'I''m Gas Safe registered — does that affect my claim?',
   'Only in your favour. Registration and scheme fees are allowable costs, alongside your tools, van and materials, so they reduce the tax you owe and can increase your refund.', 50),
  ('roofer', 'Do roofers usually get a refund?',
   'Very often. Access equipment, materials and safety gear add up fast, and all of it comes off taxable profit — so the tax actually due is usually well below the 20% withheld.', 20),
  ('roofer', 'Can I claim scaffold or access hire?',
   'Yes — if you paid for scaffolding, towers or other access equipment to do the work, that''s an allowable cost that reduces your taxable profit.', 50),
  ('brickie', 'Do bricklayers usually get a refund?',
   'Very often. Tools, a van and the materials you front all come off taxable profit, so the tax actually due is usually well below the 20% deducted under CIS.', 20),
  ('brickie', 'I buy my own sand and cement — can I claim that?',
   'Yes. Materials you paid for out of your own pocket for a job are allowable costs and reduce the tax you owe.', 50),
  ('groundworker', 'Do groundworkers usually get a refund?',
   'Very often. Plant hire, heavy materials, fuel and safety kit are all deductible against profit, so the tax actually due is usually well below the 20% withheld.', 20),
  ('groundworker', 'Can I claim plant or excavator hire?',
   'Yes — if you hired and paid for plant such as an excavator or compactor for the work, that''s an allowable cost that reduces your taxable profit.', 50),
  ('other', 'My trade isn''t listed — can I still claim?',
   'Yes. CIS works the same whatever your trade — if 20% was deducted from your labour, you can reclaim the tax you''ve overpaid against your real expenses.', 20),
  ('other', 'What if I do a mix of different jobs?',
   'That''s fine. We work from what you were actually paid and the real costs of doing the work, not from your job title — so a mixed trade is no problem.', 50);

/* ── generated_pages: canonical + 3 town paths per trade ────────────────── */
-- The town list includes a NULL entry so each trade gets its canonical (town_id
-- null) row as well as one row per town.
delete from public.generated_pages
  where trade_id in ('plumber', 'roofer', 'brickie', 'groundworker', 'other');
insert into public.generated_pages (path, trade_id, town_id, is_live, published_at)
select
  '/' || t.id || '-tax-calculator' ||
    case when tn.id is null then '' else '/' || tn.id end as path,
  t.id as trade_id,
  tn.id as town_id,
  true as is_live,
  now() as published_at
from (values ('plumber'), ('roofer'), ('brickie'), ('groundworker'), ('other')) as t(id)
cross join (values ('newcastle'), ('sunderland'), ('middlesbrough'), (null::text)) as tn(id);
