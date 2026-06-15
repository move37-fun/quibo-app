# Supabase CLI and migrations

Migrations live in **`supabase/migrations/`**. The repo uses two projects: **wandr-test** (develop branch) and **wandr-live** (main). See [docs/supabase-environments.md](../docs/supabase-environments.md).

## Pre go-live: single initial migration

Before the app is live, the repo has **one** migration that sets up the full schema:

- **20260218100000_initial_schema.sql** — entire current schema (consolidated from the previous 000..045 migrations). Apply once on a fresh project.

After go-live, add **new** migrations only (e.g. `supabase migration new add_feature_x`); do not edit 001.

## Running migrations

```bash
# Link to the project you want (test or live)
supabase link --project-ref <project_ref>

# Apply all pending migrations
supabase db push
```

CI runs `supabase db push` on push to `develop` (wandr-test) and on push to `main` (wandr-live). See [docs/supabase-environments.md](../docs/supabase-environments.md).

## Fresh project

On a **new** Supabase project: `supabase link` then `supabase db push`. The CLI will apply `20260218100000_initial_schema.sql` (and any later migrations you add).

**Existing projects (wandr-test, wandr-live) that already had the old migrations applied:** Either reset the DB (Settings → General → Reset database) and run `db push`, or fix the history table so the CLI recognizes applied migrations. The CLI matches by the **14-digit timestamp** only. In Dashboard → SQL Editor run: `DELETE FROM supabase_migrations.schema_migrations; INSERT INTO supabase_migrations.schema_migrations (version) VALUES ('20260218100000');` so the initial migration is marked applied; the next `db push` will then apply only `20260218100100_fix_linter_warnings.sql`. See `docs/SUPABASE_MIGRATION_REPAIR_INSERT_HISTORY.sql` for options.

## Creating new migrations

Use the Supabase CLI so new migrations get the **official timestamp naming** (`YYYYMMDDHHmmss_description.sql`), which works with `migration repair` and remote history:

```bash
supabase migration new descriptive_name
```

Edit the new file under `supabase/migrations/`, then apply on **test first**, then **live** (see [.cursor/rules/supabase-two-projects-migrations.mdc](../.cursor/rules/supabase-two-projects-migrations.mdc)). After changing production schema, run `npm run types:generate`.

## Verification and schema

- [docs/db-structure.md](../docs/db-structure.md) — schema overview.
- [docs/verification-guide.md](../docs/verification-guide.md) — queries to verify schema and indexes.
