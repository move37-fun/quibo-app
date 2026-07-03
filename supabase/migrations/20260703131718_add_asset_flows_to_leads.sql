-- Capital-item figures the subcontractor optionally enters in the calculator's
-- advanced block: assets BOUGHT this year (a van, large tools) and assets SOLD
-- this year. CAPTURE ONLY — capital assets have no single tax treatment (they may
-- attract the Annual Investment Allowance in-year, carry a written-down value
-- forward, or attract no claim at all), so the calculation engine never touches
-- them and they never move the on-screen estimate. Stored raw for the accountant
-- to apply the right treatment case by case.
-- Nullable and no default: leads that don't enter them simply have null here.
-- Additive/backward-compatible — the currently live worker, which doesn't yet
-- write these columns, keeps inserting fine during the deploy gap.

alter table public.leads
  add column if not exists asset_purchases numeric,
  add column if not exists asset_disposals numeric;

comment on column public.leads.asset_purchases is
  'Capital assets bought this year (£), optionally entered in the calculator advanced block. Capture only — never used in the refund calculation; the accountant applies capital-allowance treatment (e.g. Annual Investment Allowance) case by case. Null if not entered.';

comment on column public.leads.asset_disposals is
  'Capital assets sold this year (£), optionally entered in the calculator advanced block. Capture only — never used in the refund calculation. Null if not entered.';
