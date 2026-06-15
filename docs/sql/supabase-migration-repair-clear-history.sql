-- Historical: used when we had many migrations and version mismatches. With a single
-- 20260218100000_initial_schema.sql, prefer supabase/README.md "Existing projects" or INSERT_HISTORY.
--
-- One-time fix for wandr-test when you get "Remote migration versions not found in local
-- migrations directory" even after INSERT and SKIP_REPAIR=1. The Supabase CLI only matches
-- timestamp-prefixed migration names (YYYYMMDDHHmmss_*.sql); our repo uses NNN_name.sql,
-- so it never matches and always errors. Clearing the remote history removes the mismatch so
-- db push can succeed (it will see 0 remote versions and 0 local migrations it recognizes).
--
-- Run once in Supabase Dashboard → SQL Editor for wandr-test. Then run:
--   SKIP_REPAIR=1 npm run migrations:push-test
-- You should get "Linked project is up to date" or similar.
--
-- Note: After this, remote migration history is empty. New migrations (046_*.sql etc.) will
-- not be pushed by the CLI either (same naming limitation). Apply new migrations via
-- Dashboard SQL Editor or a custom script until we use timestamp-prefixed names or Supabase
-- adds support for custom patterns.

DELETE FROM supabase_migrations.schema_migrations;
