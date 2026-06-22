# Supabase test vs live database (develop vs main)

This doc describes how to connect the **develop** branch to a **test** Supabase database and **main** to the **live** database.

## Overview

- **Main branch** → **live** (production Supabase project; ref in `SUPABASE_LIVE_PROJECT_REF`).
- **Develop branch** → **test** (test Supabase project; ref in `SUPABASE_TEST_PROJECT_REF`).
- **Migrations** — All schema migrations live in **`supabase/migrations/`**. Phase 4 squashed to three template migrations (`profiles`, `user-avatars`, delete-account RPC). Apply on **fresh** Supabase projects; reset or recreate projects that previously ran the legacy Wandr migration history. See [db-structure.md](db-structure.md).

Project URLs: `https://<project_ref>.supabase.co` (find each ref in Supabase Dashboard → Project Settings → General).

The app reads `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY` at **build time**. So each build uses exactly one database; there is no runtime switching.

## 1. Create a test database (Supabase branching)

Supabase supports [branching](https://supabase.com/docs/guides/deployment/branching): each branch is a separate project with its own URL and API keys.

1. In the [Supabase Dashboard](https://supabase.com/dashboard), open your **production** project (the one used by `main`).
2. Use **Branches** (or **Deployment → Branching**) and create a branch, e.g. **develop**.
3. The new branch gets its own **Project URL** and **anon key**. Copy them; you will use them as the **test** Supabase credentials.

Alternatively, you can create a **second, standalone** Supabase project and use it as "test" (no branching). Same idea: two projects, two sets of URL + anon key.

## 2. Local development: env per branch

Create two env files (do not commit them; they are in `.gitignore`). Run once:

```bash
npm run env:init
```

That copies [.env.development.example](../.env.development.example) → `.env.development` and [.env.production.example](../.env.production.example) → `.env.production` when those files are missing, then runs `env:branch`. Edit the placeholders with each project's credentials.

- **`.env.development`** — **test** project URL and publishable key (for when you work on `develop`).
- **`.env.production`** — **live** project URL and publishable key (for when you work on `main`).

Then either:

- **Option A – Script (recommended):** Run the env-for-branch script so `.env` matches your current Git branch:

  ```bash
  npm run env:branch
  ```

  Then start the app (`npm start`, etc.). Re-run `npm run env:branch` after switching branches.

- **Option B – Manual:** When you switch to `develop`, copy `.env.development` to `.env`. When you switch to `main`, copy `.env.production` to `.env`. Then run the app.

**How Expo merges env files (CLI / Metro in `development`):** `@expo/env` loads, in priority order (later files override earlier): `.env`, `.env.development`, `.env.local`, `.env.development.local` (highest). So **copying `.env.production` → `.env` alone is not enough** if `.env.development` exists — the test URL in `.env.development` still wins. To point the **simulator / dev client at the live project** temporarily, copy production into **`.env.development.local`** (gitignored), e.g. `cp .env.production .env.development.local`, then restart Metro with a clean cache (`npx expo start --clear`). Remove or rename `.env.development.local` when you want test again.

Expo does not switch `.env.development` / `.env.production` by Git branch; use `npm run env:branch` on `develop`/`main`, or the `.env.development.local` override above when you need live on other branches or in dev mode.

## 3. CI/CD: set env per branch

Configure your host so that **branch** determines which Supabase credentials are injected at build time.

### Vercel (web)

1. **Settings → Environment variables**
2. Add `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`:
   - **Production** (e.g. branch `main`) → live Supabase URL and anon key.
   - **Preview** or a specific branch like `develop` → test Supabase URL and anon key.

Builds from `main` will use production env; builds from `develop` will use the test database.

### EAS Build (Expo)

Use [build profiles](https://docs.expo.dev/build-reference/variables/) and set the same two variables per profile (e.g. `development` profile → test DB, `production` profile → live DB). In your workflow, build the `development` profile for the develop branch and the `production` profile for the main branch.

## 4. Regenerating TypeScript types

Types are generated from **live** (production). The app uses `src/lib/supabase-types.ts`; that file should reflect the live schema so builds and type-check stay correct.

```bash
npm run types:generate
```

Set `SUPABASE_LIVE_PROJECT_REF` in your shell (or `.env.ci`); the command overwrites `src/lib/supabase-types.ts`. Run it after applying migrations to production (see [Release checklist](#release-checklist)); commit the updated file when the schema has changed. **CI** runs this on every push/PR to `develop` and `main` and fails if the file is out of date; a Husky pre-push hook also runs it (and, when pushing to main, blocks the push if the file would change so you can commit it first).

### Types from test (optional, local only)

If you need types from the **test** project (e.g. develop-only features or to inspect test schema), use:

```bash
npm run types:generate:test
```

Set `SUPABASE_TEST_PROJECT_REF` first. That generates into `src/lib/supabase-types-test.ts`. That file is gitignored and for local use only; the app continues to use `supabase-types.ts` (production). Do not commit test types; keep committed types in sync with production.

## 5. Managing two projects

When you use two separate Supabase projects (test + live), keep them in sync with a simple checklist.

### Migrations

Apply every schema change to **both** projects. Prefer **test first, then prod** so you catch issues before touching production.

1. **Test project**: Apply the migration (e.g. run the SQL in Dashboard → SQL Editor, or `supabase db push` with the project linked to your test project).
2. **Production project**: After verifying on test, apply the same migration to the live project.

If you use Supabase CLI with a linked project, switch the link to test, run `supabase db push`, then switch to prod and run it again. Or run the migration SQL manually in each project's SQL Editor.

### TypeScript types

- `npm run types:generate` uses the live project ref. Run it after prod schema changes so app types stay in sync.
- If test and prod schemas match (same migrations applied), one generate run is enough.

### Auth and config

Any change that affects Auth or project config (redirect URLs, email templates, storage buckets, Edge Functions, RLS) must be applied in **both** projects if you want test to behave like prod. Do it in test first, then replicate in production.

For Quibo auth redirects, include native `quiboapp://` URLs and web `https://quibo.co.uk/...` URLs in both projects (see [email-verification-setup.md](email-verification-setup.md)).

### Checklist (two projects)

- [ ] New migration: run on **test** first, then on **prod**.
- [ ] After prod migration: run `npm run types:generate` if the schema changed.
- [ ] Auth/config changes: apply in both projects (test first, then prod).

For full production release steps (deploy app, apply migrations to live, regenerate types), see [Release checklist](#release-checklist) below.

### CI: automatic migrations

The repo uses **Supabase CLI as source of truth**. Migrations live in `supabase/migrations/`. CI (`.github/workflows/ci.yml`) runs:

- **On push/PR to `develop` and `main`**: A **types-check** job runs `npm run types:generate` and fails if `src/lib/supabase-types.ts` is out of date (run the command locally and commit the file to fix).
- **On push to `develop`**: `supabase link` → `supabase db push --yes --include-all` to the **test** project. Run your tests here; when everything passes, merge develop → main.
- **On push to `main`**: `supabase link` → `supabase db push --yes --include-all` to the **live** project. Both jobs use **`--include-all`** so pending local migration files still apply when their timestamp sorts *before* the newest version already recorded on that database (e.g. parallel branches or out-of-order merges). If everything is already applied, the push is effectively a no-op.

If the CLI errors with **"Found local migration files to be inserted before the last migration on remote database"**, rerun with `--include-all` (CI already does). The local deploy script [scripts/deploy-migrations-test.sh](../scripts/deploy-migrations-test.sh) uses the same flags as the `develop` job.

Migration repair is not run in CI (one-time history fixes: see docs/SUPABASE_MIGRATION_REPAIR_*.sql).

**Test the same flow locally** before pushing: set `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID` (test project ref), `SUPABASE_DB_PASSWORD`, then run `npm run migrations:push-test`. See [README – Test CI locally](../README.md#test-ci-locally).

**CI fails: "Remote migration versions not found in local migrations directory"**

The remote DB has migration version(s) in its history that do not exist in `supabase/migrations/` (e.g. applied from another branch or the dashboard with different timestamps). Repair the migration history so `db push` no longer expects those files:

1. Link to the project that failed:  
   - **live** (main): `supabase link --project-ref $SUPABASE_LIVE_PROJECT_REF`  
   - **test** (develop): `supabase link --project-ref $SUPABASE_TEST_PROJECT_REF`  
   Set `SUPABASE_DB_PASSWORD` (or the project's DB password) or enter when prompted.
2. Mark the orphan version(s) as reverted: copy the version numbers from the CI error and run (example):  
   `supabase migration repair --status reverted 20260307075413 20260307081008`  
   Use whatever versions the error lists; you can pass multiple in one command.
3. Re-run CI (e.g. push a commit or re-run the workflow). `db push` will then only consider migrations that exist in the repo.

**GitHub Secrets**

| Secret | Used in | Description |
|--------|---------|-------------|
| `SUPABASE_ACCESS_TOKEN` | types-check, deploy jobs | Supabase personal access token (Dashboard → Account → Access tokens). |
| `SUPABASE_TEST_PROJECT_REF` | deploy-migrations-test | Test project ref (`develop` deploy). |
| `SUPABASE_TEST_DB_PASSWORD` | deploy-migrations-test | Test database password (project Settings → Database). |
| `SUPABASE_LIVE_PROJECT_REF` | types-check, deploy-migrations-live | Live project ref (`main` deploy + types generation). |
| `SUPABASE_LIVE_DB_PASSWORD` | deploy-migrations-live | Live database password (project Settings → Database). |

No copy step is needed; the CLI uses `supabase/migrations/` by default.

### Release checklist

When releasing to production (e.g. after merging to `main` or cutting a release):

1. **Deploy the app** — EAS and/or Vercel (or your production host) for the production build.
2. **Migrations to live** — CI runs `supabase db push` to the live project on every push to `main` (see [CI: automatic migrations](#ci-automatic-migrations)). To apply or repair manually: Supabase Dashboard → SQL Editor, or CLI: `supabase link --project-ref $SUPABASE_LIVE_PROJECT_REF` then `supabase db push`.
3. **Regenerate types if schema changed** — Run `npm run types:generate` and commit updated `src/lib/supabase-types.ts` so the app stays in sync with the live schema.

## Summary

| Branch   | Database | Env source (local)     | CI (e.g. Vercel)     |
|----------|----------|-------------------------|----------------------|
| `develop`| Test     | `.env.development` → `.env` | Preview / develop vars |
| `main`   | Live     | `.env.production` → `.env`  | Production vars      |

Create the test project (branch or second project), put test credentials in `.env.development` and live credentials in `.env.production`, use `npm run env:branch` (or manual copy) when switching branches locally, and configure your CI so each branch builds with the correct env.
