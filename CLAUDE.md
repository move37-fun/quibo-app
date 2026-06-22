# CLAUDE.md – Quibo Development Guide

This document is the **development guide** for AI and developers working in the repo. For getting started (install, env, first run), see [README.md](README.md) and [TEMPLATE.md](TEMPLATE.md). **README** is for humans and setup; **CLAUDE.md** is for code layout, commands, conventions, and design system. Use it together with the rules in [.cursor/rules/](.cursor/rules/).

## Project Overview

**Quibo** is a cross-platform product app (Expo + React Native + Supabase + Material Design 3) built on the lean app-starter platform: auth, settings, i18n, components, CI/EAS, and a **minimal Supabase schema** (`profiles`, `user-avatars`, delete-account RPC). Product tables and screens are added on top. Runs on iOS, Android, and web (marketing site + app). Schema: [docs/db-structure.md](docs/db-structure.md).

**Tech stack:**

- **Expo 55** with **expo-router** (file-based routing)
- **React Native** with **React Native Paper**
- **Supabase** — Auth, database, realtime
- **TypeScript** (strict mode)
- **No map/navigation deps** — Phase 2 removed react-native-maps, MapLibre, react-leaflet, expo-location, and related packages.

## Essential Commands

```bash
# Development
npm start                 # Start Expo dev server with --lan (QR / device uses LAN IP; required for physical devices)
npm run start:ios         # expo start --lan --ios: Metro + simulator (LAN URLs for QR / devices)
npm run start:android     # expo start --lan --android: Metro + emulator (same)
npm run ios               # Native build + run on iOS simulator/device (use when native deps or prebuild changed). Physical device: set packager host via Xcode `REACT_NATIVE_PACKAGER_HOSTNAME` or `ios/<AppName>/ip.txt` (see README); rebuild after native changes.
npm run android           # Run on Android emulator/device
cd android && ./gradlew :app:assembleDebug   # Verify Android build (same as EAS) before pushing
npm run web               # Start for web

# Quality (run before opening a PR)
npm run ci:local          # Same as CI: lint + type-check + migrations:check + db:docs:check + ios:startup:guard + bundle:ios + expo doctor + test
npm run bundle:ios        # iOS JS bundle (`expo export --clear` → /tmp/quibo-app-ios-export); clears Metro cache so clean `npm ci` installs bundle reliably; catches Metro Release issues without Xcode
npm run build             # Web export (same as Vercel); run before PR if touching web/routing/build
npm run lint              # ESLint (errors fail CI; warnings—see below)
npm run i18n:literals:check # Detect unallowlisted user-facing hard-coded literals
npm run type-check        # TypeScript (tsc --noEmit)
npm test                  # Jest tests

# Supabase & env
npm run types:generate    # Regenerate Supabase types from production (your-live-project)
npm run types:generate:test  # From test project (your-test-project); local/develop only
npm run bootstrap:app     # After forking template: rename slug, bundle, domains (--help)
npm run env:init          # Once after clone: seed .env.development / .env.production from .env.*.example
npm run env:branch        # Sync .env from .env.development or .env.production (develop/main only)
                          # Dev client: .env.development overrides .env; use .env.development.local for live — see docs/supabase-environments.md §2
npm run migrations:push-test  # Deploy migrations to your-test-project (CI flow; needs Supabase CLI + env)
npm run version:bump -- patch   # Bump app.json + package.json semver (pass patch, minor, or major); CI does this on merge to develop
npm run patches:check       # Explicit patch-package integrity check (fails on drift)
```

**Node/npm baseline:** use `.nvmrc` (`nvm use`) so local Node matches CI. Repo expects Node 24.x (≥24.3.0) and npm 11.x (`package.json` engines + `.npmrc` engine-strict).

**ESLint:** `npm run lint` fails on **errors**. **Warnings** are handled per PR: fix worthwhile ones in code you touch; see [.cursor/rules/eslint-warnings.mdc](.cursor/rules/eslint-warnings.mdc) and [docs/prompts/pre-pr-cleanup.md](docs/prompts/pre-pr-cleanup.md) §7.

**CI** runs an explicit **patch-integrity gate** (`npm ci --ignore-scripts` then `npm run patches:check`), lint, type-check, migrations check, expo doctor, tests, and a **Supabase types check** on push/PR to `develop` and `main`. The types-check job runs `npm run types:generate` and fails if `src/lib/supabase-types.ts` is out of date (fix by running `npm run types:generate` locally and committing the file). **Migration deploy** jobs on push to `develop` and `main` run `supabase db push --yes --include-all` (test first, then live on `main`); follow [docs/prompts/pre-pr-cleanup.md](docs/prompts/pre-pr-cleanup.md) §10–§13 for migration PRs and develop→main promotion. Required PR status checks are listed in [docs/git-branching-strategy.md](docs/git-branching-strategy.md). Before opening a PR: merge the target branch into yours (`git fetch origin && git merge origin/develop`), resolve conflicts, then run `npm run ci:local`. Run `npm run build` if the PR touches web, routing, landing pages, or build config. See [docs/prompts/pre-pr-cleanup.md](docs/prompts/pre-pr-cleanup.md) for the full checklist.

**App version (develop):** On each push to `develop`, [.github/workflows/version-bump.yml](.github/workflows/version-bump.yml) bumps the marketing semver in [app.json](app.json) and syncs [package.json](package.json) — **patch** by default (e.g. `1.0.2` → `1.0.3`). For a **minor** or **major** bump, add the GitHub labels `release:minor` or `release:major` to the PR before merging (create the labels once in the repo if missing). The workflow skips when the tip commit is already `chore: bump version to …` so it does not loop. [eas.json](eas.json) uses `appVersionSource: "remote"` so EAS centrally manages native build numbers (`ios.buildNumber` and `android.versionCode`) while `expo.version` in the repo remains the marketing semver source of truth. If `develop` is ruleset-protected, the version-bump workflow must push as a **Ruleset bypass actor** (this repo: **Repository admin** via `VERSION_BUMP_PAT`). `github-actions[bot]` cannot be added to the bypass list. See [docs/git-branching-strategy.md](docs/git-branching-strategy.md) (Version bump on protected develop). Release notes: one row per marketing semver in [src/lib/release-notes.ts](src/lib/release-notes.ts), updated in the PR to `develop` that ships the work (`title` = next semver; web-visible by default). See [.cursor/rules/release-notes.mdc](.cursor/rules/release-notes.mdc).

**Testing:** Unit and component tests live under `src/__tests__/`: `lib/` (pure helpers), `hooks/`, `components/`, `screens/` (smoke tests), and `utils/` (e.g. `renderWithProviders`). Run them with `npm test`; `npm run ci:local` includes tests. Add new tests in the matching subfolder so the suite stays organized. Add tests under `src/__tests__/` matching the feature you build.

## Project Structure

```
quibo-app/
├── src/
│   ├── app/              # Expo Router routes and layouts (import screens from screens/, UI from components/)
│   ├── components/       # Reusable UI (buttons, dialogs, lists, chips, app bars, landing, etc.)
│   ├── constants/        # Theme, design tokens, app and navigation constants
│   ├── contexts/         # React context providers (auth, theme, language, etc.)
│   ├── features/        # Feature-specific modules (e.g. onboarding)
│   ├── hooks/            # Custom hooks
│   ├── lib/              # Utilities, Supabase client, i18n, shared helpers
│   └── screens/          # Full-page screen logic (used by app routes)
├── assets/               # Static app assets (icons, fonts, splash)
├── public/               # Web static files (og.png, press kit source); copied to dist. Press zip: build:press-kit → scripts/out/; served from external storage via EXPO_PUBLIC_PRESS_KIT_URL. Landing and press images can be served from Supabase Storage via EXPO_PUBLIC_LANDING_IMAGES_BASE_URL and EXPO_PUBLIC_PRESS_ASSETS_BASE_URL. Bump EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION and redeploy when replacing same-path Storage objects so CDN/browser caches refresh ([append-remote-assets-cache-query.ts](src/lib/append-remote-assets-cache-query.ts)).
├── docs/                 # Developer documentation
├── scripts/              # Build, CI, and utility scripts
├── supabase/             # Supabase CLI config, migrations (supabase/migrations/), Edge Functions (supabase/functions/)
├── .eas/                 # EAS Workflows (.eas/workflows/*.yml); eas.json at repo root
└── .cursor/              # Cursor rules and prompts
```

**Where to put things:** See **Navigation** for route groups in `src/app/`.

| If you're adding…              | Put it in…        |
| ------------------------------ | ----------------- |
| A new route or layout          | `src/app/`        |
| Reusable UI (button, dialog…)  | `src/components/` |
| M3 anchored tooltips (plain / rich) | `src/components/tooltips/` |
| Full-page screen logic         | `src/screens/`    |
| API client, i18n, shared utils | `src/lib/`        |
| Theme, tokens, app constants   | `src/constants/`  |
| React context providers        | `src/contexts/`   |
| Custom hooks                   | `src/hooks/`      |
| Developer docs                 | `docs/`           |

**Platform-specific code:** Use `.native.tsx`, `.web.tsx` (and optionally `.ios.tsx`, `.android.tsx`). Import normally; the bundler resolves the right file.

## Design System and Styling

The app uses **Material Design 3 (M3)** and shared design tokens. Avoid raw hex or magic numbers.

- **Theme and colors:** [src/constants/theme.ts](src/constants/theme.ts) — light/dark, primary, secondary, surface, semantic colors.
- **Design tokens:** [src/constants/design.ts](src/constants/design.ts) and [src/constants/tokens.ts](src/constants/tokens.ts) — `md.sys.*`, `md.comp.*`; use `getMdTokens(colorScheme)` for theme-aware UI.
- **Place list palette:** [src/constants/design.ts](src/constants/design.ts) defines `PLACE_LIST_PALETTE_ORDER` and `PLACE_LIST_PALETTE_HEX` (primary first, then nine colors in hue order); default for new lists is **primary** (app theme primary). [src/lib/place-lists.ts](src/lib/place-lists.ts) re-exports them for place list pins. [src/constants/place-list-themes.ts](src/constants/place-list-themes.ts) holds M3 theme data (primary/secondary/tertiary container and on-container tokens for light and dark) from Material Theme Builder exports plus app primary; the create/edit list form chips use each option’s **secondaryContainer** (background) and **onSecondaryContainer** (icon). See [docs/place-list-colors.md](docs/place-list-colors.md) for the three theme files and key-to-theme mapping.
- **When to use what:** Use `design.ts` (`spacing`, `borderRadius`, `typography`, etc.) for generic UI; use `md.sys.*` / `md.comp.*` from `tokens.ts` when implementing M3 specs or when you need scheme-aware tokens. See [.cursor/rules/use-design-tokens.mdc](.cursor/rules/use-design-tokens.mdc).
- **Components:** Prefer existing components in `src/components/` (buttons, dialogs, lists, chips, **tooltips** (`PlainTooltip`, `RichTooltip`, `WalkingDistanceEstimateHelpAffordance`, `StopsListModalEstimatedWalkingSummary` for Navigate/Compass stops-list ETA rows), etc.). See [.cursor/rules/prefer-src-components.mdc](.cursor/rules/prefer-src-components.mdc).

## Naming

- **Screens** (`src/screens/`): File names **snake_case**, no `_screen` suffix (e.g. `guide.tsx`, `account_edit.tsx`). Component names **PascalCase** with `Screen` suffix (e.g. `GuideScreen`, `AccountEditScreen`). Entity-first, Rails-style (show/new/edit). See [docs/naming-conventions.md](docs/naming-conventions.md) and [.cursor/rules/naming-conventions.mdc](.cursor/rules/naming-conventions.mdc).
- **Database tables:** **snake_case**, entity-first (e.g. `guides`, `guide_translations`, `places`, `place_translations`, `saved_places`, `guide_waypoints`).
- **Docs:** Lowercase hyphenated (e.g. `auth-setup.md`).
- **Git branches:** `main` / `develop` / optional **`prelaunch`** (pre-public fixes; branch fixes from `prelaunch`). PRs into `develop` and `main` use **merge commit only** (no squash/rebase merge; linear history off). See [docs/git-branching-strategy.md](docs/git-branching-strategy.md).

## Internationalization (i18n)

- All UI strings live in [src/lib/locales/](src/lib/locales/). **English** ([en.ts](src/lib/locales/en.ts)) is the source of truth.
- **All user-facing text in components and screens must come from translation keys in `src/lib/locales/`, not hard-coded strings.** When you add or change copy, add/update the string in `en.ts` first, then propagate it to the other locale files so all languages stay in sync.
- Temporary exceptions (e.g. short-lived debug labels) should be rare and must be cleaned up to use proper translation keys before merging.
- Use a calm, consistent tone (neutral or friendly; no alarm or blame).

## State and Data

- **Backend and auth:** **Supabase** client for auth, database, and realtime. No TanStack Query in this project.
- **App state:** **React Context** for theme, language, auth, and other app-wide state. Contexts live in `src/contexts/`.
- **AsyncStorage:** Use for app-specific persistence as you add features.


## Error Reporting

The app uses **Sentry** (`@sentry/react-native`) for crash and error reporting in production.

- **Configuration:** [src/lib/sentry.ts](src/lib/sentry.ts) centralizes Sentry init, EAS Update tagging, and user context helpers. Init is called at the top of [src/app/\_layout.tsx](src/app/_layout.tsx) before any component renders.
- **Error boundary:** The root layout wraps content in `Sentry.ErrorBoundary` with a fallback screen ([src/components/ErrorFallbackScreen.tsx](src/components/ErrorFallbackScreen.tsx)).
- **Auth breadcrumbs:** The `logAuthEvent` helper in `AuthContext` adds Sentry breadcrumbs so auth flow events appear in crash reports.
- **User context:** `setSentryUser` is called on sign-in/session restore; `clearSentryUser` on sign-out.
- **EAS environment variables:** Set `EXPO_PUBLIC_SENTRY_DSN` (DSN) and `SENTRY_AUTH_TOKEN` (for source map uploads) in **Expo Dashboard → Project → Environment variables** for all environments (production, preview, development). EAS Build automatically uploads source maps when `SENTRY_AUTH_TOKEN` is set.
- **Local Xcode Archive:** The same Sentry wrapper runs during **Product → Archive**. Without `SENTRY_AUTH_TOKEN`, `sentry-cli` fails the phase (“Auth token is required”). Use a **gitignored** `ios/.xcode.env.local`: copy [docs/ios-xcode-env.local.example](docs/ios-xcode-env.local.example) to `ios/.xcode.env.local` after prebuild. The example defaults to `SENTRY_DISABLE_AUTO_UPLOAD=true` so local archives succeed without secrets; use `SENTRY_ALLOW_FAILURE=true` or `SENTRY_AUTH_TOKEN` only if you need upload from Xcode.
- **EAS Update source maps:** When publishing OTA updates, upload source maps with `npm run update:production` or `npm run update:preview` (chains `eas update` with `npx sentry-expo-upload-sourcemaps dist`).
- **Sentry plugin:** Configured in [app.json](app.json) via `@sentry/react-native/expo`; update `organization` and `project` with your Sentry org/project slugs.
- **Patch:** [patches/@sentry+react-native+8.3.0.patch](patches/@sentry+react-native+8.3.0.patch) fixes Metro bundling with Expo 55 + React Compiler (avoids `Cannot read properties of undefined (reading 'match')` in `determineDebugIdFromBundleSource` and passes through Expo's artifacts format).
- **Expo (iOS):** [patches/expo+55.0.24.patch](patches/expo+55.0.24.patch) forces the 3-parameter `RCTRootViewFactory` / `ExpoReactRootViewFactory` API (no `devMenuConfiguration` passthrough) so New Architecture + RN 0.83 avoids RN/Expo dev-menu symbol conflicts; same intent as the former `expo+55.0.14` patch, regenerated for SDK 55.0.24.
- **React Native Animated:** [patches/react-native+0.83.4.patch](patches/react-native+0.83.4.patch) guards `AnimatedNode.__callListeners` when `_listeners` is missing or not a Map (avoids `forEach` crash during `AnimatedWithChildren` listener propagation to malformed child nodes; seen with React Compiler + complex animated graphs).
- **patch-package and Expo bumps:** Patches under `patches/` are tied to exact resolved package versions (`expo`, `expo-updates`, `@expo/cli`, etc.). After `npx expo install --fix` or bumping those packages, run `npx patch-package <package-name>` so filenames match `node_modules` and postinstall stays warning-free; merge edits if upstream files changed.

## Navigation

- **expo-router** with file-based routes under `src/app/`.
- **Route groups:** `(landing)/` marketing pages; `(tabs)/` Home + Account; `(auth)/` sign-in flows; `(settings)/` account and preferences.
- **Web:** Root (`/`) is the marketing landing. Native: root redirects to the tabbed app.
- **Auth deep links:** On **native**, use `quiboapp://reset-password` and `quiboapp://auth/verify-email` (and `?context=confirm` variant). Web uses HTTPS from [APP_PUBLIC_URL](src/constants/app.ts) (e.g. `https://quibo.co.uk/verify-email`). Add these to Supabase Dashboard → Auth → Redirect URLs.

## Supabase and Migrations

This project uses **two Supabase projects**: test (your-test-project) for `develop`, live (your-live-project) for `main`.

- Apply migrations on **test** first, then on **production** so both schemas stay in sync.
- After applying a migration to production that changes the schema, run `npm run types:generate` so TypeScript types match the live schema.
- Every migration that adds or changes **tables, columns, views/materialized views, functions, or RLS policies** must include matching PostgreSQL comments (`COMMENT ON TABLE/COLUMN/VIEW/MATERIALIZED VIEW/FUNCTION/POLICY`) in the same migration. If behavior/shape changes, update [docs/db-structure.md](docs/db-structure.md) and keep [docs/verification-guide.md](docs/verification-guide.md) checks passing (no undocumented objects and no `TODO:` placeholders).
- **CI** enforces that `src/lib/supabase-types.ts` is up to date on push/PR to `develop` and `main`; if the job fails, run `npm run types:generate` and commit the updated file. A Husky pre-push hook runs the same generate (and, for main, checks the file) so you can fix types before pushing.
- See [.cursor/rules/supabase-two-projects-migrations.mdc](.cursor/rules/supabase-two-projects-migrations.mdc), [.cursor/rules/db-documentation-required.mdc](.cursor/rules/db-documentation-required.mdc), and [docs/supabase-environments.md](docs/supabase-environments.md).

**Edge Functions** live in `supabase/functions/`. The **delete-account** function ([supabase/functions/delete-account/index.ts](supabase/functions/delete-account/index.ts)) clears all Storage objects owned by the user (via RPC `get_storage_object_keys_by_owner` from migration `20260305100000_delete_account_storage_objects_by_owner.sql`), then calls `auth.admin.deleteUser()`. Profile and public data (guides, etc.) are removed by ON DELETE CASCADE from `auth.users`. **You must apply that migration and deploy the function to both your-test-project and your-live-project** so delete account works in both environments. Deploy with Supabase CLI: `supabase functions deploy delete-account` (deploy to test first, then production), or via the Supabase MCP `deploy_edge_function` tool.

## EAS and native builds

iOS and Android builds and store submissions use **EAS Build**, **EAS Submit**, and optionally **EAS Update**. Workflows are defined in [.eas/workflows/](.eas/workflows/) and run on Expo’s infrastructure when the Expo GitHub App is connected.

**Branch behavior:**

- **develop** — [.eas/workflows/deploy-develop.yml](.eas/workflows/deploy-develop.yml) runs on every push. It builds **preview** (beta) for iOS and Android and submits to TestFlight and Google Play beta. The development profile remains in [eas.json](eas.json) for manual builds (`eas build --profile development`); to run development builds in the workflow again, uncomment the development jobs in the workflow file. Store-facing **semver** comes from `expo.version` in the repo, while native build numbers are auto-incremented from EAS remote state (`cli.appVersionSource` is `remote`) on preview/production profiles to avoid duplicate uploads.
- **main** — [.eas/workflows/deploy-production.yml](.eas/workflows/deploy-production.yml) runs on every push. It fingerprints the project; if a matching production build already exists, it publishes an **EAS Update** (OTA) only. If not, it builds production and submits to the App Store and Play Store.

**Submission artifact safety:** Submit jobs must use the `build_id` output from the build job in the same workflow run (for example, `needs.build_android_preview.outputs.build_id` and `needs.build_android.outputs.build_id`) and should be guarded with `if` checks so they fail closed when no fresh build exists. Do not wire CI to upload ad-hoc local `.aab` files via direct `fastlane supply --aab ...`; that can re-submit stale artifacts and hit duplicate Android `versionCode` errors.

**Build and submit profiles** ([eas.json](eas.json)):

- **Node on EAS Build** — The `base` profile sets `node` to match [`.nvmrc`](.nvmrc) (EAS defaults to Node 20 otherwise; `npm ci` fails with `EBADENGINE`). `npm` cannot be set in `eas.json`; the image bundles npm for that Node version. If `engines.npm` still fails on EAS, use an `eas-build-pre-install` script to upgrade npm. All build profiles `extends: "base"`.
- **production** — Public release (store build, autoIncrement; submit to App Store and Play production).
- **preview** — Beta for users (store build; submit to TestFlight and Play beta).
- **development** — Internal testing (development client, internal distribution; no submit). Not currently built by the develop workflow (jobs commented out); use `eas build --profile development` for manual builds.

**iOS dSYM artifacts:** **preview** and **production** set `ios.buildArtifactPaths: ["ios/build/*"]` in [eas.json](eas.json) so EAS includes Gym outputs (including `*.dSYM`) in **Download build artifacts** on expo.dev for `atos`/Xcode symbolication; match the dSYM UUID to the crash `.ips` `usedImages` entry.

**EAS environment variables:** Configure in **Expo dashboard → Project → Environment variables** for the three environments (`production`, `preview`, `development`). Set e.g. `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` and any other app env so that production uses your-live-project and preview/development use your-test-project. [eas.json](eas.json) **preview** and **production** build profiles set `"environment": "preview"` / `"environment": "production"` so EAS Build uses the same variable sets as **`eas update --environment …`** (required for Expo SDK 55+). Workflow jobs set `environment: production` or `preview` or `development` so the correct values are injected at build time.

**Android build and dependency resolution:** To verify the Android build locally (e.g. before pushing to avoid EAS failures), run `cd android && ./gradlew :app:assembleDebug` or `npm run android`. If Android dependency resolution fails (e.g. Bouncy Castle, JitPack 521), ensure [android/build.gradle](android/build.gradle) resolves `org.bouncycastle` from Maven Central (e.g. via `exclusiveContent`); Bouncy Castle is not on JitPack.

**iOS startup lifecycle:** Use Expo's default iOS lifecycle. The legacy scene patch plugin [plugins/withIosSceneLifecycle.js](plugins/withIosSceneLifecycle.js) is deprecated and intentionally kept as a no-op. Do not re-enable it in [app.json](app.json). Guard this invariant with `npm run ios:startup:guard`, which enforces both Metro localhost fallback and bundled `ip.txt` fallback in `ios/Quibo/AppDelegate.swift`.

**Xcode Release bundling:** After `npx expo prebuild`, [plugins/withIosXcodeEnvNodeBinary.js](plugins/withIosXcodeEnvNodeBinary.js) sets `ios/.xcode.env` so `NODE_BINARY` is the absolute path to the Node that ran prebuild (`process.execPath`). Xcode build phases use a minimal `PATH`, so the template default `export NODE_BINARY=$(command -v node)` can fail and break Metro during Release bundles. Run `npm run bundle:ios` before archiving if you change JS deps or Metro config; `ios/` remains gitignored—regenerate with prebuild so the plugin applies. For **local Archive**, also copy [docs/ios-xcode-env.local.example](docs/ios-xcode-env.local.example) → `ios/.xcode.env.local` so Sentry’s bundle step does not require a token (see **Error Reporting** → Local Xcode Archive).

**Before first run:** iOS submit in [eas.json](eas.json) uses App Store Connect app ID 6759956254; set your own numeric app ID there if you fork. Ensure Apple and Google credentials are configured in the Expo project for EAS Submit.

**EAS Update:** Store profiles (preview/production) ship with **expo-updates** enabled. **`eas update` requires `--environment`** (SDK 55+); use `npm run update:preview` or `npm run update:production` so flags stay correct. Keep **update branch/channel** aligned with [eas.json](eas.json) (`channel` `preview` / `production` and [.eas/workflows/deploy-production.yml](.eas/workflows/deploy-production.yml) `params.branch`). Before publishing OTA, confirm **preview** and **production** env vars on expo.dev include every `EXPO_PUBLIC_*` value the bundle needs (same as store builds). **Retest** on a real device after enabling: cold-start TestFlight/preview build several times (historical `launchAssetUrl` crash); then publish a trivial OTA and verify apply. If the project was never configured: `eas update:configure --environment production`. If update jobs in deploy-production fail, see Expo’s workflow **update** job docs or remove those jobs until fixed.

## Work Ethics and Organization

- **Fix at cause** — Fix the root cause, not symptoms; no band-aids. See [.cursor/rules/fix-at-cause.mdc](.cursor/rules/fix-at-cause.mdc).
- **One fix at a time** — One change, validate, then iterate; if the fix fails, undo before trying again. See [.cursor/rules/debug-one-fix-at-a-time.mdc](.cursor/rules/debug-one-fix-at-a-time.mdc).
- **Summarize in detail** — Summaries must be concrete and actionable. See [.cursor/rules/detailed-summarization.mdc](.cursor/rules/detailed-summarization.mdc).
- **Be better, not just helpful** — Prefer correct over polite, precise over verbose. See [.cursor/rules/dont-be-helpful-be-better.mdc](.cursor/rules/dont-be-helpful-be-better.mdc).
- **Reuse and consistency** — Prefer `src/components/` and design tokens; keep README and in-app help articles in sync when features change. See [.cursor/rules/readme-check-and-update.mdc](.cursor/rules/readme-check-and-update.mdc) and [.cursor/rules/help-articles-sync.mdc](.cursor/rules/help-articles-sync.mdc).
- **Document intent** — Comment non-obvious logic and keep comments in sync with code. See [.cursor/rules/comment-on-changes.mdc](.cursor/rules/comment-on-changes.mdc).
- **Document database objects** — New/changed tables, columns, and policies must be documented with SQL comments and docs updates. See [.cursor/rules/db-documentation-required.mdc](.cursor/rules/db-documentation-required.mdc).

### Agent behavioral guidelines (Karpathy)

- **Think before coding** — State assumptions; ask when unclear; surface tradeoffs. See [.cursor/rules/karpathy-guidelines.mdc](.cursor/rules/karpathy-guidelines.mdc).
- **Simplicity first** — Minimum code for the request; no speculative features or abstractions.
- **Surgical changes** — Touch only what the task requires; clean up orphans your diff created.
- **Goal-driven execution** — Define verifiable success criteria before implementing (tests, repro steps, `npm run ci:local` where applicable).

## Key Files Reference

| Purpose                                       | Location                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Theme                                         | `src/constants/theme.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Design tokens                                 | `src/constants/design.ts`, `src/constants/tokens.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Routes / app entry                            | `src/app/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Supabase types                                | `src/lib/supabase-types.ts` (generated). Table row types (Guide, Profile, Place, etc.) are aliased in `src/lib/supabase.ts` — import those from `supabase`, not from supabase-types.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Locales (i18n)                                | `src/lib/locales/` (en.ts = source of truth)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Landing / press assets                        | When `EXPO_PUBLIC_LANDING_IMAGES_BASE_URL` or `EXPO_PUBLIC_PRESS_ASSETS_BASE_URL` is set, landing hero/feature images and press page assets load from those URLs (e.g. Supabase Storage) instead of the bundle. Set `EXPO_PUBLIC_REMOTE_ASSETS_CACHE_VERSION` and increment it when replacing in-place objects so clients bypass stale caches; applied to landing URLs, press asset URLs, and `EXPO_PUBLIC_PRESS_KIT_URL` when https. See [append-remote-assets-cache-query.ts](src/lib/append-remote-assets-cache-query.ts), [LandingHomeContent.tsx](src/components/landing/LandingHomeContent.tsx), [PressKitContent.tsx](src/components/landing/PressKitContent.tsx). |
| Place list icon tags                          | `src/lib/place-list-icon-tags.ts` (generated by `npm run generate:icon-tags` from MDI meta; used for icon picker category filter)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Place list form (create/edit)                 | [src/components/places/PlaceListForm.tsx](src/components/places/PlaceListForm.tsx) — shared form used by place-list/new and place-list/[id]/edit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Release notes                                 | [src/lib/release-notes.ts](src/lib/release-notes.ts) — one entry per `expo.version` (newest first); web changelog + store "What's New"; omit `showOnWeb` for web (default); `showOnWeb: false` hides from web; optional `storeSummary` for store text. Rule: [.cursor/rules/release-notes.mdc](.cursor/rules/release-notes.mdc)                                                                                                                                                                                                                                                                                                                                           |
| Pre-launch QA                                 | [docs/pre-launch-checklist.md](docs/pre-launch-checklist.md) — manual review and test matrix before production store / public web                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Supabase envs                                 | [docs/supabase-environments.md](docs/supabase-environments.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| EAS workflows                                 | `.eas/workflows/` (deploy-develop.yml, deploy-production.yml)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| EAS config                                    | [eas.json](eas.json)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| App version bump (develop)                    | [.github/workflows/version-bump.yml](.github/workflows/version-bump.yml), [scripts/bump-app-version.mjs](scripts/bump-app-version.mjs)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| iOS startup guard                             | [scripts/check-ios-startup-guard.mjs](scripts/check-ios-startup-guard.mjs)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Xcode Node for bundles                        | [plugins/withIosXcodeEnvNodeBinary.js](plugins/withIosXcodeEnvNodeBinary.js) (writes `ios/.xcode.env` on prebuild)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Xcode local overrides (Sentry, optional Node) | [docs/ios-xcode-env.local.example](docs/ios-xcode-env.local.example) → copy to `ios/.xcode.env.local` (gitignored)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Sentry config                                 | [src/lib/sentry.ts](src/lib/sentry.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| RN Animated (React Compiler)                  | [src/hooks/useAnimatedValue.ts](src/hooks/useAnimatedValue.ts) — with `experiments.reactCompiler` in [app.json](app.json), use this hook (`useState(() => new Animated.Value(n))` inside) instead of `useRef` lazy init or `useRef(new Animated.Value(n)).current` so nodes keep valid internal listener state (avoids `_listeners.forEach` crashes during animations).                                                                                                                                                                                                                                                                                                   |
| Naming                                        | [docs/naming-conventions.md](docs/naming-conventions.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

## Cursor Rules

When working in this repo, follow the rules in **`.cursor/rules/`**. They are either always applied or applied by file pattern (globs). **CLAUDE.md** (this file) is the project guide; the rules add mandatory behavior (Karpathy guidelines, fix at cause, one fix at a time, tokens, components, README/help, DB object documentation, comments). For the full rules index and format (frontmatter, body template), see [docs/cursor-rules.md](docs/cursor-rules.md).

When adding commands or changing structure/conventions, update this file and ensure README links here instead of duplicating.
