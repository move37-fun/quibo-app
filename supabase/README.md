# Supabase CLI and migrations

Migrations live in **`supabase/migrations/`**. The repo uses two projects: **test** (develop branch) and **live** (main). See [docs/supabase-environments.md](../docs/supabase-environments.md).

## Phase 4 template schema

The repo ships three migrations for a **fresh** Supabase project:

- **20260606100000_initial_template_schema.sql** — `profiles` table, triggers, RLS
- **20260606101000_user_avatars_storage.sql** — `user-avatars` storage bucket and policies
- **20260606102000_delete_account_storage_rpc.sql** — `get_storage_object_keys_by_owner` RPC for delete-account

Apply on **new** projects only. If a project previously ran the legacy Wandr migration history, reset or recreate it before applying Phase 4 migrations.

## Running migrations

```bash
# Link to the project you want (test or live)
supabase link --project-ref <project_ref>

# Apply all pending migrations
supabase db push
```

CI runs `supabase db push` on push to `develop` (test) and on push to `main` (live). See [docs/supabase-environments.md](../docs/supabase-environments.md).

## Fresh project

On a **new** Supabase project: `supabase link` then `supabase db push`. The CLI applies all three Phase 4 migrations in order.

## Creating new migrations

Use the Supabase CLI so new migrations get the **official timestamp naming** (`YYYYMMDDHHmmss_description.sql`), which works with `migration repair` and remote history:

```bash
supabase migration new descriptive_name
```

Edit the new file under `supabase/migrations/`, then apply on **test first**, then **live** (see [.cursor/rules/supabase-two-projects-migrations.mdc](../.cursor/rules/supabase-two-projects-migrations.mdc)). After changing production schema, run `npm run types:generate`.

## Verification and schema

- [docs/db-structure.md](../docs/db-structure.md) — schema overview.
- [docs/verification-guide.md](../docs/verification-guide.md) — queries to verify schema and indexes.
