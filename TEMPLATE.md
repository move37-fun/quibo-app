# Quibo project setup

**Quibo** is the product app in this repository, bootstrapped from the app-starter template. It keeps the same `src/` folder layout (app routes, components, screens, contexts, lib) and production workflows (CI, EAS, Supabase migrations, M3 design system).

**Phase 2 (done):** Sample product code (guides, maps, navigation) was stripped from the upstream template. The base ships auth, settings, i18n, landing shell, and lean native dependencies.

**Phase 3 (done):** `npm run bootstrap:app` renames slug, bundle ID, URL scheme, domains, and minimal `en.ts` branding in one command.

**Phase 4 (done):** Minimal Supabase schema (`profiles`, `user-avatars` storage, delete-account RPC). Apply on **fresh** Supabase projects only — see [docs/db-structure.md](docs/db-structure.md).

## Getting started (Quibo contributors)

1. Clone [move37-fun/quibo-app](https://github.com/move37-fun/quibo-app) and run `npm ci`.
2. Skip **Bootstrap** below if `app.json` already shows Quibo identity.
3. Follow the **Day-1 checklist** when setting up new Supabase, EAS, or Sentry environments.
4. Add Quibo product screens and migrations in the existing `src/` structure.

## Bootstrap

Quibo is already bootstrapped. Re-run only when renaming identity (add `--force`):

```bash
npm run bootstrap:app -- \
  --name "Quibo" \
  --slug quibo-app \
  --bundle com.move37.quibo \
  --url https://quibo.co.uk \
  --yes \
  --force
```

Preview changes without writing files:

```bash
npm run bootstrap:app -- --dry-run --name "Quibo" --slug quibo-app \
  --bundle com.move37.quibo --url https://quibo.co.uk
```

The script updates `app.json`, `package.json`, deep-link scheme, public URL defaults, Sentry plugin ids, `assetlinks` package name, and `common.appName` / `common.allRightsReserved` in `src/lib/locales/en.ts`. It prints a **post-bootstrap checklist** for Supabase, EAS, icons, and other locales.

Options: `--sentry-project`, `--no-reset-version`, `--force` (re-run after customization), `--help`.

## Day-1 checklist

### Supabase

1. Create two Supabase projects: **test** (for `develop`) and **live** (for `main`).
2. Copy `.env.example` → `.env` and set `EXPO_PUBLIC_SUPABASE_URL` + `EXPO_PUBLIC_SUPABASE_ANON_KEY`.
3. Run `npm run env:init` to create `.env.development` and `.env.production` from the committed examples, then replace placeholders with each project's credentials (see [docs/supabase-environments.md](docs/supabase-environments.md)).
4. Run `npm run env:branch` after switching branches.
5. Apply migrations to **new** projects: `npm run migrations:push-test` (test first), then live on `main`. If a project already ran the legacy Wandr schema, reset or recreate it before Phase 4 migrations.
6. Set `SUPABASE_LIVE_PROJECT_REF` and `SUPABASE_TEST_PROJECT_REF` in your shell or `.env.ci` for `npm run types:generate`.

### Expo / EAS

1. Run `eas init` to create a new Expo project and link `app.json` `extra.eas.projectId`.
2. Configure environment variables on [expo.dev](https://expo.dev) for `preview`, `production`, and `development`.
3. Update `eas.json` submit `ascAppId` (iOS) when you have App Store Connect IDs.

### Sentry

1. Create a Sentry org/project; set `EXPO_PUBLIC_SENTRY_DSN` in Expo env vars.
2. Update `@sentry/react-native/expo` plugin `organization` / `project` in `app.json`.

### Other

1. Replace `public/og.png` and app icons under `assets/icons/`.
2. Update `public/.well-known/assetlinks.json` with your Android signing certificate SHA256 fingerprints.
3. Add Supabase MCP entries to `.cursor/mcp.json` if you use Cursor MCP (see [Supabase MCP docs](https://supabase.com/docs/guides/getting-started/mcp)).

## GitHub CI secrets

Configure these in **Settings → Secrets and variables → Actions** before CI deploy jobs work:

| Secret | Purpose |
|--------|---------|
| `SUPABASE_ACCESS_TOKEN` | Supabase CLI (types-check, migration deploy) |
| `SUPABASE_TEST_PROJECT_REF` | Test project ref (`develop` deploy) |
| `SUPABASE_TEST_DB_PASSWORD` | Test DB password |
| `SUPABASE_LIVE_PROJECT_REF` | Live project ref (`main` deploy + types-check env) |
| `SUPABASE_LIVE_DB_PASSWORD` | Live DB password |

The `types-check` job requires `SUPABASE_LIVE_PROJECT_REF` and `SUPABASE_ACCESS_TOKEN`.

## Documentation rebrand checklist

| Item | Status |
|------|--------|
| [README.md](README.md) — product description | Done |
| [CLAUDE.md](CLAUDE.md) — project overview | Done |
| [docs/supabase-environments.md](docs/supabase-environments.md) — project refs and URLs | Done |
| [docs/git-branching-strategy.md](docs/git-branching-strategy.md) — repo URL | Done |
| `src/lib/locales/en.ts` (then other locales) — user-facing copy | **Follow-up** (legal/share strings still reference Wandr) |

## Roadmap

| Phase | Focus |
|-------|--------|
| **1 (done)** | Copy platform, neutral identity, template docs |
| **2 (done)** | Strip sample product (guides, maps, navigation) and trim deps |
| **3 (done)** | `scripts/bootstrap-app.mjs` — one-command rename (slug, bundle, domains) |
| **4 (done)** | Minimal base Supabase schema (`profiles`, avatars, delete-account RPC) |
