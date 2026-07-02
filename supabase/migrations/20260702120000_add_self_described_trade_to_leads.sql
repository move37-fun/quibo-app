-- Free-text trade the subcontractor typed on the "Other" calculator's capture
-- step ("window fitter", "scaffolder", "plasterer", …). Lead follow-up metadata
-- ONLY — it is never read by the calculation engine and never feeds the estimate.
-- Nullable and no default: leads from the named trades, and Other leads who leave
-- it blank, simply have null here. Additive/backward-compatible — the currently
-- live worker, which doesn't yet write this column, keeps inserting fine during
-- the deploy gap.

alter table public.leads
  add column if not exists self_described_trade text;

comment on column public.leads.self_described_trade is
  'Free-text trade typed by the subbie on the Other calculator capture step. Follow-up metadata only; never used in the refund calculation. Null if not the Other trade or left blank.';
