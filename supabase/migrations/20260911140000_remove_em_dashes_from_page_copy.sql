-- Remove em dashes from the page copy that lives in the database.
--
-- The repo-side copy was repunctuated in the same change, but trade page prose
-- is served from these tables rather than from config/trades.ts, so a code-only
-- change would leave every published trade page still showing em dashes.
--
-- WHY A FORWARD MIGRATION rather than editing the seeds: this copy was written
-- by 20260626120000_add_pseo_content, 20260626130000_seed_remaining_trades,
-- 20260820120000_fix_shared_cost_faq_promise and
-- 20260820130000_rewrite_trade_hero_copy, all long applied. Editing an applied
-- migration rewrites history that quibo-test and quibo-live have already run.
--
-- Every statement is guarded on the column still containing an em dash, so this
-- is idempotent and cannot overwrite a row someone has since edited by hand: if
-- the dash is gone, the row is left exactly as it is.

-- trades.hero_subhead: all six end "... in 60 seconds — free."
update trades set hero_subhead = 'Your tools, your van and the sand and cement you fronted come off your profit before the tax is worked out. Check what you''re owed in 60 seconds, free.'
  where id = 'brickie' and hero_subhead like '%—%';
update trades set hero_subhead = 'Your contractor takes it off before a single tool, mile or test cert is counted. Most CIS electricians have overpaid. Check what you''re owed in 60 seconds, free.'
  where id = 'electrician' and hero_subhead like '%—%';
update trades set hero_subhead = 'Plant hire, diesel and heavy materials all come off your taxable profit first. Check what you''re owed in 60 seconds, free.'
  where id = 'groundworker' and hero_subhead like '%—%';
-- Two dashes here: the trade list takes a colon, matching config/trades.ts.
update trades set hero_subhead = 'Scaffolder, plasterer, window fitter: if CIS came off your labour, you''ve likely overpaid. Check what you''re owed in 60 seconds, free.'
  where id = 'other' and hero_subhead like '%—%';
update trades set hero_subhead = 'Your contractor takes it off your labour before your van, your tools and the fittings you fronted are counted. Most plumbers have overpaid. Check yours in 60 seconds, free.'
  where id = 'plumber' and hero_subhead like '%—%';
update trades set hero_subhead = 'Scaffold hire, materials and fall-protection gear all come off your taxable profit first. Roofers are owed more than they think. Check yours in 60 seconds, free.'
  where id = 'roofer' and hero_subhead like '%—%';

-- trades.intro_body
update trades set intro_body = 'As a self-employed bricklayer under CIS, 20% comes off your labour before your tools, materials and allowance are taken into account, which is exactly why most are owed a refund.'
  where id = 'brickie' and intro_body like '%—%';
update trades set intro_body = 'If you''re a self-employed electrician working under CIS, 20% is deducted from your labour before you see it, and before your expenses or tax-free allowance are taken into account. That''s exactly why so many electricians are owed a refund.'
  where id = 'electrician' and intro_body like '%—%';
-- Paired dashes around a list become parentheses, not two commas: the list
-- already contains commas, so commas would lose where the aside ends.
update trades set intro_body = 'Groundwork means real costs (plant hire, materials, fuel and safety kit), all deductible against profit. CIS withholds 20% before any of it counts, so refunds are common.'
  where id = 'groundworker' and intro_body like '%—%';
update trades set intro_body = 'Whatever your trade, if you''re self-employed and CIS-registered, 20% is deducted from your labour before your expenses or tax-free allowance are counted, so a refund is common across every trade.'
  where id = 'other' and intro_body like '%—%';
update trades set intro_body = 'Roofing carries heavy costs (access equipment, materials, safety gear) that all come off your taxable profit. Under CIS, 20% is withheld before any of that is counted, so a refund is common.'
  where id = 'roofer' and intro_body like '%—%';

-- trade_expenses.description
update trade_expenses set description = 'Boots, gloves, hi-vis, arc-rated clothing, and the cost of washing it.'
  where id = 4 and description like '%—%';
update trade_expenses set description = 'Boots, gloves, knee pads and overalls, and the cost of washing them.'
  where id = 11 and description like '%—%';

-- trade_faqs.answer. Rows 1, 3, 4 and 6 are the same copy as the homepage FAQ
-- in app/page.tsx and are repunctuated identically, so the two cannot drift.
update trade_faqs set answer = 'If you''re CIS-registered and self-employed, 20% was deducted from your pay before any of your expenses or your tax-free allowance were counted. That''s exactly why most subcontractors overpay. The only way to know your number is to check. It''s free.'
  where id = 1 and answer like '%—%';
update trade_faqs set answer = 'Very often, yes. Between tools, test gear, a van and scheme/certification fees, electricians carry real costs that come off taxable profit, so the tax actually due is usually well below the 20% withheld.'
  where id = 2 and answer like '%—%';
update trade_faqs set answer = 'A fixed fee, never a percentage of your refund: £49 if the claim we prepare comes to under £999, £99 at £999 or more. We charge when we hand you the finished return, and you can cancel for a full refund any time before you download it. Checking your estimate is free.'
  where id = 3 and answer like '%—%';
update trade_faqs set answer = 'Always. The refund is paid straight into your own bank account by HMRC. We never take a cut from it. You file the claim yourself; we''re the software that prepares it.'
  where id = 4 and answer like '%—%';
-- "You can — you can claim..." repeated itself once the dash went, so this
-- opens with the affirmative instead. Matches app/page.tsx.
update trade_faqs set answer = 'Yes, you can claim a CIS refund for free directly at gov.uk. Quibo does the digging, the maths and the paperwork for you, and keeps a full backup pack in case HMRC ever asks questions.'
  where id = 6 and answer like '%—%';
update trade_faqs set answer = 'Very often. Between tools, a van, parts you front and Gas Safe registration, plumbers carry real costs that come off taxable profit, so the tax actually due is usually well below the 20% withheld.'
  where id = 7 and answer like '%—%';
update trade_faqs set answer = 'Very often. Access equipment, materials and safety gear add up fast, and all of it comes off taxable profit, so the tax actually due is usually well below the 20% withheld.'
  where id = 9 and answer like '%—%';
update trade_faqs set answer = 'Yes. If you paid for scaffolding, towers or other access equipment to do the work, that''s an allowable cost that reduces your taxable profit.'
  where id = 10 and answer like '%—%';
update trade_faqs set answer = 'Yes. If you hired and paid for plant such as an excavator or compactor for the work, that''s an allowable cost that reduces your taxable profit.'
  where id = 14 and answer like '%—%';
update trade_faqs set answer = 'Yes. CIS works the same whatever your trade: if 20% was deducted from your labour, you can reclaim the tax you''ve overpaid against your real expenses.'
  where id = 15 and answer like '%—%';
update trade_faqs set answer = 'That''s fine. We work from what you were actually paid and the real costs of doing the work, not from your job title, so a mixed trade is no problem.'
  where id = 16 and answer like '%—%';

-- trade_faqs.question
update trade_faqs set question = 'I work for one main contractor: does that change things?'
  where id = 5 and question like '%—%';
update trade_faqs set question = 'I''m Gas Safe registered: does that affect my claim?'
  where id = 8 and question like '%—%';
update trade_faqs set question = 'I buy my own sand and cement: can I claim that?'
  where id = 12 and question like '%—%';
update trade_faqs set question = 'My trade isn''t listed: can I still claim?'
  where id = 15 and question like '%—%';
