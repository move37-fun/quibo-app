-- Town-level copy for the local block.
--
-- The block is otherwise sourced entirely from the REGION, so every town in a
-- region renders an identical section under a different <h1>. At 3 towns that is
-- invisible; at 55 towns × 6 trades it is the doorway-page pattern, and the risk
-- lands on the whole domain rather than the thin pages.
--
-- Nullable on purpose: LocalBlock already skips empty content, so rows ship
-- first and the copy is backfilled per town with no further migration.
alter table public.towns
  add column if not exists local_intro text;

comment on column public.towns.local_intro is
  'Optional one-or-two-sentence town-specific intro, rendered above the region block. Nullable: pages render correctly without it.';

-- Correct the record on generated_pages while we are here. The sitemap derives
-- its URLs from trades.is_published / towns.is_published — the same predicate the
-- routes gate on — so this table is NOT the sitemap's source of truth. Wiring it
-- back would create a second source that drifts into a sitemap full of 404s.
comment on table public.generated_pages is
  'IndexNow ping ledger: one row per generated page path, with last_pinged. NOT the sitemap source of truth — the sitemap derives from trades.is_published / towns.is_published (see lib/content/sitemap.ts). Not read by the page routes either.';
