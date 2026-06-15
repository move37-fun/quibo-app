# Android MapTiler v4 basemap — manual QA

Use this checklist before merging appearance-aware MapTiler basemaps (`streets-v4` / `streets-v4-dark` / `satellite-v4`). Unit tests cover URL selection in [`src/lib/map-tiles.ts`](../../src/lib/map-tiles.ts) and [`src/hooks/useMapLibreStyleUrl.ts`](../../src/hooks/useMapLibreStyleUrl.ts); this doc covers on-device behavior.

**When to run:** Any PR that touches `map-tiles.ts`, `useMapLibreStyleUrl`, or Android `*MapView.android.tsx` — see [pre-pr-cleanup.md §5a](../prompts/pre-pr-cleanup.md). Paste the PR test plan snippet (below) into the PR description; complete the matrix on a physical device or emulator before merge.

## Preconditions

- [ ] Physical Android device or emulator with **dev client** / debug build (not Expo Go-only map paths).
- [ ] `EXPO_PUBLIC_MAPTILER_KEY` set in active env (`.env.development` or EAS); basemap is MapTiler, not OpenFreeMap Liberty.
- [ ] Location permission granted where maps show user puck / routes.
- [ ] Test data: guide with multiple stops, place with coordinates, active itinerary for Compass.
- [x] **Automated gate:** `npm test -- src/__tests__/lib/map-tiles.test.ts src/__tests__/hooks/useMapLibreStyleUrl.test.ts src/__tests__/hooks/useMapLibrePreservedCamera.test.ts` and `npm run type-check` pass.

## Recognizing correct basemap

| Expected | Pass signal |
| -------- | ----------- |
| Light + Standard | Light street map; style URL contains `streets-v4` (not `streets-v4-dark`) |
| Dark + Standard | Dark basemap; URL contains `streets-v4-dark` |
| Satellite (any appearance) | Imagery; URL contains `satellite-v4` only |
| Wrong | Bright streets map in dark appearance, or Liberty fallback when MapTiler key is set |

Settings: **Preferences → Appearance** ([`appearance.tsx`](../../src/app/(settings)/preferences/appearance.tsx)), **Preferences → Map style** ([`map_style.tsx`](../../src/app/(settings)/preferences/map_style.tsx)) or map toolbar control.

## Core matrix (A–D per screen)

For each screen, with the **map visible**, check pass/fail:

| Screen | How to open | A Light+Std | B Dark+Std | C Light+Sat | D Dark+Sat |
| ------ | ----------- | ----------- | ---------- | ----------- | ---------- |
| Wander home | Wander tab | [ ] | [ ] | [ ] | [ ] |
| Guide detail | Open guide → map | [ ] | [ ] | [ ] | [ ] |
| Compass / navigation | Start navigation | [ ] | [ ] | [ ] | [ ] |
| Location picker | Add stop / map pick | [ ] | [ ] | [ ] | [ ] |
| Place detail | Place with coordinates | [ ] | [ ] | [ ] | [ ] |
| Guide stops preview | Guide edit → map preview | [ ] | [ ] | [ ] | [ ] |

**Row meanings:** A = `streets-v4`, B = `streets-v4-dark`, C/D = `satellite-v4` (same in dark).

## Live toggle and system appearance

- [ ] **Home:** Map visible → switch Appearance Light ↔ Dark → basemap updates within a few seconds; brief skeleton then map (no stuck loading).
- [ ] **Compass overlay:** Same live toggle while navigating.
- [ ] **System:** Appearance = System → toggle device dark mode on map screen → basemap follows device.

## Viewport preservation (style / appearance toggle)

After zooming or panning so the map shows a tight local view (not the default city/world zoom):

- [ ] **Wander home:** Standard ↔ Satellite and Light ↔ Dark (Standard) → same center and zoom (no jump back to ~city zoom).
- [ ] **Compass overlay:** Toggle map style while navigating → viewport unchanged.
- [ ] **Guide detail** or **Location picker:** Toggle style after panning → viewport unchanged.
- [ ] **Regression — guide stop count:** Add a stop in guide edit (map remounts for fit) → map still refits to show all stops; style toggle alone must not trigger refit.

## Regression (dark + standard)

On **Home**, **Guide detail**, and **Navigation overlay** with dark + standard:

- [ ] Route / guiding polylines readable on dark tiles
- [ ] Numbered stop markers legible
- [ ] User location puck visible
- [ ] Saved / list-colored pins readable
- [ ] MapTiler / OSM attribution present
- [ ] No duplicate labels or tile flicker

## Out of scope

| Case | Note |
| ---- | ---- |
| iOS | Apple Maps — unchanged |
| Web | Leaflet — unchanged |
| No MapTiler key | Liberty fallback — optional smoke only |
| Expo Go | Placeholder maps — do not sign off on Expo Go alone |

## Sign-off

| Role | Date | Notes |
| ---- | ---- | ----- |
| Tester | | Device model / Android version |
| | | All matrix rows pass: Y / N |

**PR test plan snippet (paste into PR):**

```markdown
## Android map basemap QA
- [ ] Matrix A–D on all 6 MapLibre screens (see docs/testing/android-map-basemap-qa.md)
- [ ] Live Appearance toggle on Home + Compass
- [ ] Viewport preserved on style/appearance toggle (see doc § Viewport preservation)
- [ ] System appearance follows device
- [ ] Dark standard overlay regression (routes, stops, puck)
- Automated: map-tiles + useMapLibreStyleUrl + useMapLibrePreservedCamera tests pass
```
