# Node 24 Phase 3 validation results

Validated: 2026-05-15 (local)

## Runtime

| Check | Result |
|-------|--------|
| `node -v` | v24.15.0 (`.nvmrc`) |
| `npm -v` | 11.12.1 (`engines`: 11.x) |
| `npm ci` | Pass |

## CI parity

| Check | Result | Notes |
|-------|--------|-------|
| `npm ci --ignore-scripts` + `npm run patches:check` + `npm ci` | Pass | 3 patch version mismatch warnings (pre-existing); patches applied |
| `npm run ci:local` | Pass | ~56s total |

### `ci:local` breakdown

- `npm run lint` — pass
- `npm run type-check` — pass
- `npm run migrations:check` — pass
- `npm run db:docs:check` — pass
- `npm run ios:startup:guard` — pass
- `npm run bundle:ios` — pass (Metro Release export to `/tmp/wandr-ios-export`)
- `npx expo-doctor` — 18/18 checks passed
- `npm test` — 38 suites, 245 tests passed (~15s)

## Native smoke

| Check | Result | Notes |
|-------|--------|-------|
| iOS Metro Release bundle | Pass | Via `bundle:ios` in `ci:local` |
| Android `./gradlew :app:assembleDebug` | Pass | First full build hit transient `:app:packageDebug` failure; retry green |
| `npx expo run:android --device` | Pass | Cold-start on device; JS bundle loaded (Metro logs, app activity) |

## PR test plan snippet

Copy into the toolchain PR description:

```markdown
## Test plan (Node 24 toolchain)

- [x] `nvm use` → Node v24.15.0, npm 11.12.1
- [x] `npm ci` on Node 24
- [x] `npm ci --ignore-scripts` + `npm run patches:check`
- [x] `npm run ci:local` (lint, tsc, migrations, db docs, iOS guard, bundle:ios, expo-doctor, jest)
- [x] Android `./gradlew :app:assembleDebug`
- [x] `npx expo run:android --device` — app cold-starts and loads JS bundle
```

## Phase 4

- Merged PR #135 to `develop` (GitHub CI uses `node-version-file: .nvmrc`).
- **EAS follow-up:** `eas.json` `build.base` must set `node` explicitly (not `npm` — invalid in eas.json). EAS Build defaulted to Node 20.19.4 and failed `npm ci` with `EBADENGINE` (#136). Follow-up PR removes invalid `npm` key.

## EAS build checklist (after eas.json fix merges)

- [x] Preview Android build completes on Node 24 ([build aba5a2ca](https://expo.dev/accounts/wandr/projects/wandr/builds/aba5a2ca-fec7-45d2-970d-2770adae31ff), PR #137)
