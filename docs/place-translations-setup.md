# Place Translations Table – Setup & Design Guidance

This document covers the **place_translations** table: current setup, adequacy, and whether to auto-create a translation row when adding a place to a guide (e.g. for the guide's default language).

---

## 1. Current Database Setup

### 1.1 Schema

| Column         | Type        | Nullable | Default | Notes                             |
| -------------- | ----------- | -------- | ------- | --------------------------------- |
| `place_id`     | uuid        | NO       | —       | FK → `places(id)` CASCADE           |
| `lang_code`    | text        | NO       | —       | CHECK: ISO-style code             |
| `display_name` | text        | NO       | —       | Translated title/name             |
| `body`         | text        | YES      | —       | Translated description (optional) |
| `created_at`   | timestamptz | NO       | now()   |                                   |
| `updated_at`   | timestamptz | NO       | now()   |                                   |

- **Primary key:** `(place_id, lang_code)` — one row per place per language.
- **Foreign key:** `place_id` → `places(id)` ON DELETE CASCADE (translations removed when place is deleted).
- **Check:** `lang_code ~ '^[a-z]{2,5}(-[A-Za-z0-9]{2,8})?$'` (e.g. `en`, `fr`, `pt-BR`).

### 1.2 Indexes

- **Unique (PK):** `(place_id, lang_code)` — supports upserts and lookups by place + language.

No extra index is required for current usage (fetch by `place_id` and optionally filter by `lang_code`). If you add queries that filter only by `lang_code` (e.g. "all localizations in French"), consider an index on `lang_code` or `(lang_code, place_id)`.

### 1.3 RLS Policies

| Policy | Command | Logic                                                             |
| ------ | ------- | ----------------------------------------------------------------- |
| SELECT | read    | `true` (all rows readable).                                       |
| INSERT | insert  | Allowed only if `places.created_by = auth.uid()` for that `place_id`. |
| UPDATE | write   | Same as INSERT (owner of place can update).                         |
| DELETE | delete  | Same as INSERT (owner of place can delete).                         |

So: only the place creator can create/update/delete localizations. Reads are public. This matches "place is mine, translations are mine" and is adequate for the app.

---

## 2. Is the Current Setup Adequate?

### 2.1 What's in good shape

- **Structure:** One row per (place, language); PK and FK are correct; CASCADE avoids orphan rows.
- **Constraints:** `lang_code` format and uniqueness are enforced.
- **RLS:** Ownership is enforced for write operations; read is open for display.
- **App usage:** Place translation helpers in `src/lib/place.ts` operate on this schema.

### 2.2 Implemented improvements

1. **`body` is nullable**  
   The column was altered to allow NULL so the optional description can be stored as null. The app uses `body ?? null` when saving place localization.

2. **`updated_at` trigger**  
   Trigger `trg_upd_place_translations` (or legacy name) runs `update_updated_at_column()` BEFORE UPDATE so `updated_at` is set automatically.

3. **Trigger to refresh guide translation stats**  
   A trigger runs after INSERT/UPDATE/DELETE on `place_translations`. It finds all guides that contain the place (via `guide_waypoints.place_id`) and refreshes their `translation_*` fields using `calculate_guide_translation_stats`.

4. **Batch fetching by language**  
   The app uses a single query for `place_translations` with `place_id IN (...)` and `lang_code = preferredLanguage`, then merges results with place rows in `getGuidePlaces` and getPlace (via `getPlaceLocalizationsBatch` and `applyLocalizationToPlace` in `src/lib/place.ts`).

---

## 3. "Original" Content Today

- **Place "original":** Stored on `places` (`name`, `description`). No language is stored there.
- **Translations:** Stored only in `place_translations` (one row per language you explicitly add).
- **Display logic:**
  - If there is a row in `place_translations` for the requested language → use `display_name` and `body`.
  - Otherwise → fall back to `places.name` and `places.description`.

So for a **French** guide, when the user views the guide in French, the app shows `places.name` / `places.description` for each place. There is **no** `place_translations` row for French unless someone added a "French translation" manually. The "original" is implicitly the place row.

---

## 4. Should You Auto-Create a Place Localization for the Guide's Default Language?

**Scenario:** Guide is in French (default). You add your first place (stop). Today that place has no localization row; French text is shown from `places.name` / `places.description`.

**Question:** Should adding a place to a guide automatically insert a row into `place_translations` for `(place_id, guide.default_lang)` with `display_name = place.name`, `body = place.description`?

### 4.1 Option A: Do **not** auto-create (current behavior)

- **Pros**
  - No duplicate storage; "original" lives only on `places`.
  - No sync issue between `places` and a "default" localization.
  - Simple rule: "localizations = extra languages only."
- **Cons**
  - Display logic must branch: "if requested lang = guide default (or 'canonical'), use `places`; else use `place_translations`." You need guide context (e.g. `guide.default_lang`) when resolving place text.
  - Per-place localization lookup (or a batch that only hits `place_translations`) never covers the default language; you always need the `places` row.

### 4.2 Option B: Auto-create a localization for the guide's default language

When a place is **linked to a guide** (e.g. in `linkPlaceToGuide` or in the "add stop to guide" flow), insert (or upsert) a row:

- `place_id`, `lang_code = guide.default_lang`, `display_name = place.name`, `body = place.description ?? ''` (or keep body nullable).

- **Pros**
  - **Unified display path:** To show a guide in language L, you always resolve place text from `place_translations(place_id, L)`; if missing, fall back to `places.name` / `places.description`. No special case for "default language" in the query.
  - **Simpler and more efficient queries:** One batch query for "all localizations for these places in language L" works for any L, including the guide's default. Fewer branches, easier to optimize (e.g. single join or one extra query instead of N).
  - **Consistent model:** Same structure for every language; "original" for this guide is just the row where `lang_code = guide.default_lang`.
- **Cons**
  - **Duplicate storage:** Same content in `places` and in one `place_translations` row per (place, guide default). Acceptable if you treat `places` as "master" and the default-language row as a cached/denormalized copy for that guide.
  - **Sync when place base content changes:** If the user edits the place's name/description (e.g. in the stop form), you must decide:
    - Update **only** `places` and treat "default" localization as a one-time seed (then it can drift), or
    - Update **both** `places` and any `place_translations` row that matches the "canonical" language for that place (e.g. when place is used in a French guide, update the `fr` row when base place is edited). The second keeps display consistent but adds update logic (and you need a clear definition of "canonical" if a place is in multiple guides with different defaults).

### 4.3 Recommendation

- **For simpler, more uniform querying and future-proofing:** **Option B (auto-create)** is advisable.
  - When adding a place to a guide, upsert `place_translations(place_id, guide.default_lang, display_name = place.name, body = place.description ?? '')`.
  - Display: always "localization for (place_id, display_lang) or fallback to places." No need to pass `guide.default_lang` into the resolution logic for "use place row."
  - Batch query "all localizations for these places in language L" works for every language, including the guide's default.
- **Sync rule:** When the user updates the place's name/description in the main place edit flow, update `places` and **also** every `place_translations` row for that `place_id` where `lang_code` is considered "original" for that place. If you define "original" as "the guide default when the place was first added," you can limit updates to that (or to a single "canonical" lang per place if you introduce it). Alternatively, you can update all existing localization rows for that place so they stay in sync (heavier but simple).

---

## 5. Summary

| Topic                                   | Status / action                                                                                                                                                                                                           |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Table structure**                     | Adequate; `body` is nullable.                                                                                                                                                                                             |
| **Indexes**                             | Adequate for current usage; add `lang_code` (or composite) only if you query by language across places.                                                                                                                     |
| **RLS**                                 | Adequate (owner-only write, public read).                                                                                                                                                                                 |
| **App vs DB**                           | `body` is nullable; app uses `body ?? null` in `savePOILocalization`.                                                                                                                                                     |
| **Auto-create default lang (Option B)** | Implemented: in `linkPlaceToGuide` we upsert `place_translations(place_id, guide.default_lang)` with `display_name = place.name`, `body = place.description`. Display always resolves from localizations (with fallback to `places`). |
| **Sync rule**                           | Implemented: when place name or description change we update `places` and every canonical `place_translations` row (each `lang_code` that is the default_lang of a guide containing this place).                      |
