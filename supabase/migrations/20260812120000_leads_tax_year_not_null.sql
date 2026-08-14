-- Make `leads.tax_year` MANDATORY.
--
-- It shipped nullable (20260703120000) as display-only metadata, on the reasoning that
-- a lead simply might not have one. That is no longer true of anything downstream: the
-- admin categorise route REFUSES a lead with no tax year (409 lead_missing_tax_year)
-- because every `categorise_proposals` row is stamped with the year whose rules the
-- proposal was made under, and lib/recompute refuses a year it holds no signed-off
-- figures for. A lead with no year is therefore a lead that cannot be worked — so it
-- is now rejected at capture instead of accepted and stalled later.
--
-- ORDER MATTERS AND IS THE POINT OF THIS FILE: backfill, then constrain. Running the
-- alter first would abort on the existing null rows and leave the deploy half-applied.
--
-- WHAT THE BACKFILL ASSERTS. '2025/26' is hardcoded rather than read from
-- config/tax-rates.ts (`TAX_YEAR` — SQL can't import it) and is correct AS OF THIS
-- MIGRATION only; it is a historical stamp, not a rule, so it must NOT be updated when
-- the current year rolls forward. Every null row is an imported Meta lead-ads lead
-- (28 on quibo-live, all campaign Quibo_UK_First20_Leads; 12 on quibo-test) — none of
-- them ever saw the calculator's year selector, so none of them ever told us a year.
-- Stamping the latest year on them is an ASSUMPTION, made deliberately on the product
-- call that the distinction doesn't matter for this cohort: they were captured mid-2026
-- and 2025/26 is the year they'd be claiming for anyway. Every calculator lead already
-- carries its own answer and is left untouched by the `is null` filter.
--
-- NO DEFAULT, deliberately. A default would let a future writer that forgets the column
-- satisfy the constraint silently, which is exactly the "accepted and stalled later"
-- failure this migration closes. Mandatory means the writer states the year: `Lead`
-- (lib/leads/store.ts) requires it, so omitting it is a compile error, and
-- app/api/leads/route.ts 400s a request that lacks it.
--
-- DEPLOY GAP IS SAFE. The currently live worker always sends a year: the calculator's
-- taxYear state is initialised to TAX_YEAR and posted on every capture (verified on
-- `main`), so no live insert path passes null. The only writer that omitted the column
-- was scripts/import-lead-cohort.ts, fixed in the same change as this migration.
--
-- Still deliberately plain text with no check constraint, matching tax_region: the
-- allowed values live in TAX_YEAR_OPTIONS (config/tax-rates.ts) and are enforced at the
-- API boundary by `isTaxYearOption`, so rolling the year list forward needs no
-- migration — and a check constraint would reject rows the year after they were valid.

update public.leads
   set tax_year = '2025/26'
 where tax_year is null;

alter table public.leads
  alter column tax_year set not null;

comment on column public.leads.tax_year is
  'Tax year the subbie is claiming for (e.g. "2023/24"). MANDATORY (NOT NULL, no default) — captured on the calculator and required by the categorise/recompute steps, which stamp and refuse on it. Still never used in the refund estimate, which is always computed on the signed-off 2025/26 rates. Imported cohort rows predating this constraint were backfilled to 2025/26.';
