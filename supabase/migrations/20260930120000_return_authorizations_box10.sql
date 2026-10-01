-- Carry other business income into the return the customer actually receives.
-- Historic box 21 already included box 10, so the difference reconstructs the
-- amount they authorized without re-reading editable customer answers.
alter table public.return_authorizations
  add column if not exists box10 integer,
  add column if not exists answer_summary jsonb not null default '[]'::jsonb;

-- The table is append-only for application writes. This one-time historical
-- projection is performed with the table locked by the migration transaction.
alter table public.return_authorizations
  disable trigger return_authorizations_append_only;

update public.return_authorizations
set box10 = box21 - box9 + box20
where box10 is null
  and box21 - box9 + box20 >= 0;

alter table public.return_authorizations
  enable trigger return_authorizations_append_only;

alter table public.return_authorizations
  add constraint return_authorizations_box10_nonnegative
  check (box10 is null or box10 >= 0);

comment on column public.return_authorizations.box10 is
  'SA103S box 10, other business income from previously expensed kit. Legacy rows are reconstructed from box 21; a null legacy row with inconsistent boxes cannot be filed.';

comment on column public.return_authorizations.answer_summary is
  'Customer confirmed question summaries at authorization, used for the calculation appendix without retaining tax identity details.';
