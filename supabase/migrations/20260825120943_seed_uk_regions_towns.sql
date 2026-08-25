-- UK-wide pSEO geography: ten regions + fifty-two towns.
--
-- SCOTLAND IS DELIBERATELY ABSENT, and not merely unseeded. isSupportedTaxRegion
-- is closed (SCOTTISH_RATES_SIGNED_OFF = false), so a Scottish subbie reaching the
-- calculator is refused with no route to a human. Seeding Scottish rows — even
-- unpublished — would invite a later "just flip the boolean" that starts paying
-- for traffic we turn away. Add them only if that gate ever opens.
--
-- Every local_stat_1 below is a real, sourced figure; the citation lives in
-- source_note (internal, never rendered — see RegionContent in lib/content/types.ts).
-- Provenance for all of them: docs/pseo-region-stats.md.
--
-- Idempotent: keyed rows use ON CONFLICT, and generated_pages is fully rebuilt
-- (delete-all then re-derive), so re-applying is safe. A full rebuild rather than
-- the scoped delete the earlier seeds used, because this one derives from the
-- tables — a scoped delete would leave behind rows for anything unpublished since.

insert into public.regions
  (id, display_name, local_block, local_stat_1, local_stat_2, source_note)
values
  ('north-west', 'the North West',
   'The North West has one of the biggest construction workforces in the country, from the Manchester and Salford tower cranes to housing and civils work across Lancashire and Merseyside. Most of the subbies on those sites are CIS-registered, which means 20% comes off the labour before they see it.',
   'Construction accounts for around 237,000 jobs in the North West — about 5.9% of all jobs in the region.',
   'If you''ve overpaid, there''s a four-year time limit to claim it back — you can normally go back up to the last four tax years.',
   'local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 237,000 jobs = 5.9% of total workforce jobs in the North West; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265922/report.aspx). Retrieved 2026-08-25. local_stat_2: four-year overpayment-relief time limit (para 3, Schedule 1AB TMA 1970), per HMRC Self Assessment Claims Manual SACM12155 (https://www.gov.uk/hmrc-internal-manuals/self-assessment-claims-manual/sacm12155).'),
  ('yorkshire-humber', 'Yorkshire and the Humber',
   'From Leeds city-centre schemes to the ports and energy work around the Humber, Yorkshire keeps a steady flow of subcontract construction going. If you work under CIS, that 20% deduction is taken off your labour before any of your tools, travel or materials are counted.',
   'Construction accounts for around 192,000 jobs in Yorkshire and the Humber — about 6.7% of all jobs in the region.',
   'If you''ve overpaid, there''s a four-year time limit to claim it back — you can normally go back up to the last four tax years.',
   'local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 192,000 jobs = 6.7% of total workforce jobs in Yorkshire and The Humber; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265923/report.aspx). Retrieved 2026-08-25. local_stat_2: four-year overpayment-relief time limit (para 3, Schedule 1AB TMA 1970), per HMRC Self Assessment Claims Manual SACM12155 (https://www.gov.uk/hmrc-internal-manuals/self-assessment-claims-manual/sacm12155).'),
  ('east-midlands', 'the East Midlands',
   'The East Midlands runs on distribution sheds, housing and road work, and a lot of it is done by self-employed subbies moving between sites around Nottingham, Leicester and Derby. Under CIS, 20% is deducted at source whatever your real costs were.',
   'Construction accounts for around 175,000 jobs in the East Midlands — about 7% of all jobs in the region.',
   'If you''ve overpaid, there''s a four-year time limit to claim it back — you can normally go back up to the last four tax years.',
   'local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 175,000 jobs = 7.0% of total workforce jobs in the East Midlands; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265924/report.aspx). Retrieved 2026-08-25. local_stat_2: four-year overpayment-relief time limit (para 3, Schedule 1AB TMA 1970), per HMRC Self Assessment Claims Manual SACM12155 (https://www.gov.uk/hmrc-internal-manuals/self-assessment-claims-manual/sacm12155).'),
  ('west-midlands', 'the West Midlands',
   'Birmingham and the Black Country have been building hard for years, and the sites are full of CIS subcontractors travelling in from across the region. That travel, and the gear you buy to do the job, is exactly what the 20% deduction ignores.',
   'Construction accounts for around 159,000 jobs in the West Midlands — about 5.3% of all jobs in the region.',
   'If you''ve overpaid, there''s a four-year time limit to claim it back — you can normally go back up to the last four tax years.',
   'local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 159,000 jobs = 5.3% of total workforce jobs in the West Midlands; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265925/report.aspx). Retrieved 2026-08-25. local_stat_2: four-year overpayment-relief time limit (para 3, Schedule 1AB TMA 1970), per HMRC Self Assessment Claims Manual SACM12155 (https://www.gov.uk/hmrc-internal-manuals/self-assessment-claims-manual/sacm12155).'),
  ('east-of-england', 'the East of England',
   'The East of England mixes Cambridge lab and science work with housing across Essex, Norfolk and Suffolk, and a lot of long drives between them. Subbies working under CIS lose 20% of their labour up front, before a mile of that travel counts.',
   'Construction accounts for around 284,000 jobs in the East of England — about 8.5% of all jobs in the region, the highest share of any English region.',
   'If you''ve overpaid, there''s a four-year time limit to claim it back — you can normally go back up to the last four tax years.',
   'local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 284,000 jobs = 8.5% of total workforce jobs in the area Nomis labels "East"; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265926/report.aspx). Retrieved 2026-08-25. The "highest share of any English region" clause is a comparison across the nine English rows in this file (next highest: South East 7.3%, North East 7.0%, East Midlands 7.0%) — it is our arithmetic on the sourced figures, not a claim made by ONS. local_stat_2: four-year overpayment-relief time limit (para 3, Schedule 1AB TMA 1970), per HMRC Self Assessment Claims Manual SACM12155 (https://www.gov.uk/hmrc-internal-manuals/self-assessment-claims-manual/sacm12155).'),
  ('london', 'London',
   'London has the densest concentration of construction work in the UK, and the highest costs to go with it — congestion charges, parking, tools and travel all come out of your own pocket. CIS still takes 20% off your labour before any of that is counted.',
   'Construction accounts for around 294,000 jobs in London — about 4.5% of all jobs in the capital.',
   'If you''ve overpaid, there''s a four-year time limit to claim it back — you can normally go back up to the last four tax years.',
   'local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 294,000 jobs = 4.5% of total workforce jobs in London; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265927/report.aspx). Retrieved 2026-08-25. local_stat_2: four-year overpayment-relief time limit (para 3, Schedule 1AB TMA 1970), per HMRC Self Assessment Claims Manual SACM12155 (https://www.gov.uk/hmrc-internal-manuals/self-assessment-claims-manual/sacm12155).'),
  ('south-east', 'the South East',
   'The South East keeps a lot of subbies on the road, working between Reading, the Solent and the Sussex coast. Under CIS that 20% comes off the labour on every one of those jobs, no matter what the fuel and the gear cost you.',
   'Construction accounts for around 369,000 jobs in the South East — about 7.3% of all jobs in the region, the largest construction workforce of any English region.',
   'If you''ve overpaid, there''s a four-year time limit to claim it back — you can normally go back up to the last four tax years.',
   'local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 369,000 jobs = 7.3% of total workforce jobs in the South East; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265928/report.aspx). Retrieved 2026-08-25. The "largest of any English region" clause compares the nine English rows in this file (next largest: London 294,000, East of England 284,000) and is our arithmetic on those figures, not an ONS claim. local_stat_2: four-year overpayment-relief time limit (para 3, Schedule 1AB TMA 1970), per HMRC Self Assessment Claims Manual SACM12155 (https://www.gov.uk/hmrc-internal-manuals/self-assessment-claims-manual/sacm12155).'),
  ('south-west', 'the South West',
   'Work in the South West is spread thin, from Bristol out to Devon and Cornwall, so subbies here clock up serious mileage between sites. None of that is taken into account when 20% is deducted from your labour under CIS.',
   'Construction accounts for around 197,000 jobs in the South West — about 6.3% of all jobs in the region.',
   'If you''ve overpaid, there''s a four-year time limit to claim it back — you can normally go back up to the last four tax years.',
   'local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 197,000 jobs = 6.3% of total workforce jobs in the South West; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265929/report.aspx). Retrieved 2026-08-25. local_stat_2: four-year overpayment-relief time limit (para 3, Schedule 1AB TMA 1970), per HMRC Self Assessment Claims Manual SACM12155 (https://www.gov.uk/hmrc-internal-manuals/self-assessment-claims-manual/sacm12155).'),
  ('wales', 'Wales',
   'Wales follows the same income tax rates and bands as England and Northern Ireland, so a Welsh subbie''s CIS refund works exactly the way it does across the border. Housing, schools and road schemes from Cardiff up to Wrexham keep plenty of subcontractors busy.',
   'Construction accounts for around 85,000 jobs in Wales — about 5.8% of all jobs in the country.',
   'If you''ve overpaid, there''s a four-year time limit to claim it back — you can normally go back up to the last four tax years.',
   'local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 85,000 jobs = 5.8% of total workforce jobs in Wales; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265930/report.aspx). Retrieved 2026-08-25. local_stat_2: four-year overpayment-relief time limit (para 3, Schedule 1AB TMA 1970), per HMRC Self Assessment Claims Manual SACM12155 (https://www.gov.uk/hmrc-internal-manuals/self-assessment-claims-manual/sacm12155).'),
  ('northern-ireland', 'Northern Ireland',
   'Northern Ireland uses the same income tax rates and bands as England and Wales, so the CIS sums work the same way here. Subcontractors around Belfast and across the counties carry their own tools, van and materials just like anywhere else.',
   'Construction accounts for around 63,000 jobs in Northern Ireland — about 6.5% of all jobs there.',
   'If you''ve overpaid, there''s a four-year time limit to claim it back — you can normally go back up to the last four tax years.',
   'local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 63,000 jobs = 6.5% of total workforce jobs in Northern Ireland; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265932/report.aspx). Retrieved 2026-08-25. local_stat_2: four-year overpayment-relief time limit (para 3, Schedule 1AB TMA 1970), per HMRC Self Assessment Claims Manual SACM12155 (https://www.gov.uk/hmrc-internal-manuals/self-assessment-claims-manual/sacm12155).')
on conflict (id) do update set
  display_name = excluded.display_name,
  local_block  = excluded.local_block,
  local_stat_1 = excluded.local_stat_1,
  local_stat_2 = excluded.local_stat_2,
  source_note  = excluded.source_note;

-- Switch the pre-existing north-east row from ONS BRES employee jobs (44,000 /
-- 5.3%, set in 20260629120000_update_north_east_stats.sql) to the same ONS
-- workforce jobs measure (SIC 2007, seasonally adjusted, March 2026) used by
-- every region above. BRES employee jobs EXCLUDES the self-employed, who are
-- this product's entire audience, so it undercounts the workforce a subbie
-- actually sees on site; and publishing it next to ten workforce-jobs rows on
-- one national page set would put two incomparable numbers in front of a reader
-- as if they meant the same thing. The old 44,000/5.3% figure was not wrong —
-- it measured a different thing correctly — so this is a change of measure, not
-- a correction. A targeted UPDATE rather than folding north-east into the INSERT
-- above: the INSERT's ON CONFLICT would also overwrite local_block, and this
-- migration does not have (and must not invent) new north-east local_block prose.
update public.regions set
  local_stat_1 = 'Construction accounts for around 86,000 jobs in the North East — about 7% of all jobs in the region.',
  local_stat_2 = 'If you''ve overpaid, there''s a four-year time limit to claim it back — you can normally go back up to the last four tax years.',
  source_note  = 'local_stat_1: ONS workforce jobs by industry section (SIC 2007), seasonally adjusted, March 2026 — Section F Construction 86,000 jobs = 7.0% of total workforce jobs in the North East; via Nomis labour market profile (https://www.nomisweb.co.uk/reports/lmp/gor/2013265921/report.aspx). Retrieved 2026-08-25. local_stat_2: four-year overpayment-relief time limit (para 3, Schedule 1AB TMA 1970), per HMRC Self Assessment Claims Manual SACM12155 (https://www.gov.uk/hmrc-internal-manuals/self-assessment-claims-manual/sacm12155).'
where id = 'north-east';

-- Two new North East towns, plus fifty across the ten new regions.
-- (newcastle, sunderland, middlesbrough already exist.)
insert into public.towns (id, display_name, region_id, is_priority, is_published)
values
  -- North East (newcastle, sunderland, middlesbrough already exist)
  ('gateshead',      'Gateshead',      'north-east',       false, true),
  ('durham',         'Durham',         'north-east',       false, true),
  -- North West
  ('manchester',     'Manchester',     'north-west',       true,  true),
  ('liverpool',      'Liverpool',      'north-west',       false, true),
  ('preston',        'Preston',        'north-west',       false, true),
  ('bolton',         'Bolton',         'north-west',       false, true),
  ('blackpool',      'Blackpool',      'north-west',       false, true),
  -- Yorkshire and the Humber
  ('leeds',          'Leeds',          'yorkshire-humber', true,  true),
  ('sheffield',      'Sheffield',      'yorkshire-humber', false, true),
  ('bradford',       'Bradford',       'yorkshire-humber', false, true),
  ('hull',           'Hull',           'yorkshire-humber', false, true),
  ('york',           'York',           'yorkshire-humber', false, true),
  -- East Midlands
  ('nottingham',     'Nottingham',     'east-midlands',    true,  true),
  ('leicester',      'Leicester',      'east-midlands',    false, true),
  ('derby',          'Derby',          'east-midlands',    false, true),
  ('northampton',    'Northampton',    'east-midlands',    false, true),
  ('lincoln',        'Lincoln',        'east-midlands',    false, true),
  -- West Midlands
  ('birmingham',     'Birmingham',     'west-midlands',    true,  true),
  ('coventry',       'Coventry',       'west-midlands',    false, true),
  ('wolverhampton',  'Wolverhampton',  'west-midlands',    false, true),
  ('stoke-on-trent', 'Stoke-on-Trent', 'west-midlands',    false, true),
  ('telford',        'Telford',        'west-midlands',    false, true),
  -- East of England
  ('norwich',        'Norwich',        'east-of-england',  true,  true),
  ('ipswich',        'Ipswich',        'east-of-england',  false, true),
  ('peterborough',   'Peterborough',   'east-of-england',  false, true),
  ('cambridge',      'Cambridge',      'east-of-england',  false, true),
  ('luton',          'Luton',          'east-of-england',  false, true),
  -- London
  ('london',         'London',         'london',           true,  true),
  ('croydon',        'Croydon',        'london',           false, true),
  ('romford',        'Romford',        'london',           false, true),
  ('wembley',        'Wembley',        'london',           false, true),
  ('enfield',        'Enfield',        'london',           false, true),
  -- South East
  ('reading',        'Reading',        'south-east',       true,  true),
  ('southampton',    'Southampton',    'south-east',       false, true),
  ('portsmouth',     'Portsmouth',     'south-east',       false, true),
  ('brighton',       'Brighton',       'south-east',       false, true),
  ('milton-keynes',  'Milton Keynes',  'south-east',       false, true),
  -- South West
  ('bristol',        'Bristol',        'south-west',       true,  true),
  ('plymouth',       'Plymouth',       'south-west',       false, true),
  ('exeter',         'Exeter',         'south-west',       false, true),
  ('swindon',        'Swindon',        'south-west',       false, true),
  ('bournemouth',    'Bournemouth',    'south-west',       false, true),
  -- Wales
  ('cardiff',        'Cardiff',        'wales',            true,  true),
  ('swansea',        'Swansea',        'wales',            false, true),
  ('newport',        'Newport',        'wales',            false, true),
  ('wrexham',        'Wrexham',        'wales',            false, true),
  ('bridgend',       'Bridgend',       'wales',            false, true),
  -- Northern Ireland
  ('belfast',        'Belfast',        'northern-ireland', true,  true),
  ('derry',          'Derry',          'northern-ireland', false, true),
  ('lisburn',        'Lisburn',        'northern-ireland', false, true),
  ('newry',          'Newry',          'northern-ireland', false, true),
  ('craigavon',      'Craigavon',      'northern-ireland', false, true)
on conflict (id) do update set
  display_name = excluded.display_name,
  region_id    = excluded.region_id,
  is_priority  = excluded.is_priority,
  is_published = excluded.is_published;

-- Make the North East match every other region: exactly one lead city.
-- The original seed (20260626120000) marked all three of its towns as priority,
-- so raising newcastle alone was a no-op that left three set — which sorts
-- Middlesbrough ahead of Newcastle in listPublishedTowns' region → priority →
-- name ordering. Set the whole region explicitly so the outcome does not depend
-- on what an earlier migration happened to leave behind.
update public.towns
   set is_priority = (id = 'newcastle')
 where region_id = 'north-east';

-- Rebuild the whole ledger from what is actually published: one canonical row per
-- trade (town_id null) plus one row per trade × town. Derived from the tables, not
-- a hardcoded list, so it cannot disagree with them.
--
-- This is a LEDGER for a future IndexNow ping job, NOT the sitemap's source of
-- truth — the sitemap derives from is_published directly (lib/content/sitemap.ts).
delete from public.generated_pages;
insert into public.generated_pages (path, trade_id, town_id, is_live, published_at)
select
  '/' || t.id || '-tax-calculator' ||
    case when tn.id is null then '' else '/' || tn.id end as path,
  t.id,
  tn.id,
  true,
  now()
from public.trades t
cross join (
  select id from public.towns where is_published
  union all
  select null::text
) as tn(id)
where t.is_published;
