# Quibo — Expo + Supabase + M3 App

A cross-platform app built with Expo and React Native. Quibo runs on iOS, Android, and web from a single codebase, with auth, settings, i18n, Material Design 3 components, Supabase workflows, and CI/EAS pipelines already in place.

**New here?** Read [TEMPLATE.md](TEMPLATE.md) for the day-1 checklist (Supabase, Expo, Sentry, CI secrets). Development conventions and commands: [CLAUDE.md](CLAUDE.md).

> **Note:** The base ships a lean app (auth, settings, landing) and a **minimal Supabase schema** (`profiles` + avatars). Quibo's product tables and screens are added on top — see [docs/db-structure.md](docs/db-structure.md).

## Platform features

- **Auth** — Sign up, sign in, email verification, delete account, and account management via Supabase
- **Settings** — Account edit, security, preferences, appearance, language
- **i18n** — Multi-language app microcopy ([`src/lib/locales/`](src/lib/locales/))
- **Design system** — M3 tokens, React Native Paper, reusable components under [`src/components/`](src/components/)
- **Landing shell** — Marketing layout (hero, about, help, terms, privacy) for web
- **CI / EAS** — Lint, type-check, tests, migration hygiene, preview builds on `develop`, production on `main`

## Tech Stack

- [Expo](https://expo.dev) 55 with [expo-router](https://docs.expo.dev/router/introduction/) (file-based routing)
- [React Native](https://reactnative.dev) with [React Native Paper](https://callstack.github.io/react-native-paper/)
- [Supabase](https://supabase.com) — Auth, database, and realtime
- [TypeScript](https://www.typescriptlang.org/)

## Prerequisites

- **Node.js 24.x** (≥24.3.0) and **npm 11.x** (use `.nvmrc`: `nvm use`)
- **Expo CLI** (optional; you can use `npx expo`)
- **Supabase project** — for auth and data ([supabase.com](https://supabase.com))
- For native builds: **Xcode** (iOS) and/or **Android Studio** (Android)

## Installation

1. **Clone the repository**

   ```bash
   git clone https://github.com/move37-fun/quibo-app.git
   cd quibo-app
   ```

   _This repo is the Quibo product app (forked from the app-starter template). You do not need GitHub “Use this template” unless you are spinning up a separate project._

2. **Install dependencies**

   ```bash
   npm ci
   ```

3. **Bootstrap your app identity** (slug, bundle ID, domains, display name)

   Skip this step if `app.json` already shows Quibo identity. To rename again, add `--force` (see [TEMPLATE.md — Bootstrap](TEMPLATE.md#bootstrap)).

   ```bash
   npm run bootstrap:app -- \
     --name "Quibo" \
     --slug quibo-app \
     --bundle com.move37.quibo \
     --url https://quibo.co.uk \
     --yes
   ```

4. **Configure environment**

   Copy the example env file and set your Supabase credentials:

   ```bash
   cp .env.example .env
   ```

   Edit `.env` and set:
   - `EXPO_PUBLIC_SUPABASE_URL` — Your Supabase project URL (e.g. `https://your-project.supabase.co`)
   - `EXPO_PUBLIC_SUPABASE_ANON_KEY` — Your Supabase publishable (anon) key from **Settings → API**
   - `EXPO_PUBLIC_APP_ENV` — Optional; e.g. `development` or `production`
   See [.env.example](.env.example) and [docs/auth-setup.md](docs/auth-setup.md) for details. **Do not commit `.env`** (it is in `.gitignore`).

   **Web / Open Graph:** For link previews (Twitter, Slack, etc.), add an image at [public/og.png](public/og.png) (recommended 1200×630). See [public/README.md](public/README.md). Optionally set `EXPO_PUBLIC_APP_URL` if your site is served from a different domain.

   To use a **test** Supabase database on the `develop` branch and **live** on `main`, see [docs/supabase-environments.md](docs/supabase-environments.md). Run `npm run env:init` once to create `.env.development` and `.env.production` from the example templates, fill in credentials, then `npm run env:branch` after switching branches to sync `.env`. In **development** (`expo start`), `.env.development` overrides `.env`; to use the **live** project in the simulator, copy `.env.production` to **`.env.development.local`** (see that doc).

5. **Start the app**

   ```bash
   npm start
   ```

   In the terminal you can then:
   - Press **i** for iOS simulator
   - Press **a** for Android emulator
   - Press **w** for web
   - Or scan the QR code with [Expo Go](https://expo.dev/go) (with limitations; a [development build](https://docs.expo.dev/develop/development-builds/introduction/) is recommended for full features)

   **One-liner (recommended with a development build):** `npm run start:ios` or `npm run start:android` starts Metro and opens the simulator/emulator so the app always receives a packager URL (avoids "No script URL provided" when opening the installed app without Metro).

## Usage

### Key scripts

- **Start dev server:** `npm start` (runs `expo start --lan` so QR and physical devices use your Mac's LAN URL) — then press **i** (iOS), **a** (Android), or **w** (web)
- **Metro + simulator/emulator:** `npm run start:ios` or `npm run start:android` (single command; avoids launching the dev build without Metro)
- **Platforms:** `npm run ios`, `npm run android`, `npm run web`
- **Local Xcode Archive (Release):** After `npx expo prebuild`, copy [docs/ios-xcode-env.local.example](docs/ios-xcode-env.local.example) to `ios/.xcode.env.local` so the Sentry bundle step does not fail without `SENTRY_AUTH_TOKEN` (see [CLAUDE.md](CLAUDE.md) § Error Reporting).
- **Before opening a PR:** `npm run ci:local` (lint + type-check + migrations check + DB docs check + iOS startup guard + iOS JS bundle check + expo doctor + tests). Full checklist: [docs/prompts/pre-pr-cleanup.md](docs/prompts/pre-pr-cleanup.md). Two Supabase DBs and migrations: [docs/supabase-environments.md](docs/supabase-environments.md).
- **App version:** Merges to `develop` bump `app.json` / `package.json` semver automatically (patch unless the PR has `release:minor` or `release:major`); see [CLAUDE.md](CLAUDE.md) and [docs/git-branching-strategy.md](docs/git-branching-strategy.md)
- **Check i18n literals:** `npm run i18n:literals:check` (flags unallowlisted user-facing hard-coded literals)

**Stopping Metro:** In the terminal where Metro is running, press **Ctrl+C**. If the process doesn't exit, kill whatever is using port 8081 only when something is listening: `lsof -t -i :8081 | xargs kill` (macOS/Linux). The "kill: not enough arguments" message usually means nothing was on 8081 (Metro already stopped).

**Xcode: `build.db` / "database is locked":** Another `xcodebuild` or Xcode (build, index, analyze) is using the same **DerivedData** folder, or a previous build left the SQLite build DB locked. **Fix:** Quit Xcode, stop every `expo run:ios` / `xcodebuild` / CI job touching this project, then retry. If it persists, delete this app's Derived Data and build once: `rm -rf ~/Library/Developer/Xcode/DerivedData/Quibo-*` (only when no iOS build is running), or delete the **Quibo-…** folder under **Xcode → Settings → Locations → Derived Data**.

**Development build: "No script URL provided" / `unsanitizedScriptURLString = (null)` (iOS):** In development, the native binary loads JavaScript from **Metro**; it does not ship an embedded dev bundle. React Native's default resolver can still return **no URL** if Metro's `/status` check fails (e.g. slow start) even though Metro is about to be ready; the repo's **`ios/Quibo/AppDelegate.swift`** keeps a localhost fallback plus a bundled `ip.txt` host fallback for physical devices. You still need Metro running; prefer **`npm run start:ios`**, or `npm start` then **i**, or keep `npx expo run:ios` running—cold-launching after stopping the dev server will fail. **Physical device:** keep **`ios/Quibo/ip.txt`** up to date (one line: your Mac's LAN IP), include **`ip.txt`** in **Copy Bundle Resources**, and rebuild. You can also set **`REACT_NATIVE_PACKAGER_HOSTNAME`** in the **Xcode Run** scheme environment. Also: `npm start` uses **`--lan`**; allow **Local Network** for the app; use the **`exp://…`** URL from Metro if QR fails; or **`npx expo start --tunnel`** if LAN is blocked. Guardrail: `npm run ios:startup:guard` enforces both fallback blocks so prebuild/template changes cannot silently remove them.

**Full command reference:** [CLAUDE.md](CLAUDE.md).

**Install warnings:** During `npm install` you may see npm deprecation warnings (e.g. `glob`, `rimraf`, `whatwg-encoding`). These come from transitive dependencies (Jest, Expo, Babel, etc.) and do not block build or Vercel deploy. To track a specific package, run `npm ls <package-name>`.

### Test CI locally

Run `npm run ci:local` for lint, type-check, migration checks, DB docs checks, iOS startup guard checks, iOS bundle export (`npm run bundle:ios`), expo doctor, and tests (no secrets needed). CI also runs an explicit patch-integrity gate (`npm ci --ignore-scripts` + `npm run patches:check`) so dependency drift and patch mismatches fail fast. Unit tests are Jest-based and live under `src/__tests__/`; see [CLAUDE.md](CLAUDE.md) for the test layout and how to add tests. To deploy migrations to the test database (same as CI on push to `develop`), use [Supabase CLI](https://supabase.com/docs/guides/cli) and set `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`, `SUPABASE_DB_PASSWORD` (or copy `.env.ci.example` to `.env.ci`); then run `npm run migrations:push-test`. See [CLAUDE.md](CLAUDE.md) for details.

### Regenerating Supabase types

After schema changes on production (live Supabase), set `SUPABASE_LIVE_PROJECT_REF` and run `npm run types:generate` to overwrite `src/lib/supabase-types.ts`. For test-only types, see [Supabase environments](docs/supabase-environments.md#4-regenerating-typescript-types).

## Project Structure

```
quibo-app/
├── src/
│   ├── app/              # Expo Router routes and layouts (import screens from screens/, UI from components/)
│   ├── components/       # Reusable UI (buttons, dialogs, lists, chips, app bars, landing, etc.)
│   ├── constants/        # Theme, design tokens, app and navigation constants
│   ├── contexts/         # React context providers (auth, theme, language, etc.)
│   ├── features/         # Feature-specific modules (e.g. onboarding)
│   ├── hooks/            # Custom hooks
│   ├── lib/              # Utilities, Supabase client, i18n, shared helpers
│   └── screens/          # Full-page screen logic (used by app routes)
├── assets/               # Static app assets (icons, fonts, splash)
├── public/               # Web static files (og.png, press kit source, .well-known); copied to dist. Press zip: npm run build:press-kit → scripts/out/; served from external storage (EXPO_PUBLIC_PRESS_KIT_URL)
├── docs/                 # Developer documentation (setup, DB, deployment, debugging); see Documentation below
├── scripts/              # Build, CI, and utility scripts
├── patches/              # patch-package patches for dependencies
├── supabase/             # Supabase CLI config, migrations (supabase/migrations/), Edge Functions (supabase/functions/)
├── .github/              # GitHub workflows and config
├── .cursor/              # Cursor rules and prompts
├── .env.example          # Example environment variables
└── app.json              # Expo config
```

For where to put new code and conventions, see [CLAUDE.md](CLAUDE.md).

## Naming and workflow

- **Naming:** [docs/naming-conventions.md](docs/naming-conventions.md).
- **Conventions and where to put code:** [CLAUDE.md](CLAUDE.md).
- **Workflow:** Branch from `develop` (or from **`prelaunch`** for pre-public fixes—see [docs/git-branching-strategy.md](docs/git-branching-strategy.md)); run `npm run ci:local` before opening a PR; add or update tests as needed; use conventional commit messages.

## Design system

The app uses **Material Design 3** and design tokens; see [CLAUDE.md](CLAUDE.md) for tokens and component usage.

## Documentation

**Setup and auth**

- [Auth setup](docs/auth-setup.md) — Supabase auth and env configuration
- [Supabase environments](docs/supabase-environments.md) — Test vs live database (develop vs main branch); includes [release checklist](docs/supabase-environments.md#release-checklist) (deploy app, apply migrations to live, regenerate types)
- [Email verification](docs/email-verification-setup.md) — Email verification flow
- [i18n setup](docs/i18n-setup.md) — Internationalization and UI translations
- **Translations and tone** — All UI strings live in [src/lib/locales/](src/lib/locales/). **English** ([en.ts](src/lib/locales/en.ts)) is the reference language: copy is written in a calm, consistent tone (neutral or friendly; no alarm or blame). Other locales translate from English and should match that tone. When adding or changing strings, update `en.ts` first, then the other locale files; see [CLAUDE.md](CLAUDE.md) and [docs/i18n-setup.md](docs/i18n-setup.md) for rules on using translation keys.

**Database**

- [Database structure](docs/db-structure.md) — Schema and tables
- [Database verification guide](docs/verification-guide.md) — Commands and queries to verify schema and types
- [Database structure review](docs/database-structure-review.md) — Performance review (query costs, indexes)
- [Naming conventions](docs/naming-conventions.md) — Database tables, screens, and file naming
- [Database table naming (translations)](docs/database-table-naming-translations.md) — Translations vs localizations
- [Place translations setup](docs/place-translations-setup.md) — Place translations table

_Legacy from the upstream template (not active Quibo product docs until those features ship): [place-translations-setup.md](docs/place-translations-setup.md), [offline-testing-guide.md](docs/offline-testing-guide.md), [walking-distance-model.md](docs/walking-distance-model.md)._

**Deployment and ops**

- [Pre-launch checklist](docs/pre-launch-checklist.md) — Manual QA and release review before production / public web
- [Vercel develop/test workflow](docs/vercel-develop-test-workflow.md) — Vercel and branch workflows
- **Native (iOS/Android):** Builds and store submissions are automated via [EAS Workflows](https://docs.expo.dev/eas/workflows/) (`.eas/workflows/`). Push to `develop` → preview and development builds (preview submitted to TestFlight and Play beta); push to `main` → production build and submit or OTA update. See [CLAUDE.md](CLAUDE.md#eas-and-native-builds) for profiles and env vars.
- [Mailgun setup](docs/mailgun-setup.md) — SMTP for email verification

**Debugging and testing**

- [Performance optimization](docs/performance-optimization.md) — Indexes, caching, and animation performance
- [Offline testing](docs/offline-testing-guide.md) — Testing offline behaviour
- [How to debug offline](docs/how-to-debug-offline.md) — Offline debugging
- [iOS simulator known issues](docs/ios-simulator-known-issues.md) — e.g. CoreHaptics log noise

**Process**

- [Git branching strategy](docs/git-branching-strategy.md) — Branch strategy and release flow
- [Cursor rules](docs/cursor-rules.md) — Rules index and format for `.cursor/rules/`

**Other:** [docs/archive/](docs/archive/) for historical runbooks; [docs/sql/](docs/sql/) for one-off SQL repair scripts and test data.

## Contributing

1. **Branch** — Create a feature or fix branch from `develop`, or from **`prelaunch`** when stacking fixes before public launch. See [docs/git-branching-strategy.md](docs/git-branching-strategy.md).
2. **Code** — Follow the existing style. Run `npm run ci:local` (lint + type-check + migrations check + iOS bundle + expo doctor + tests) before opening a PR. Use the [pre-PR cleanup checklist](docs/prompts/pre-pr-cleanup.md) (migrations, types, release steps) and [Supabase environments](docs/supabase-environments.md) when schema or two-DB workflow is involved.
3. **Tests** — Add or update tests as needed; run with `npm test`.
4. **Commit** — Use clear, conventional commit messages.
5. **Open a PR** — Target `develop` or `main` as per your workflow. CI runs lint, type-check, expo doctor, and tests on push/PR.

## License

Proprietary. See your organization's policy for use and distribution.

---

Built with [Expo](https://expo.dev).
