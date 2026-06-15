# Standardizing table names: translations vs localizations

**Historical.** The renames below were implemented in migration 031. Migration **20260218100600** completed consolidation: legacy tables `poi_localizations` and `waypoint_localizations` were copied into `poi_translations` and `waypoint_translations` and then dropped. Later, migration **20260319200000** renamed `pois` → `places`, `poi_translations` → `place_translations`, and `poi_photos` → `place_photos`. This doc is kept for context.

---

## Previous state (before rename)

| Table                    | Purpose                           | Naming pattern      |
| ------------------------ | --------------------------------- | ------------------- |
| `guide_translations`     | Guide title/summary per language  | **\_translations**  |
| `poi_localizations`      | POI name/description per language | **\_localizations** |
| `waypoint_localizations` | Waypoint title/body per language  | **\_localizations** |

All three store “content in a given language” (default or translated). The only inconsistency is the suffix: two use `_localizations`, one uses `_translations`.

---

## Recommendation: standardize on **`_translations`**

Use **`_translations`** for all three tables:

| Current name             | New name (recommended)      | Rationale                              |
| ------------------------ | --------------------------- | -------------------------------------- |
| `guide_translations`     | _(unchanged)_               | Already correct.                       |
| `poi_localizations`      | **`poi_translations`**      | Same concept as guides; aligns naming. |
| `waypoint_localizations` | **`waypoint_translations`** | Same concept; aligns naming.           |

**Why `_translations` instead of `_localizations`?**

1. **Product wording** – The app already uses “translations” (e.g. “Manage translations”, “Add translation”). Table names that match the feature name are easier to reason about.
2. **Widespread usage** – “Translation” is the usual term for “text in another language” in apps and APIs. “Localization” (l10n) often means the whole process (language + locale + formatting).
3. **Minimal churn** – `guide_translations` is the most referenced table. Keeping it and renaming the other two touches fewer call sites than renaming `guide_translations` → `guide_localizations`.
4. **Consistency** – One rule: “per-language content tables are `<entity>_translations`.”

---

## Alternative: standardize on **`_localizations`**

If you prefer a single “localization” term everywhere:

- Keep: `poi_localizations`, `waypoint_localizations`
- Rename: **`guide_translations`** → **`guide_localizations`**

**Downside:** “Translations” is used in the UI and in concepts (e.g. “translation completion”); “guide localizations” would be less aligned with that wording.

---

## If you adopt `_translations` (recommended)

1. **Database**
   - Add migrations that:
     - Create new tables `poi_translations` and `waypoint_translations` with the same structure (and constraints, indexes, RLS) as the current ones.
     - Copy data from `poi_localizations` → `poi_translations` and `waypoint_localizations` → `waypoint_translations`.
     - Drop old tables (or rename old → new if you prefer).
   - Update any triggers, functions, or views that reference the old names (e.g. `refresh_guide_translation_stats_for_poi` and triggers on `poi_localizations`).

2. **App**
   - **Supabase / types:** Point at the new tables and regenerate types (or rename in `supabase-types.ts`: `poi_translations`, `waypoint_translations` and related types).
   - **Code:** Replace every reference to `poi_localizations` and `waypoint_localizations` with `poi_translations` and `waypoint_translations` (e.g. in `src/lib/poi.ts`, `POITranslationsScreen`, and any other `.from('poi_localizations')` or waypoint usage).

3. **Docs**
   - See `docs/place-translations-setup.md` for the place translations table setup.
   - Update DB structure docs and verification/performance docs that mention the old table names.

4. **Naming convention**
   - Document the rule: **“Per-language content for an entity lives in `<entity>_translations`.”** So: `guide_translations`, `poi_translations`, `waypoint_translations`.

---

## Summary

- **Recommended:** Use **`_translations`** for all three: keep `guide_translations`, rename `poi_localizations` → `poi_translations`, `waypoint_localizations` → `waypoint_translations`.
- **Alternative:** Use **`_localizations`** for all three by renaming `guide_translations` → `guide_localizations` (less aligned with current UI/UX wording).

Implementing the renames will require migrations, app and type updates, and doc updates as above.
