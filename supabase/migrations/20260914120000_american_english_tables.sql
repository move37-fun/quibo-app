-- American English table names (see CLAUDE.md, Naming: code is American, prose is British).
--
-- EXPAND half of expand/contract. Production applies migrations and then deploys, so for a
-- short window the PREVIOUS Worker is still selecting from the old names. The two views
-- below keep those queries working until the contract migration drops them.
--
-- Postgres does not rename indexes, constraints, triggers or sequences when a table is
-- renamed, so each is renamed explicitly. The append-only triggers still fire for DML
-- routed through the views, because an auto-updatable view rewrites to the base table.
--
-- `return_authorisations.authorised_at` is NOT renamed here, on purpose: a `select *` view
-- stays auto-updatable and side-steps the generated `seq` column. The column moves in the
-- contract migration, but its backing identity sequence is renamed below now: Postgres
-- tracks an identity column's sequence by internal dependency, not by name, so leaving it
-- under the old name would be cosmetic rather than functional (inserts through the view
-- would still generate correct, monotonic values) -- but `\d`, `pg_dump` and the contract
-- author would all trip over the stale name, so it is renamed here rather than deferred.
--
-- SECURITY INVOKER, DELIBERATELY. A bare `create view` in Postgres 17.6 defaults to
-- security_invoker = false, so it runs as its OWNER, not the caller. Supabase's default
-- privileges (ALTER DEFAULT PRIVILEGES, same mechanism .claude/rules/migrations.md warns
-- about for SECURITY DEFINER functions) grant every new relation in `public` to anon and
-- authenticated, and both base tables are service-role-only with RLS on and zero policies.
-- An owner-rights view over them would hand anonymous callers full read access to tax
-- figures and lead ids that the tables themselves have never exposed: a worse outcome
-- than the 404 the view exists to prevent. `security_invoker = on` makes the CALLER's
-- privileges and RLS apply, so anon/authenticated get zero rows (no bypassrls, no
-- policies) while service_role (rolbypassrls = true) is unaffected; the explicit revoke
-- below matches the view's ACL to the base table's rather than relying on RLS alone.
-- security_invoker only changes whose privileges are checked, not whether the view is
-- auto-updatable, so DML through it still reaches the base table and still fires the
-- append-only trigger.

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

-- The implicit sequence behind return_authorisations.seq (generated always as identity).
-- categorise_proposals has no identity column and so no sequence to rename.
alter sequence public.return_authorisations_seq_seq rename to return_authorizations_seq_seq;

create view public.categorise_proposals with (security_invoker = on) as
  select * from public.categorize_proposals;
create view public.return_authorisations with (security_invoker = on) as
  select * from public.return_authorizations;

-- Match the base tables' ACL: service-role only. Without this, Supabase's default
-- privileges would grant anon/authenticated select on the view (see the header comment).
revoke all on public.categorise_proposals from anon, authenticated;
revoke all on public.return_authorisations from anon, authenticated;

comment on view public.categorise_proposals is
  'TEMPORARY compatibility view for the deploy window of the American-English rename. '
  'Drop in the contract migration.';
comment on view public.return_authorisations is
  'TEMPORARY compatibility view for the deploy window of the American-English rename. '
  'Drop in the contract migration.';
