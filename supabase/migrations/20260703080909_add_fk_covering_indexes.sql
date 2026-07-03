-- Covering indexes for foreign keys flagged by the Supabase performance advisor
-- (0001 unindexed_foreign_keys). Without an index on the FK column, a parent delete must
-- seq-scan the child table to enforce the constraint, and lead-scoped lookups scan the whole
-- table. All four FKs point at public.leads / public.towns; leads cascade-delete their
-- children, so the index directly speeds the ON DELETE path. Names follow idx_<table>_<column>.
--
-- Idempotent (IF NOT EXISTS) so this is safe to re-run and to apply across both projects.
create index if not exists idx_cis_documents_lead_id       on public.cis_documents (lead_id);
create index if not exists idx_events_lead_id              on public.events (lead_id);
create index if not exists idx_generated_pages_town_id     on public.generated_pages (town_id);
create index if not exists idx_return_declarations_lead_id on public.return_declarations (lead_id);
