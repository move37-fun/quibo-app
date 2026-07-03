-- Tax year the subcontractor said they're claiming for ("2024/25", "2023/24", …),
-- captured by the tax-year selector on the calculator. Display / follow-up metadata
-- ONLY — it is never read by the calculation engine and never feeds the estimate:
-- the on-screen figure is always computed on the signed-off 2025/26 rates and the UI
-- labels non-current-year selections as such. Nullable and no default: leads captured
-- before this column existed, and any future path that doesn't set it, simply have
-- null here. Additive/backward-compatible — the currently live worker, which doesn't
-- yet write this column, keeps inserting fine during the deploy gap.

alter table public.leads
  add column if not exists tax_year text;

comment on column public.leads.tax_year is
  'Tax year the subbie said they are claiming for (e.g. "2023/24"), captured on the calculator. Display/follow-up metadata only; never used in the refund calculation — the estimate is always computed on the signed-off 2025/26 rates.';
