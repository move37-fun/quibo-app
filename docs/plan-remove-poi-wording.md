# Plan: Remove POI Wording and Implement Places/Stops Terminology

**Status: Done.** Terminology updates and help/locale alignment have been completed. Tables `pois` / `poi_translations` were renamed to `places` / `place_translations` in migration 20260319200000.

**Goal:** Remove all references to the previous “POI” / “points of interest” wording and use the new terminology both internally (code, types, comments, docs) and in user-facing text (translations, help).

**Target terminology (from CLAUDE.md):**
- **Internal:** Place (reusable location), Waypoint (stop in a route), Route (full journey).
- **User-facing:** “places”, “stops”, “itinerary” (not “POI”, “points of interest”, “route” in UI when we mean itinerary).

**Scope note:** In-app help copy in locale files still contains “POI” wording; code and naming/docs have been partially updated. This plan covers finishing both internal and user-facing consistency; updating every help string in every locale can be done in one pass as a follow-up.

---

## 1. Translation keys and types (internal key names)

**Current state:** Many keys still use “POI” in the key name (e.g. `managePOIs`, `pointsOfInterest`, `updatePOITranslation`, `guidePoiView`, `poiFirstStop`) while their **values** in `en.ts` are often already “stops”/“Manage stops”. Other locales (ja, nl, zh, etc.) still have POI in the **value** and sometimes in key usage.

**Options:**
- **A. Rename keys** to place/stop terminology (e.g. `managePOIs` → `manageStops`, `pointsOfInterest` → `stops`, `updatePOITranslation` → `updatePlaceTranslation`, `guidePoiView` → `guideStopsView`, `poiFirstStop` → `firstStop`, `poiDistanceFromYou` → `stopDistanceFromYou`, etc.). Then update every reference in code and all locale files. Single source of truth; one-time refactor.
- **B. Keep key names**, only change string values in each locale. Fewer code changes; key names remain misleading.

**Recommendation:** Option A. Do key renames in `src/lib/locales/types.ts`, then `en.ts`, then all other locale files, then grep and update every `translations.*` / `t.` usage in the codebase. Ensures “internal” naming is consistent and avoids future confusion.

**Key mapping (representative):**
| Current key | New key |
|-------------|---------|
| `managePOIs` (guideDetail, guideManagement) | `manageStops` |
| `pointsOfInterest` | `stops` (or keep as section label “Stops”) |
| `noPointsOfInterestYet`, `noPointsOfInterestYetMessage`, `noPointsOfInterestYetAddHint` | `noStopsYet`, `noStopsYetMessage`, `noStopsYetAddHint` |
| `addPOIs`, `createAndAddPOIs`, `saveDraftAndAddPOIs` | `addStops`, `createAndAddStops`, `saveDraftAndAddStops` |
| `managePOIsDescription` | `manageStopsDescription` |
| `allLanguagesAddedDescriptionPoi` | `allLanguagesAddedDescriptionPlace` |
| `updatePOITranslation`, `providePOITranslation` | `updatePlaceTranslation`, `providePlaceTranslation` |
| `pointOfInterest` | `stop` or `place` (context-dependent) |
| `checkOutPOI`, `checkOutPOIGeneric`, `wandrPOI` | `checkOutPlace` / `checkOutStop`, `checkOutPlaceGeneric`, `wandrStop` (or keep for share copy) |
| `noPointsOfInterest` | `noStops` |
| `noPoiDataForTarget` | `noStopDataForTarget` |
| `nextPointOfInterest` | `nextStop` |
| `managePointsOfInterestTitle` | `manageStopsTitle` |
| `guideImportedWithNPoIs` | `guideImportedWithNStops` |
| `poiFirstStop`, `poiDistanceFromYou`, `poiDistanceFromPrevious` | `firstStop`, `stopDistanceFromYou`, `stopDistanceFromPrevious` |
| `failedToLoadPOIData`, `failedToSaveNewPOIOrder` | `failedToLoadStopData`, `failedToSaveStopOrder` |
| `guidePoiView`, `guidePoiViewList`, `guidePoiViewCard`, `guidePoiViewScreenDescription` | `guideStopsView`, `guideStopsViewList`, `guideStopsViewCard`, `guideStopsViewScreenDescription` |

Also update **comments in types.ts** that still say “POI” (e.g. “POI list”, “Button to save POI order”) to “stop”/“place” as appropriate.

**Steps:**
1. Edit `src/lib/locales/types.ts`: rename keys and fix comments.
2. Edit `src/lib/locales/en.ts`: rename keys and ensure values use “stops”/“places”.
3. Edit all other locale files in `src/lib/locales/` (de, es, fr, it, ja, nl, pt, ru, zh): same key renames; update **values** to use the new wording (no “POI” in user-visible strings).
4. Grep for each old key (e.g. `managePOIs`, `pointsOfInterest`, `noPointsOfInterestYet`, …) in `src/` and update to new keys.
5. Run type-check and lint; fix any missed references.

---

## 2. Help articles (user-facing copy in all locales)

**Current state:** `en.ts` help section is largely updated to “stops”/“guides”. Other locales (ja, nl, zh, etc.) still contain “POI”, “POI's”, “観光スポット”, “POI-lijst”, etc. in the `help` section.

**Steps:**
1. In **en.ts**, do a final pass on `help` and any remaining strings (e.g. CSV format step: “# POIs” → “# Stops” or “# Places” for the block; “Each data row is one POI” → “Each data row is one stop”). Fix “points of interest” in legal/disclaimer text if present (e.g. “guides and points of interest” → “guides and places” or “guides and stops”).
2. For each other locale (de, es, fr, it, ja, nl, pt, ru, zh):
   - Replace every user-visible “POI”/“POI's”/“POI-” with the appropriate term in that language (stops list, place, etc.).
   - Align section titles and steps with the structure and meaning of `en.ts` (no need to change key names if already done in step 1).
3. Ensure `HELP_SECTION_KEYS` in `src/screens/help_article.tsx` (and any help index) still matches the `help` structure in types and en.

**Note:** This can be done as a single “help + locale pass” after the key renames, or as an immediate follow-up; the plan’s comment/doc pass can treat “update every help string in every locale” as one logical task.

---

## 3. Code: symbols, comments, and route references

**3.1 Rename JS/TS symbols**
- `getGuidePOIsByShareToken` in `src/lib/guides.ts` → `getGuidePlacesByShareToken` (or `getGuideStopsByShareToken` depending on what the RPC returns; it returns waypoint/place data, so `getGuidePlacesByShareToken` is consistent with `getGuidePlaces`). Update all call sites (`useGuideDetail.ts`, etc.).
- No other public “POI” function names found in `src/lib/place.ts` (already uses `getGuidePlaces`, `linkPlaceToGuide`, etc.).

**3.2 Comments and docstrings**
- `src/screens/guide_stops_manager/GuideStopsManagerList.tsx`: “Edit POI” → “Edit stop” (or “edit stop screen”).
- `src/screens/guide_stops_manager/useGuideStopsList.ts`: uses bucket `place-photos` for place photo URLs.
- `src/lib/offline-guides.ts`: “POIs”, “POI photos”, “Fetch POIs” → “places”, “place photos”, “Fetch places”.
- `src/lib/csv-guide.ts`: “getGuidePOIs” in comment → “getGuidePlaces”; section `"pois"` in CSV parser can stay as internal literal if the CSV format still uses “# POIs” (see 3.3).
- `src/screens/compass.tsx`: “guide/POI data”, “handleOpenCurrentTargetPOI” → “guide/place data”, “handleOpenCurrentTargetStop” (or “handleOpenCurrentTargetPlace”); variable names like `currentPoiIndex` → `currentStopIndex` if they denote stop index.
- `src/app/(content)/guide/_layout.tsx`: “guide/[id]/pois” → “guide/[id]/stops” (route is already `stops`).
- `src/app/(content)/guide/[id].tsx`: “pois” in comment → “stops”.
- `src/app/(create)/create-guide.tsx`: “openPois”, “POIs” in comment → “openStops”, “stops”.
- `src/components/TranslationsListLayout.tsx`: “POI” in comment → “place” (for place translations).
- `src/hooks/useTranslationEditForm.ts`: reference to `updatePOITranslation` → new key after step 1.
- Any remaining “POI list”, “POI detail”, “POI data” in comments → “stops list”, “stop/place detail”, “stop/place data”.

**3.3 CSV import/export format**
- In code: `csv-guide.ts` uses section `"pois"` for the data block. Decide: keep `"pois"` as the **literal** in the file format for backward compatibility with existing CSVs, or rename to `"stops"` and document the new format (and optionally support both “# POIs” and “# Stops” when reading).
- In help (en + locales): describe the block as “# Stops” (or “# Places”) and “Each data row is one stop” so user-facing wording is consistent.

**3.4 Storage bucket name**
- The bucket was migrated from `poi-photos` to `place-photos` (migrations 20260323100000, 20260323100001; one-time copy script `scripts/copy-poi-photos-to-place-photos.js`). Code and DB now use `place-photos`.

---

## 4. Docs (repository docs, not in-app)

- **docs/db-structure.md:** Replace “POI”, “pois”, “poi_translations”, “poi_photos” with “places”, “place_translations”, “place_photos” and “waypoints”/“stops” where appropriate. Update code blocks and table names to match current schema (after migration 20260319200000).
- **docs/place-translations-setup.md:** Replace “POI”, “getPOILocalizations”, “savePOILocalization”, “linkPOIToGuide”, “updatePOI”, “getGuidePOIs” with “place”, “getPlaceLocalizations” (or current names), “savePlaceLocalization”, “linkPlaceToGuide”, “updatePlace”, “getGuidePlaces”.
- **docs/i18n-setup.md:** “Content translations (guides and POIs)” → “Content translations (guides and places)”.
- **docs/archive/sync-live-remaining-migrations.md:** Historical; optional to add a note that “POI” referred to the old naming.
- **docs/database-table-naming-translations.md:** Already historical; optional note that “POI” is legacy.
- **docs/performance-optimization.md:** “guide_waypoints.poi_id” → “guide_waypoints.place_id”.
- **docs/verification-guide.md:** “poi_photos” → “place_photos” in table/index lists if that migration is applied.

---

## 5. Other references

- **src/app/(settings)/preferences/index.tsx:** Uses `guidePoiView`, `guidePoiViewList`, `guidePoiViewCard`, `handleGuidePoiViewPress` and translation keys. After key renames (step 1), switch to new keys and rename handler to e.g. `handleGuideStopsViewPress`.
- **src/screens/place.tsx:** `router.push(\`/guide/${guideId}/pois\`)` → `router.push(\`/guide/${guideId}/stops\`)` (route is already under `stops` in app structure; verify exact path in `src/app/(content)/guide/[id]/`).
- **PlaceDetailMapView.web.tsx:** Prop `pois={[...]}` → `places={[...]}` (or keep prop name if it’s a list of places; align with component API).
- **NavigationOverlayMapView / navigate.tsx:** “poiMarkers” and similar: rename to “stopMarkers”/“placeMarkers” for consistency.
- **Legal/terms (en + locales):** Replace “points of interest” with “places” or “stops” in the app description sentence (e.g. “discover, create, save, and follow travel guides and points of interest” → “...and places” or “...and stops”).

---

## 6. Order of work (suggested)

1. **Translation keys and types** (Section 1): types.ts → en.ts → code references → other locales. Validates with type-check and lint.
2. **Code renames and comments** (Section 3): guides.ts, compass, create-guide, layout, offline-guides, csv-guide, preferences, place.tsx, PlaceDetailMapView, navigate, etc.
3. **Help and locale copy** (Section 2): en.ts help + legal, then all other locales’ help and any remaining POI strings.
4. **Docs** (Section 4): db-structure, place-translations-setup, i18n-setup, performance, verification-guide.
5. **Storage bucket** (Section 3.4): comment only, unless you decide to introduce a new bucket name later.
6. **Final grep:** `POI|poi_id|pois` (with appropriate exclusions for bucket name, migration filenames, and historical docs) to catch leftovers.

---

## 7. What to leave as-is (or treat separately)

- **Supabase migrations** that already ran: do not edit migration file contents; they are history. New migrations only if you change DB objects again.
- **supabase-types (generated):** Regenerated from DB; once schema uses `places`/`place_photos`/`place_translations`/`guide_waypoints.place_id`, types will reflect that. No manual “POI” renames in generated types.
- **Bucket name:** Now `place-photos`; migration and copy script have been applied.

This plan removes previous POI wording and implements the new wording internally and in user-facing text, with a clear follow-up for “every help string in every locale” as a single pass.
