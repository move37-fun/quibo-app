-- American English table names (see CLAUDE.md, Naming: code is American, prose is British).
--
-- EXPAND half of expand/contract. Production applies migrations and then deploys, so for a
-- short window the PREVIOUS Worker is still selecting from the old names. The two views
-- below keep those queries working until the contract migration drops them.
--
-- Postgres does not rename indexes, constraints or triggers when a table is renamed, so
-- each is renamed explicitly. The append-only triggers still fire for DML routed through
-- the views, because an auto-updatable view rewrites to the base table.
--
-- `return_authorisations.authorised_at` is NOT renamed here, on purpose: a `select *` view
-- stays auto-updatable and side-steps the generated `seq` column. The column moves in the
-- contract migration.

alter table public.categorise_proposals rename to categorize_proposals;
alter table public.return_authorisations rename to return_authorizations;

alter index public.categorise_proposals_pkey rename to categorize_proposals_pkey;
alter index public.categorise_proposals_batch_id_idx rename to categorize_proposals_batch_id_idx;
alter index public.categorise_proposals_lead_id_idx rename to categorize_proposals_lead_id_idx;
alter index public.return_authorisations_pkey rename to return_authorizations_pkey;
alter index public.return_authorisations_lead_id_idx rename to return_authorizations_lead_id_idx;

alter trigger categorise_proposals_append_only on public.categorize_proposals
  rename to categorize_proposals_append_only;
alter trigger return_authorisations_append_only on public.return_authorizations
  rename to return_authorizations_append_only;

alter function public.tg_categorise_proposals_append_only()
  rename to tg_categorize_proposals_append_only;
alter function public.tg_return_authorisations_append_only()
  rename to tg_return_authorizations_append_only;

create view public.categorise_proposals as select * from public.categorize_proposals;
create view public.return_authorisations as select * from public.return_authorizations;

comment on view public.categorise_proposals is
  'TEMPORARY compatibility view for the deploy window of the American-English rename. '
  'Drop in the contract migration.';
comment on view public.return_authorisations is
  'TEMPORARY compatibility view for the deploy window of the American-English rename. '
  'Drop in the contract migration.';
