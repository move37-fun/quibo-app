-- Corrects the shared "What does it cost?" FAQ, which promised a pricing model
-- we do not operate.
--
-- The seeded answer (20260626120000_add_pseo_content.sql) said:
--
--   "It's no-win, no-fee: you're only charged once your refund is confirmed,
--    and only if it's worth more than the fee."
--
-- Nothing in the product waits for HMRC to confirm a refund. `BILLING_ENABLED`
-- charges the saved card AT HANDOVER — when the customer authorises their figure
-- on the dashboard — and app/terms/page.tsx, app/page.tsx and the site footer all
-- describe it that way: a fixed fee, charged on handover, refundable in full
-- until the return is downloaded. So the FAQ contradicted every other surface.
--
-- This mattered more than a normal copy slip because the row carries
-- `trade_id IS NULL`, which means it renders on EVERY trade page and EVERY town
-- page (lib/content/store.ts merges shared FAQs into each trade's list) — the
-- exact pages the Facebook campaign points at. A "no-win, no-fee" promise made
-- to a lead we then charge on handover is a promise we cannot keep, not a
-- wording preference.
--
-- The replacement quotes the same two bands as app/page.tsx and /terms
-- (£49 under a £999 claim, £99 at or over it — config/billing.ts
-- QUIBO_FEE_LOWER_BAND_AMOUNT / QUIBO_FEE_AMOUNT / FEE_BAND_BOUNDARY_PENCE).
-- Those figures are duplicated in prose by design, not imported: a price shown
-- to a visitor and a price charged to a card have different review requirements.
-- If the bands ever move, this row moves with them.
--
-- Targeted UPDATE rather than the seed file's delete-and-reinsert: the seeded
-- migration has already been applied everywhere, and editing an applied
-- migration would leave environments disagreeing about what the FAQ says.

update public.trade_faqs
set answer = 'A fixed fee, never a percentage of your refund — £49 if the claim we prepare comes to under £999, £99 at £999 or more. We charge when we hand you the finished return, and you can cancel for a full refund any time before you download it. Checking your estimate is free.'
where trade_id is null
  and question = 'What does it cost?';
