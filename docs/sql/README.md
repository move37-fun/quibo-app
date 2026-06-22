# SQL scripts in docs/sql/

Scripts in this folder are **one-off or historical** utilities. Use them only when CI or migration history is broken (e.g. "Remote migration versions not found in local migrations directory") or when you need to generate test data.

**Normal workflow:** For day-to-day migrations and deployments, use the Supabase CLI and the flow described in [Supabase environments](../supabase-environments.md) (test first, then prod; `npm run migrations:push-test`, `npm run types:generate`, etc.). Do not run these SQL scripts as part of routine development.

| File | Purpose |
|------|--------|
| `test-data-generator.sql` | Generates sample guides/POIs/users for the **test** project. Run in Supabase SQL Editor. (Legacy template script; not used by Quibo lean schema.)
| `supabase-migration-repair-*.sql` | One-time repair of `supabase_migrations.schema_migrations` when remote history and local migration filenames are out of sync. Run only when CI or `supabase db push` fails with version errors; see comments inside each file. |
