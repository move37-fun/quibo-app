-- Give a lead a COHORT, so billing eligibility is a property of the customer
-- rather than something the caller asserts.
--
-- WHY THIS EXISTS. isBillingEligible(cohort) is the gate that keeps the free
-- First-20 from ever being charged, but until now `cohort` reached it from the
-- REQUEST BODY of /api/billing/setup-intent and /api/billing/charge. A caller
-- naming "test-2" for a First-20 lead would have passed the gate. That is the same
-- hole lib/leads/store.ts already closes for `campaign` ("a caller that could name
-- its own campaign could fabricate attribution it never earned") and for
-- `consent_method`, except here the consequence is charging someone we promised a
-- free check.
--
-- DEFAULT-CLOSED BY CONSTRUCTION. Deliberately nullable with NO default, so every
-- existing lead is NULL. isBillingEligible requires cohort = 'test-2' exactly, so
-- NULL is already refused — nothing becomes chargeable by adding this column, and
-- a lead can only become chargeable when something deliberately writes 'test-2'.

alter table public.leads
  add column cohort text;

comment on column public.leads.cohort is
  'Billing cohort. Server-determined, NEVER read from a request body — it decides '
  'whether this person can be charged. NULL means not chargeable, which is the '
  'default for every lead. Only ''test-2'' (config/billing.ts PAID_COHORT) is ever '
  'billable; ''first-20'' marks the free launch cohort explicitly.';

-- Backfill the free launch cohort from its import campaign. Not load-bearing for
-- safety (NULL is refused too) — it is here so the free cohort is positively
-- identified in the data rather than merely absent, which is what someone reading a
-- row later needs in order to trust it.
update public.leads
  set cohort = 'first-20'
  where campaign = 'Quibo_UK_First20_Leads';
