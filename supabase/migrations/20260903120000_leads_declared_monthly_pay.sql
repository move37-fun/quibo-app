-- The monthly pay a subcontractor declares on the Facebook lead form, so the
-- estimate page reached from the WhatsApp link can show them a figure without ever
-- putting one in a URL (docs/superpowers/specs/2026-09-03-campaign-3-full-build-design.md,
-- decision 3).
--
-- ⚠️ THIS IS PAY AS RECEIVED — NET OF CIS — NOT GROSS AND NOT A YEAR.
-- `annualGrossFromMonthlyNet` (config/tax-rates.ts) multiplies it by 12 and by
-- 1 + DEFAULT_CIS_RATE to reach the year's pay before deductions. A gross figure
-- stored here is therefore grossed up a second time and produces a refund roughly
-- 20% too big; an annual figure stored here produces one roughly 14x too big. Both
-- read as plausible on screen and neither reports an error, which is why the
-- calculator's own storage key was renamed and version-bumped (v1 -> v2) the same
-- day rather than reusing `total`. Anything writing this column must be as careful.
--
-- ⚠️ IT IS NOT `income_band`, SITTING TWO COLUMNS AWAY, AND THE DIFFERENCE IS THE
-- WHOLE POINT. That one is a rough band from the July 2026 form and its comment says
-- "never used in the refund calculation" — true of every other lead-form answer we
-- store. This one DOES drive a customer-facing estimate, so it is the one field on
-- this table where a bad value becomes a number we advertised at somebody.
--
-- Nullable with no default, and that state is load-bearing rather than incidental:
-- NULL means the form never asked (every lead captured before the earnings question
-- is added to the Facebook form), and the estimate page treats it as "ask them"
-- rather than as zero. Additive, so the currently live Worker keeps inserting fine
-- during the deploy gap.

alter table public.leads
  add column if not exists declared_monthly_pay numeric;

comment on column public.leads.declared_monthly_pay is
  'Monthly pay AS RECEIVED (net of CIS) declared on the Facebook lead form. Grossed up by annualGrossFromMonthlyNet (x12 x1.2) to derive the estimate shown on /estimate/[token] — so unlike cis_status/income_band/already_filed beside it, this is NOT follow-up metadata: it feeds a customer-facing figure. Never gross, never annual. NULL = the form did not ask (pre-dates the earnings question), which the estimate page treats as "ask them", never as zero.';
