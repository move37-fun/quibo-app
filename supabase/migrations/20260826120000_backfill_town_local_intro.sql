-- Backfill towns.local_intro for all 55 published towns.
--
-- WHY THIS IS NOT COSMETIC. The local block is otherwise sourced entirely from
-- the REGION, so with local_intro NULL the five town pages in a region differ in
-- exactly TWO strings: the town name in the <h1> and in the LocalBlock <h2>. That
-- is ~330 near-duplicates against roughly fifteen substantive pages, and the
-- quality signal lands on the whole domain rather than on the thin pages.
--
-- The alternative put forward on PR #389 was to hold 44 towns unpublished.
-- Publishing all 55 was chosen instead, with that argument in view — so this
-- backfill IS the mitigation for that decision, not a later tidy-up. It wants to
-- exist before Google crawls in volume: the indexing budget only runs for pages
-- it elects to index, and near-duplicates make that election less likely.
--
-- ⚠️ NO TOWN-LEVEL FIGURES, DELIBERATELY. Every rendered number on these pages is
-- a region-level ONS workforce-jobs figure, sourced and cited in source_note (see
-- docs/pseo-region-stats.md). No town-level construction figure has been sourced,
-- and spec §6.3 rules them out as not sourceable at this granularity without
-- inventing one. So the copy below carries NO numbers of any kind — not a job
-- count, not a percentage, not a refund figure. A fabricated town statistic on
-- six public URLs is a worse outcome than the duplicate page it would fix.
--
-- The register is durable anchors only: what a town is structurally known for and
-- will not stop being — its port, its motorway position, its commuter pull, the
-- dominant kind of work. No named developments, no scheme names, no employers:
-- those date, and each would be a claim we own on six public URLs.
--
-- Each intro also avoids re-explaining the CIS 20% deduction, because the region
-- block that says exactly that renders directly beneath it. The town intro sets
-- that up; it does not repeat it.
--
-- Idempotent: a keyed UPDATE, safe to re-apply.

update public.towns as t
set local_intro = v.local_intro
from (values
  -- North East. The region block already names Tyneside, Wearside and Teesside,
  -- so these stay off that framing and work at street level instead.
  ('newcastle',
   'Newcastle work runs from the Quayside offices and student blocks up through the west of the city, and plenty of the trades on those sites cross the river every morning to get to them. City-centre jobs mean permits, awkward access and carrying gear the last stretch yourself.'),
  ('sunderland',
   'A lot of the subcontract work in Sunderland sits along the river and out towards the coast, alongside the manufacturing plants that keep the town''s industrial units busy. It is spread-out work, and the van doing the rounds between sites is your cost, not the contractor''s.'),
  ('middlesbrough',
   'Middlesbrough sits next to the process plants and industrial estates of Teesside, so a good share of the work here is maintenance and fit-out on sites that never really stop. Shutdown work pays, but the tools, the boots and the PPE wear out faster for it.'),
  ('gateshead',
   'Gateshead keeps its own share of the work on the south bank of the Tyne, from the trading estates down to housing and refurbishment jobs across the borough. Most subbies here take work on both sides of the river, which puts the miles on before anyone gets paid.'),
  ('durham',
   'Durham is a small city with tight, protected streets, so the work leans towards refurbishment and university and hospital estates rather than big open sites. Plenty of subbies based here travel out to the bigger jobs on Tyneside and Teesside for the week.'),

  -- North West
  ('manchester',
   'Manchester has been putting up city-centre towers and apartment blocks for years, and the trades on them come in from right across Greater Manchester to do it. High-rise work means long days, difficult city-centre access and gear you buy yourself before you set foot on site.'),
  ('liverpool',
   'Liverpool work clusters around the docks and the waterfront, with housing and refurbishment schemes running through the north of the city behind it. Subbies here often carry their own tools between several contractors in a year, and the receipts pile up with them.'),
  ('preston',
   'Preston sits in the middle of Lancashire, so the work reaches out to the coast, the Ribble Valley and the motorway corridor in every direction. That is a lot of driving between sites, and the fuel and the van are on you.'),
  ('bolton',
   'Bolton has old mill buildings turning into housing and a steady run of refurbishment work across the borough. It is also close enough to Manchester that most subbies take jobs in both, which means two sets of travel and one set of records to keep.'),
  ('blackpool',
   'Blackpool''s work follows the seafront — hotels, flats and the fit-out that gets done between seasons rather than during them. Uneven work through the year makes the tools, the van and the insurance easier to overlook, but they are all still costs against what you earned.'),

  -- Yorkshire and the Humber
  ('leeds',
   'Leeds has kept its city-centre and South Bank sites busy with offices and apartment blocks, and the trades working them travel in from across West Yorkshire. Central sites mean no storage, no parking and materials carried in — all of it paid for before you are.'),
  ('sheffield',
   'Sheffield spreads over steep ground, with industrial units down in the valleys and university and hospital estates up the hill. Getting between them eats the day, and the mileage doing it is a real cost even though nothing on your statement itemises it.'),
  ('bradford',
   'Bradford has a long run of housing and refurbishment work, much of it on older stone properties that take more labour than materials. Subbies here often work across the Pennines as well, so the travel over a year comes to more than most people expect.'),
  ('hull',
   'Work in Hull clusters around the docks and the energy sites along the Humber, with plenty of subbies travelling in from the East Riding for it. The jobs are there, but the fuel and the tools come out of your own pocket first.'),
  ('york',
   'York is a conservation city, so much of the work is careful refurbishment on protected buildings with tight access and nowhere to leave a van. A lot of subbies based here drive out to Leeds or the coast for the bigger jobs.'),

  -- East Midlands
  ('nottingham',
   'Nottingham''s work runs through the city centre and the student blocks around it, with housing and industrial jobs spread across the county behind that. Between the two, most subbies here are changing sites regularly, and the tools travel with them.'),
  ('leicester',
   'Leicester is ringed by industrial estates and warehousing, with old textile mills turning into flats closer in. It is steady subcontract work, but the gear, the PPE and the drive between jobs are all bought long before the contractor pays anything out.'),
  ('derby',
   'Derby is built around engineering — rail and aerospace plants and the industrial units that supply them — so much of the work is fit-out and maintenance inside working buildings. That kind of job wants your own tools, and they wear out at your expense.'),
  ('northampton',
   'Northampton sits on the M1 with distribution sheds going up around it, which keeps a steady flow of subcontract work coming through the town. Big sheds mean long site walks, hard wear on boots and gear, and a drive in from wherever you live.'),
  ('lincoln',
   'Lincoln serves a big, thinly-spread county, so the work reaches out into the Wolds and the fens rather than sitting in one place. The driving between those jobs is real money, and none of it shows up on a CIS statement.'),

  -- West Midlands
  ('birmingham',
   'Birmingham has been rebuilding its centre for years, with high-rise and city-centre work drawing trades in from all over the West Midlands. Central sites are tight on parking and storage, so most subbies carry what they need in and take it home again.'),
  ('coventry',
   'Coventry has the car plants and their supply units on one side and a growing university estate on the other, so the work swings between industrial and institutional. Either way the tools, the travel and the safety gear are bought before the money comes in.'),
  ('wolverhampton',
   'Wolverhampton and the Black Country around it are full of small industrial units and older housing stock needing work. Jobs here tend to be shorter, which means more of them in a year, more contractors, and more paperwork to keep straight at the end of it.'),
  ('stoke-on-trent',
   'Stoke-on-Trent is a cluster of separate towns rather than one centre, so the work is scattered and the drive between jobs is part of the day. Old pottery works turning into housing sit alongside warehousing, and the trades move between both.'),
  ('telford',
   'Telford was built around its industrial estates, and the work still leans towards factory units, warehousing and the housing that has grown up around them. It is spread out along the M54, so subbies clock up mileage getting from one job to the next.'),

  -- East of England
  ('norwich',
   'Norwich is the hub for a big rural county, so subbies based here take jobs out to the coast and the Broads as well as in the city. Those are long drives before the work even starts, and nobody pays you for the driving.'),
  ('ipswich',
   'Ipswich has its waterfront regeneration and the port work along the Suffolk coast behind it, which keeps a steady run of subcontract jobs going. Between the two, most trades here are covering ground daily, and the van doing it is a cost of the job.'),
  ('peterborough',
   'Peterborough sits on the edge of the fens with distribution and logistics work built up around it, plus housing spreading outwards from the city. It is open, spread-out work, and the travel, tools and gear are all bought before the first payment lands.'),
  ('cambridge',
   'Cambridge work is dominated by laboratory and research buildings on the science parks around the city, which is specialist fit-out rather than open groundwork. Parking near those sites is difficult and expensive, and that expense sits with you alongside the tools.'),
  ('luton',
   'Luton has the airport, the warehousing along the M1 and a steady run of housing work in between. Subbies here often take jobs down into London as well, so travel is a bigger part of the week than the site hours suggest.'),

  -- London. The region block already covers congestion charges and parking, so
  -- these work the other side of the same problem: storage, deliveries, access.
  ('london',
   'Central London sites have nowhere to store anything and nowhere to leave a van, so materials arrive when they arrive and the rest you carry. Plenty of subbies here are on public transport with their tools, which is its own cost on top of the gear itself.'),
  ('croydon',
   'Croydon has more high-rise going up than most of south London, along with office buildings being converted into flats. Trades come in from across Surrey and south London for it, and that commute is time and money before the first hour on site.'),
  ('romford',
   'Romford sits on the Essex edge of London, so subbies based here take work in both directions — into the city one week, out into Essex the next. Two sets of travel, several contractors, and one tax return covering the lot.'),
  ('wembley',
   'Wembley has dense blocks of flats going up around the stadium and industrial units still working away behind them. It is north-west London, so a lot of the trades here travel in from Hertfordshire and Buckinghamshire and pay for the privilege.'),
  ('enfield',
   'Enfield keeps a working industrial belt along the Lea Valley alongside housing across the borough, which gives subbies here a mix of unit fit-out and domestic work. Moving between the two through north London traffic takes a chunk out of every day.'),

  -- South East
  ('reading',
   'Reading anchors the Thames Valley, with offices, data centres and business parks along the M4 keeping specialist trades busy. Site security and inductions eat into the day on that kind of work, and the gear you turn up with is your own.'),
  ('southampton',
   'Southampton''s work runs along the docks and the waterfront flats built behind them, with the marine trade underneath it all. Subbies here often cover the whole Solent, so the mileage between jobs is a real cost against the year.'),
  ('portsmouth',
   'Portsmouth is an island city built around the naval dockyard, which makes access tight and site security serious on a lot of the work. Getting on and off the island adds time to every job, and nobody reimburses the fuel.'),
  ('brighton',
   'Brighton''s work is seafront property, conversions and refurbishment on hilly, narrow streets where nothing gets delivered easily. Trades here carry more than they would elsewhere, and the tools take the wear for it.'),
  ('milton-keynes',
   'Milton Keynes keeps growing outwards, with housing and distribution warehousing going up alongside each other on the grid. It is spread out by design, so subbies drive between jobs even within the town, and that mileage counts.'),

  -- South West
  ('bristol',
   'Bristol''s work runs from the harbourside through the city centre and out to the housing on the edges, on steep and often narrow streets. Central jobs mean carrying gear and paying to park near them, both of which you cover before anyone covers you.'),
  ('plymouth',
   'Plymouth is built around the dockyard, so a good share of the subcontract work here is on secure sites with inductions and passes before you lift anything. It is also a long way west, which puts serious miles on anyone travelling in for it.'),
  ('exeter',
   'Exeter is the way into Devon and Cornwall, and the subbies based here take work a long way in both directions rather than staying in the city. Those are hours of driving a week, on fuel you have already paid for.'),
  ('swindon',
   'Swindon sits on the M4 with distribution work and steady housing growth around it, which keeps subcontract labour moving through the town. Plenty of trades here take jobs in Bristol or Reading too, and what they spend getting between them never shows up on a payment statement.'),
  ('bournemouth',
   'Bournemouth runs into Poole and Christchurch, so the work here is coastal housing, hotels and refurbishment spread along the shore. Getting between jobs along that stretch is slow going, and the time and the fuel both come off what you actually clear.'),

  -- Wales
  ('cardiff',
   'Cardiff has city-centre and bay work going on alongside the housing spreading north out of the city. Trades come in from the valleys for it, which is a long drive down and back either side of a full day on site.'),
  ('swansea',
   'Swansea''s work sits between the city centre and the coast, with refurbishment and housing running through both. A lot of the subbies here come down from the valleys, so the travel is built into the job whether anyone pays for it or not.'),
  ('newport',
   'Newport is on the M4 with industrial and steel-related work around it and housing filling in between. Being on that corridor means subbies here take jobs on both sides of the Severn, and the driving is a genuine cost of working.'),
  ('wrexham',
   'Wrexham has its industrial estate and a steady run of housing work across north-east Wales. It is close enough to Cheshire that plenty of subbies work across the border too, which means more contractors, more travel and more paperwork at the year end.'),
  ('bridgend',
   'Bridgend sits between the valleys and the coast with industrial parks along the motorway, so the work is a mix of unit fit-out and housing. Most subbies cover a wide patch to keep busy, and the fuel doing it is theirs, not the contractor''s.'),

  -- Northern Ireland
  ('belfast',
   'Belfast has the harbour estate and the city-centre work behind it, which between them keep a steady flow of subcontract labour going. Trades travel in from right across the north for those jobs, and the van getting them there is their own cost.'),
  ('derry',
   'Derry sits in the north-west with the border on its doorstep, so subbies here take work on both sides of it. That means long drives, more than one contractor in a year, and records to keep for all of it.'),
  ('lisburn',
   'Lisburn is close enough to Belfast that most of the trades living here work in both, with housing and commercial jobs going on locally as well. It is a short drive each way, but it is every day, and it mounts up over a tax year.'),
  ('newry',
   'Newry sits right on the border, so the subbies working here move between jobs on either side of it as the work comes up. Different sites, different contractors, and the tools and the travel are yours throughout.'),
  ('craigavon',
   'Craigavon sits between Belfast and the border, so a lot of the subbies working here are covering ground in both directions. That mileage is yours to carry, whoever you''re on site for.')
) as v(id, local_intro)
where t.id = v.id;

-- Fail closed rather than shipping a half-backfill. Every town that exists at
-- this point in the migration history is one of the 55 seeded above, so a NULL
-- here means a town id was mistyped and one page silently kept the duplicate
-- copy this migration exists to remove.
do $$
declare
  missing text;
begin
  select string_agg(id, ', ' order by id) into missing
  from public.towns
  where local_intro is null or btrim(local_intro) = '';

  if missing is not null then
    raise exception 'towns.local_intro still empty for: %', missing;
  end if;
end
$$;
