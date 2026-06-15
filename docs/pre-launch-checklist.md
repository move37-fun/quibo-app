# Pre-launch checklist (Wandr)

Use this before **production** store release and public marketing push. Check items off as you complete them; add dates or owners in your tracker if needed.

## Using this checklist

- **Skip what does not apply** — e.g. omit **Web and marketing** if this release is native-only; omit **post-launch monitoring** if you track that elsewhere.
- **OTA / EAS Update** — Store builds use **expo-updates**; emergency disable: set `EXPO_PUBLIC_UPDATES_ENABLED=false` in [eas.json](../eas.json) `env` for the profile. Confirm **EAS env** on expo.dev (`preview` / `production`) matches bundle needs; see the OTA checklist item below.

**Scope:** The app ships **iOS, Android, and web** (Expo Router: tabs under `src/app/(tabs)/`, content under `src/app/(content)/`, settings under `src/app/(settings)/`, marketing under `src/app/(landing)/`). Native auth uses **custom scheme** deep links — see [src/lib/linkingBootstrap.ts](../src/lib/linkingBootstrap.ts) and [CLAUDE.md](../CLAUDE.md).

---

## Release, store, and compliance

- [ ] **Marketing version** — `expo.version` in [app.json](../app.json) matches what you intend to ship; [src/lib/release-notes.ts](../src/lib/release-notes.ts) has an entry for that version (store + web changelog expectations per project rules).
- [ ] **Store listings** — App name, subtitle, description, keywords, screenshots, and preview video match current UI; URLs for privacy/support are correct.
- [ ] **Privacy & legal** — Privacy policy and terms URLs live and accurate for **in-app** (`src/app/(settings)/account/terms.tsx`, `privacy.tsx`) and **marketing** (`src/app/(landing)/privacy.tsx`, `terms.tsx`).
- [ ] **Data collection disclosure** — App Store / Play data safety forms match actual behavior (auth, analytics, maps, crash reporting).
- [ ] **Account deletion** — User-visible path works end-to-end (`src/app/(settings)/account/delete-account.tsx`); backend: Edge Function + migrations applied on **production** ([supabase/functions/delete-account](../supabase/functions/delete-account), [CLAUDE.md](../CLAUDE.md)).
- [ ] **Content moderation / UGC** — If stores require it: reporting/blocking policy and in-app affordances documented or implemented.

---

## Backend, environment, and secrets

- [ ] **Production Supabase** — Live project URL/keys in **EAS env** (`production`); RLS and schema match what the shipped client expects; migrations applied to **wandr-live** before relying on new behavior.
- [ ] **Supabase Auth URLs** — Redirect URLs include native schemes and web URLs ([CLAUDE.md](../CLAUDE.md): reset-password, verify-email, etc.).
- [ ] **EAS build profiles** — [eas.json](../eas.json): production channel, submit tracks, `ascAppId` / Play track correct for your release.
- [ ] **Third-party keys** — e.g. `EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY`, Sentry DSN, any landing image base URLs ([.env.example](../.env.example), Expo dashboard).
- [ ] **Sentry** — Production DSN set; source maps / release tagging acceptable for first public build; verify a test event appears ([src/lib/sentry.ts](../src/lib/sentry.ts)).
- [ ] **OTA / updates** — `eas.json` channel and `eas update` branch match shipped builds; **`eas update` uses `--environment`** (SDK 55); preview/production EAS env vars on expo.dev match what store bundles need (see [CLAUDE.md](../CLAUDE.md#eas-and-native-builds)).

---

## Automated quality (must pass)

- [ ] **`npm run ci:local`** — lint, type-check, migrations check, expo doctor, tests ([CLAUDE.md](../CLAUDE.md)).
- [ ] **Web export** — `npm run build` succeeds (required when touching web/routing/landing).
- [ ] **Android** — `cd android && ./gradlew :app:assembleDebug` (or `npm run android`) after native or dependency changes.
- [ ] **Supabase types** — `src/lib/supabase-types.ts` regenerated from **production** if schema changed (`npm run types:generate`).

---

## Auth and session

- [ ] **Sign up** — `src/app/(auth)/signup.tsx`: validation, error messages, rate-limit UX.
- [ ] **Sign in** — `src/app/(auth)/signin.tsx`: wrong password, unverified email, network failure.
- [ ] **Email verification** — `src/app/(auth)/verify-email.tsx`: link from email opens app **and** web as designed; `EmailVerificationGuard` on tabs behaves correctly (`src/app/(tabs)/_layout.tsx`).
- [ ] **Password reset** — `src/app/(auth)/reset-password.tsx`: deep link from email on **iOS and Android**; token expiry handled gracefully.
- [ ] **Session lifecycle** — Cold start with valid session; sign out; expired/invalid session recovery (no stuck blank screens).
- [ ] **Guest vs signed-in** — Flows that require auth (e.g. create guide, save) show the right prompts.

---

## Core tabs (native primary experience)

**Wander (home)** — `src/app/(tabs)/index.tsx`: map, itinerary creation, stops, navigation entry, spotlight onboarding ([src/features/onboarding](../src/features/onboarding), [src/screens/navigate.tsx](../src/screens/navigate.tsx)).

- [ ] **First launch / onboarding** — Complete spotlight flow; skip/replay if you expose it; map demo region and handoff to Compass behave.
- [ ] **Create itinerary** — Add stops from search; reorder; remove; empty itinerary edge cases.
- [ ] **Save / convert to guide** — From route to guide creation when signed in; verify data appears on guide detail.
- [ ] **Location permission** — Denied, “while using”, and precision reduced (iOS); Android equivalents; UI copy accurate.
- [ ] **Offline / poor network** — Map tiles still usable where cached; walking time uses the local straight-line + detour model per [CLAUDE.md](../CLAUDE.md) and [docs/walking-distance-model.md](../docs/walking-distance-model.md); no infinite spinners; error copy sensible.

**Explore** — `src/app/(tabs)/explore.tsx`

- [ ] **Discovery flows** — Search, filters, open guide/place; pagination or limits feel OK.
- [ ] **Deep links** — Open shared content cold (see Share section).

**Saved** — `src/app/(tabs)/saved/index.tsx`

- [ ] **Places vs guides** — Guide lists at `src/app/(create)/saved-guides/[type].tsx` (above tabs); empty states; remove bookmark.

**Profile / Account tab** — `src/app/(tabs)/profile.tsx`

- [ ] **Profile summary** — Avatar, name, links into settings.
- [ ] **Public profile** — `src/app/(content)/profile/[userId].tsx` for another user if applicable.

---

## Guides and places (content)

- [ ] **Guide detail** — `src/app/(content)/guide/[id].tsx`: load, error, private vs public.
- [ ] **Stops** — `src/app/(content)/guide/[id]/stops.tsx`, add/edit (`stops/new.tsx`, `stops/edit/[placeId].tsx`).
- [ ] **Create / edit guide** — `src/app/(create)/create-guide.tsx`, `create-guide/[editId].tsx`, `my-guides.tsx`: publish/unpublish, validation.
- [ ] **Translations** — `src/app/(content)/guide/[id]/translations.tsx`, new/edit translation routes; language switcher consistency.
- [ ] **Place detail** — `src/app/(content)/place/[id].tsx`; place translations.
- [ ] **Place lists** — `src/app/(content)/place-list/new.tsx`, `[id].tsx`, `[id]/edit.tsx`: create, share, colors/icons.
- [ ] **Share link** — `src/app/(content)/share/[token].tsx`: valid token, expired/invalid token, not-found UX.

---

## Navigation and compass

- [ ] **Turn-by-turn / route screen** — `src/app/navigation.tsx`, `src/app/(content)/route/[id].tsx`: start, background/foreground, end route.
- [ ] **Compass / map overlays** — `src/app/(settings)/preferences/navigation.tsx` and related (cardinals, beam, north indicator, ETA buffer `preferences/eta_buffer.tsx`) match on-device behavior.
- [ ] **Heading / motion** — Compass accuracy disclaimer if needed; behavior when magnetometer unavailable.

---

## Settings and preferences

Smoke each screen under `src/app/(settings)/preferences/` and `src/app/(settings)/account/`.

- [ ] **Appearance, language** — `preferences/appearance.tsx`, `preferences/language.tsx`; restart or hot-reload expectations; RTL if you claim support.
- [ ] **Map** — `preferences/map_style.tsx` (standard vs satellite).
- [ ] **Android basemap + appearance** — On Android with `EXPO_PUBLIC_MAPTILER_KEY`: standard uses MapTiler Streets v4 (light) or `streets-v4-dark` when Appearance is dark; satellite stays `satellite-v4` in both themes. Toggle Appearance on an open map (Wander + Compass); confirm overlays on dark basemap. Full matrix: [docs/testing/android-map-basemap-qa.md](testing/android-map-basemap-qa.md).
- [ ] **Navigation defaults** — `preferences/default_view.tsx`, `guide_waypoint_view.tsx`, `navigation.tsx`, `arrival_radius.tsx`, `default_radius.tsx`, `default_sort.tsx`, `distance_unit.tsx`.
- [ ] **Account** — `account/edit.tsx`, `account/security.tsx`.
- [ ] **Import / export** — `account/import.tsx`, `account/export.tsx`: success, corrupt file, large file, cancel.
- [ ] **Help** — In-app `src/app/(settings)/account/help/index.tsx`; articles match product (see [.cursor/rules/help-articles-sync.mdc](../.cursor/rules/help-articles-sync.mdc)).

---

## Web and marketing

- [ ] **Landing** — `src/app/(landing)/index.tsx`: CTAs, hero, links; `about.tsx`, `contact.tsx`, `changelog.tsx`, `community.tsx`, `press.tsx`.
- [ ] **Marketing help** — `src/app/(landing)/help/index.tsx`, `help/article.tsx`, `help/section/[sectionKey].tsx`.
- [ ] **Maintenance mode** — `src/app/(landing)/maintenance.tsx` if used in production.
- [ ] **Global 404** — `src/app/+not-found.tsx` on web.
- [ ] **Vercel / hosting** — [vercel.json](../vercel.json) and redirects match router; `npm run build` output deploys cleanly.

---

## Internationalization and accessibility

- [ ] **All supported locales** — Spot-check non-English (`src/lib/locales/`): no missing keys, layout overflow on long strings.
- [ ] **i18n literals CI** — `npm run i18n:literals:check` clean for release branch.
- [ ] **Dynamic type / font scaling** — Critical screens readable at largest accessibility sizes.
- [ ] **Screen reader** — Primary flows (sign in, open guide, start navigation) labeled on iOS **and** Android.

---

## Edge cases and device matrix

- [ ] **Small phone / large phone / tablet** — Tabs, sheets, modals not clipped; map controls reachable.
- [ ] **iOS version floor** — Oldest supported iOS per `app.json` / Xcode settings.
- [ ] **Android version floor** — Same for `minSdkVersion` / behavior on older devices.
- [ ] **Dark mode** — Light/dark across main screens; no unreadable contrast. Include Android map basemap (not only app chrome): see [android-map-basemap-qa.md](testing/android-map-basemap-qa.md).
- [ ] **Low storage / airplane mode** — Graceful degradation (maps, uploads, export).
- [ ] **Time zones / locale** — Dates and durations sane when device region changes.
- [ ] **Kill app mid-flow** — Resume: navigation (compass session + Wander draft implemented; see `navigation-session-storage`, `wander-route-draft-storage`, `NavigationResumeGate`), draft guide (DB), unsaved forms (still no generic form restore).

---

## Optional: post-launch monitoring (first week)

- [ ] **Sentry** — Alerting or daily triage for new issues.
- [ ] **Supabase** — Dashboard for auth errors, DB load, Edge Function logs.
- [ ] **Store reviews** — Process for crash reports and one-star themes.

---

## Related docs

- [Supabase environments — release checklist](supabase-environments.md#release-checklist) — deploy app, migrations to wandr-live, types.
- [Pre-PR cleanup](prompts/pre-pr-cleanup.md) — quality gates before merge (overlaps with **Automated quality** above).
- [Offline testing guide](offline-testing-guide.md) — deeper offline QA.
