-- Whether leads.tax_year was ANSWERED by the subbie or ASSUMED by us.
--
-- The Facebook lead-form path collects name, phone and email only, but
-- leads.tax_year is NOT NULL because the year decides which rules a claim runs
-- under. Gabriel's decision (2026-08-28) is to default it and correct later.
-- Without this column an assumed year is indistinguishable from an answered one,
-- and "correct later" has nothing to query.
--
-- Nullable and unbackfilled ON PURPOSE: NULL means "recorded before this column
-- existed", which must stay distinguishable from an explicit 'assumed'. Same
-- reasoning as leads.whatsapp_opt_in's three states.
--
-- Idempotent (`if not exists`) like the rest of the schema: this may meet a database
-- where a prior run already added the column, and `db push` must succeed either way.
alter table public.leads
  add column if not exists tax_year_source text
  check (tax_year_source in ('stated', 'assumed'));

comment on column public.leads.tax_year_source is
  'stated = the subbie chose the year; assumed = we defaulted it (Facebook lead '
  'form, which cannot ask). NULL = predates this column. Flip to stated when the '
  'subbie confirms.';

-- Indexed partially on the 'assumed' rows only: that is the set someone needs to find
-- and correct, so there is no reason to index the far larger 'stated'/NULL rows too.
create index if not exists leads_tax_year_source_assumed_idx
  on public.leads (tax_year_source)
  where tax_year_source = 'assumed';
