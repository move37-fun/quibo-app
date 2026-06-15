-- Historical: used when we had 46 migrations and filename-style version rows.
-- With a single 20260218100000_initial_schema.sql, use supabase/README.md "Existing projects" or
-- SUPABASE_MIGRATION_REPAIR_INSERT_HISTORY.sql (single-row insert) instead.
--
-- One-time fix for wandr-test: remove filename-style migration version rows that the CLI
-- cannot repair (supabase migration repair only accepts timestamp versions).
-- Run this once in Supabase Dashboard → SQL Editor for the wandr-test project.
--
-- Then either:
-- A) Run SUPABASE_MIGRATION_REPAIR_INSERT_HISTORY.sql to repopulate full history (recommended:
--    remote already has the schema; this avoids db push re-running all migrations).
-- B) Or run `npm run migrations:push-test` and let it re-apply the four migrations (they are
--    idempotent). If the history was empty, db push will try to apply ALL migrations and may
--    fail on "already exists"; in that case run SUPABASE_MIGRATION_REPAIR_INSERT_HISTORY.sql.

DELETE FROM supabase_migrations.schema_migrations
WHERE version IN (
  '020_01_explore_published_index.sql',
  '020_02_fix_function_search_path_and_mv_api.sql',
  '021_01_extend_guides_public_with_cover.sql',
  '021_02_revoke_mv_from_authenticated.sql'
);
