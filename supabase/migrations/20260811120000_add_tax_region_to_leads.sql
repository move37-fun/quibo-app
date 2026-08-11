-- Which income tax regime the subbie's estimate was computed against — "rest_of_uk"
-- (England/Wales/NI) or "scotland" — captured by the "Where's your main home?"
-- selector on the calculator.
--
-- UNLIKE tax_year, this is NOT display-only metadata: income tax on non-savings,
-- non-dividend income is devolved to Scotland, so this value SELECTED THE BAND TABLE
-- that produced the figure the subbie was shown. It is stored so that figure can be
-- reproduced later — without it, a Scottish estimate and a rest-of-UK one are
-- indistinguishable after the fact. (Class 4 NIC and the personal allowance are
-- reserved UK-wide and are unaffected.)
--
-- Nullable and no default: leads captured before this column existed were all
-- estimated on rest-of-UK bands, but they are left null rather than backfilled,
-- because null honestly means "never asked" while 'rest_of_uk' would assert an
-- answer the subbie never gave. Additive/backward-compatible — the currently live
-- worker, which doesn't yet write this column, keeps inserting fine during the
-- deploy gap.
--
-- Deliberately plain text with no check constraint, matching tax_year: the allowed
-- values live in TAX_REGION_OPTIONS (config/tax-rates.ts) and are enforced at the
-- API boundary by isTaxRegion, so adding a region later needs no migration.

alter table public.leads
  add column if not exists tax_region text;

comment on column public.leads.tax_region is
  'Income tax regime the estimate was computed against ("rest_of_uk" | "scotland"), captured on the calculator. NOT display-only: it selects the income tax band table, so it is required to reproduce the figure shown. Null means the lead predates the question.';
