-- Records the exact moment a lead gave data-processing/contact consent on the
-- Screen 3 capture form. Nullable and intentionally has NO default: the value is
-- the form submission time, written explicitly by the app (not now() at insert),
-- so it reflects when consent was actually given. Additive/backward-compatible —
-- the currently-live worker, which doesn't yet write this column, keeps inserting
-- fine during the deploy gap.

alter table public.leads
  add column if not exists consent_at timestamptz;

comment on column public.leads.consent_at is
  'Exact moment the user gave data-processing/contact consent (UK GDPR), set to the form submission time by the app. Null if not captured.';
