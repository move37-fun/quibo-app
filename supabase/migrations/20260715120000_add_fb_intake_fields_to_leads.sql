-- Facebook lead-form intake answers captured on the Quibo_UK_First20_Leads
-- campaign form: whether the subcontractor worked under CIS last tax year, their
-- rough CIS earnings band, and whether they've already filed that year's return.
-- Lead follow-up metadata ONLY — never read by the calculation engine and never
-- feeds the estimate. These arrive out-of-band (the FB form writes to Google
-- Sheets, not the app), so the calculator's save() path never sets them; they are
-- populated by an ops backfill. Free-text, not boolean: each answer is a small enum
-- that includes "not_sure". Nullable and no default: leads captured before this
-- column existed, and any path that doesn't set them, simply have null here.
-- Additive/backward-compatible — the currently live worker, which doesn't write
-- these columns, keeps inserting fine during the deploy gap.

alter table public.leads
  add column if not exists cis_status text,
  add column if not exists income_band text,
  add column if not exists already_filed text;

comment on column public.leads.cis_status is
  'FB lead-form answer to "did you work under CIS last tax year?" (yes/no/not_sure). Follow-up metadata only; never used in the refund calculation.';
comment on column public.leads.income_band is
  'FB lead-form answer to "roughly what did you earn under CIS?" (e.g. under_£20k, £20–35k, £35–50k). Follow-up metadata only; never used in the refund calculation.';
comment on column public.leads.already_filed is
  'FB lead-form answer to "have you already filed that year''s return?" (yes/no/not_sure). Follow-up metadata only; never used in the refund calculation.';
