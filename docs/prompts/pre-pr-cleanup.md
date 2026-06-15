# Pre-PR cleanup

Before we commit, push, and open a PR to merge into **develop** (or **[TARGET_BRANCH]**), run this checklist on the current branch's changes:

1. **Comments** — Add or update comments in changed areas (screens, hooks, auth, preferences): JSDoc for public APIs, brief comments for non-obvious logic (workarounds, platform-specific behavior, refetch/prevent-remove reasons). Don't comment the obvious.

2. **Design tokens** — In changed UI code, replace raw numbers (padding, margin, fontSize, borderRadius, colors) and magic values with tokens from `src/constants/design.ts` or `src/constants/tokens.ts`. Prefer existing components from `src/components/`.

3. **Translations** — Ensure all new/changed UI strings are in `src/lib/locales/en.ts` and propagated to all other locale files. Run `npm run i18n:literals:check` to catch unallowlisted user-facing hard-coded literals. Remove unused translation keys: confirm each key is referenced in `src/` (excluding `src/lib/locales/`), then remove from `src/lib/locales/types.ts` and every locale file. Keep help content in sync if you changed it.

4. **Clean/refactor** — Remove dead code (unused imports/variables), fix naming to match project conventions, and simplify where it helps readability. One change at a time; validate after each.

5. **Docs** — Update README if setup, features, scripts, or structure changed. Update CLAUDE.md if commands, structure, conventions, or key paths changed. Don't duplicate CLAUDE in README.

5a. **Android map basemap (when the PR touches `map-tiles.ts`, `useMapLibreStyleUrl`, or `*MapView.android.tsx`)** — Run the manual matrix in [docs/testing/android-map-basemap-qa.md](../testing/android-map-basemap-qa.md) on a device with `EXPO_PUBLIC_MAPTILER_KEY`. Paste the **PR test plan snippet** from that file’s Sign-off section into the PR description.

5b. **Release notes (PRs to `develop` with user-visible changes)** — Add or update a row in `src/lib/release-notes.ts`: `title` = next `expo.version` (current `develop` semver + bump level from PR labels), user-facing `description`, omit `showOnWeb` unless the entry must be web-hidden. See `.cursor/rules/release-notes.mdc`.

6. **Sync with target branch** — Before pushing: `git fetch origin` and `git merge origin/develop` (or your target branch). Resolve any conflicts locally. Re-run `npm run ci:local` after resolving so the merged state passes.

6b. **Runtime baseline (before dependency/CI commands)** — Run `nvm use` first and verify your runtime matches repo expectations (Node 24.x per `.nvmrc`, npm 11.x). Do this before `npx expo install --fix`, `npm install`, and `npm run ci:local`.

7. **CI** — Run `npm run ci:local`. Fix any **lint errors** and type errors at the cause; fix failing tests. No broad lint disables.

   **Expo doctor drift** — If `expo-doctor` reports Expo SDK patch mismatches, run `npx expo install --fix`, then rerun `npm run ci:local`.

   **Patch-package drift after dependency updates** — If a dependency bump changes a package we patch (for example `expo`, `@expo/cli`, or `react-native`), refresh patch files for the new versions (`npx patch-package <package>`) and remove old patch filenames from `patches/`.

   **ESLint warnings** — CI fails on errors, not on every warning. In **files or lines you modified** in this PR, clean up warnings where the fix is clearly right or cheap (e.g. hooks, a11y, unused imports). Do not leave new avoidable noise in your diff. You do not need to fix pre-existing warnings in untouched files unless you are doing a dedicated cleanup. See [.cursor/rules/eslint-warnings.mdc](../../.cursor/rules/eslint-warnings.mdc).

8. **Android build (when the PR changes `android/` or native dependencies)** — Run `cd android && ./gradlew :app:assembleDebug` (or `npm run android`) to verify the Android build before pushing and avoid EAS build failures.

9. **Web build (when the PR changes web, routing, landing, or build config)** — Run `npm run build` to verify the web export succeeds before pushing. Catches Vercel deployment failures early.

10. **Migrations (develop and main)** — If this PR adds or changes files in `supabase/migrations/`:

    - **wandr-test (develop):** Run `npm run migrations:push-test` locally (wandr-test env: `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`, `SUPABASE_DB_PASSWORD`). The script matches CI: `supabase db push --yes --include-all` (see [scripts/deploy-migrations-test.sh](../../scripts/deploy-migrations-test.sh)). This catches "policy already exists", remote conflicts, and ordering issues before CI runs on merge to `develop`.
    - **wandr-live (main):** On push to `main`, CI runs the same `db push --yes --include-all` against production ([.github/workflows/ci.yml](../../.github/workflows/ci.yml)). You do not need a separate manual prod migration for a normal merge if that job succeeds.
    - **Ordering:** Prefer new migration filenames with a timestamp **after** the latest file already on `main` / in the repo. If branches diverged, CI still applies pending files whose timestamps sort *before* the remote’s latest applied version because of `--include-all` (see [docs/supabase-environments.md](../supabase-environments.md#ci-automatic-migrations)).

11. **Supabase types** — Before pushing, run `npm run types:generate` (or `npm run types:generate:test` when your PR targets develop and you need test types). Commit any changes to `src/lib/supabase-types.ts` so the CI types-check job passes. The pre-push hook will also run the appropriate generate when you push to main or develop.

12. **Commit & PR** — Suggest a commit message (e.g. one cleanup commit or separate commits for i18n vs comments/tokens). Use conventional commit prefixes (feat:, fix:, chore:, etc.). PR title and description should mention the branch scope and that CI passes. Remind me to push and open the PR.

13. **Release: develop → main** — Before merging `develop` into `main`, ensure committed types match production: run `npm run types:generate` and commit `src/lib/supabase-types.ts` if needed (see §11). After merge, confirm the **Deploy migrations (wandr-live)** workflow run succeeded. If CI reports migration history problems (orphan versions, etc.), see [docs/supabase-environments.md](../supabase-environments.md#ci-automatic-migrations).

## How to use in Cursor

- **Paste into Composer** — Copy this file (or the checklist above) and paste into Composer; add a line like "Run this checklist for the current branch."
- **@-mention** — In Composer: `@docs/prompts/pre-pr-cleanup.md Run this checklist for the current branch.`
