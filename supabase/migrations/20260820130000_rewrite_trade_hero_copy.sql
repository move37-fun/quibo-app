-- Rewrites the hero headline + subhead for all six trades.
--
-- WHY THESE STRINGS AND NOT config/trades.ts: lib/content/store.ts falls back to
-- the config only when Supabase is absent (local dev with no .dev.vars), so in
-- production every hero string comes from this table. Editing config/trades.ts
-- changes nothing a customer sees.
--
-- The rewrite runs against The Copywriter's Library (Will Hoekenga, Copygrad),
-- the book Rich sent on 12 Aug 2026 asking for exactly this. Three of its lessons
-- do the work here:
--
--   * Lesson 17 (E.B. White) — "prefer the specific to the general, the definite
--     to the vague, the concrete to the abstract". "Claim back the CIS tax you
--     overpaid" assumes the reader already accepts he overpaid; the new subheads
--     name the actual costs that come off first (a test cert, the fittings he
--     fronted, sand and cement, plant hire).
--   * Lesson 3 (Sugarman) — the first line's only job is to earn the second, and
--     short wins. One hook now carries all six trades, which also matches the ad
--     that brings the click.
--   * Lesson 19 (White) — "not" is allowed in antithesis propped by a positive
--     contrasting phrase ("Ask not what your country can do for you"). "That 20%
--     isn't your tax bill" is that construction, and the subhead supplies the
--     positive half.
--
-- IT ALSO FIXES A FACTUAL ERROR the old electrician subhead carried: "HMRC takes
-- 20% off your pay at source". The CONTRACTOR deducts it and passes it to HMRC.
-- The replacement wording follows gov.uk, which calls CIS deductions "advance
-- payments towards the subcontractor's tax and National Insurance", so no new tax
-- claim is introduced and no signed-off figure moves. This is the same correction
-- applied to the homepage in the preceding PR, and the reason the task exists:
-- two commenters on the July ad read a bare "20%" as an income tax rate and
-- argued about it publicly under the creative.
--
-- The "{town}" token is stripped as " in {town}" on the canonical page by
-- interpolateTown (components/pseo/interpolate.ts), so "Plumbers in {town}: that
-- 20% isn't your tax bill" reads "Plumbers: that 20% isn't your tax bill" there.
-- The colon sits immediately after the token, so no double space is left behind.
--
-- Targeted UPDATEs, not a re-seed: the seed migrations are already applied
-- everywhere and must not be edited after the fact.

update public.trades set
  hero_headline = 'Electricians in {town}: that 20% isn''t your tax bill',
  hero_subhead  = 'Your contractor takes it off before a single tool, mile or test cert is counted. Most CIS electricians have overpaid. Check what you''re owed in 60 seconds — free.',
  updated_at    = now()
where id = 'electrician';

update public.trades set
  hero_headline = 'Plumbers in {town}: that 20% isn''t your tax bill',
  hero_subhead  = 'Your contractor takes it off your labour before your van, your tools and the fittings you fronted are counted. Most plumbers have overpaid. Check yours in 60 seconds — free.',
  updated_at    = now()
where id = 'plumber';

update public.trades set
  hero_headline = 'Roofers in {town}: that 20% isn''t your tax bill',
  hero_subhead  = 'Scaffold hire, materials and fall-protection gear all come off your taxable profit first. Roofers are owed more than they think. Check yours in 60 seconds — free.',
  updated_at    = now()
where id = 'roofer';

update public.trades set
  hero_headline = 'Bricklayers in {town}: that 20% isn''t your tax bill',
  hero_subhead  = 'Your tools, your van and the sand and cement you fronted come off your profit before the tax is worked out. Check what you''re owed in 60 seconds — free.',
  updated_at    = now()
where id = 'brickie';

update public.trades set
  hero_headline = 'Groundworkers in {town}: that 20% isn''t your tax bill',
  hero_subhead  = 'Plant hire, diesel and heavy materials all come off your taxable profit first. Check what you''re owed in 60 seconds — free.',
  updated_at    = now()
where id = 'groundworker';

update public.trades set
  hero_headline = 'CIS subbies in {town}: that 20% isn''t your tax bill',
  hero_subhead  = 'Scaffolder, plasterer, window fitter — if CIS came off your labour, you''ve likely overpaid. Check what you''re owed in 60 seconds — free.',
  updated_at    = now()
where id = 'other';
