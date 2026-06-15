# Naming conventions

This document collects naming conventions used across the Wandr app. Add new sections as you establish conventions for other areas (e.g. components, hooks, routes, API).

---

## Table of contents

1. [Database tables](#1-database-tables)
2. [Screens](#2-screens)

---

## 1. Database tables

- **Case:** **snake_case**
- **Pattern:** Entity-first; subresources as `entity_subresource`.

Examples: `profiles`, `guides`, `places`, `place_translations`, `place_photos`, `saved_places`, `place_list_places`, `guide_waypoints`, `guide_photos`, `guide_ratings`, `guide_saves`.

See also: [database-table-naming-translations.md](database-table-naming-translations.md) for translations vs localizations; [place-translations-setup.md](place-translations-setup.md) for the place translations table.

---

## 2. Screens

Screen components live in `src/screens/`. Conventions follow **Ruby on Rails resource routing** where possible ([Rails Routing](https://guides.rubyonrails.org/routing.html)).

**Summary:**

- **File names:** **snake_case**, no `_screen` suffix (e.g. `guide.tsx`, `account_edit.tsx`). The folder `screens/` and the component name already indicate it’s a screen.
- **Component names:** **PascalCase** with `Screen` suffix (e.g. `GuideScreen`, `AccountEditScreen`), as required by React/JSX.

### 2.1 Rails resource mapping

| Rails action | Screen role                              | Component name                                            | File name                                          |
| ------------ | ---------------------------------------- | --------------------------------------------------------- | -------------------------------------------------- |
| show         | Single-entity view                       | `<Entity>Screen`                                          | `entity.tsx`                                       |
| new          | Form to create                           | `<Entity>NewScreen`                                       | `entity_new.tsx`                                   |
| edit         | Form to edit (or create one subresource) | `<Entity>EditScreen` or `<Entity><Subresource>EditScreen` | `entity_edit.tsx` or `entity_subresource_edit.tsx` |

- **Show:** `GuideScreen`, place screen, `AccountScreen` — no “Detail” suffix. File: `guide.tsx`, `place.tsx`, `account.tsx`.
- **New:** `GuideNewScreen`. File: `guide_new.tsx`. Use “New”, not “Creation”.
- **Edit:** `AccountEditScreen`, `GuideTranslationEditScreen`, `PlaceTranslationEditScreen`. Action **after** the entity/subresource. Files: `account_edit.tsx`, `guide_translation_edit.tsx`, `place_translation_edit.tsx`.
- **List/management:** `GuideTranslationsScreen`, `GuideStopsManagerScreen`. Files: `guide_translations.tsx`, `guide_stops_manager.tsx`.

### 2.2 Rules (adopted)

1. **Entity-first:** Component name starts with the main entity (or entity + subresource) in PascalCase.
2. **Rails-style actions in the middle:** New, Edit, etc. come after the entity/subresource.
3. **Component suffix:** All screen components end with **`Screen`**.
4. **File names:** **snake_case**, no `_screen` suffix. Imports: `from "../screens/guide"`, `from "../screens/account_edit"`.

### 2.3 Screen inventory

| File                         | Route (app/)                        | Pattern                        |
| ---------------------------- | ----------------------------------- | ------------------------------ |
| `account.tsx`                | account (via profile tab)           | Entity                         |
| `account_edit.tsx`           | account/edit                        | Entity + Edit                  |
| `auth.tsx`                   | signin, signup, reset-password      | Entity                         |
| `compass.tsx`                | navigation                          | Entity                         |
| `delete_account.tsx`         | account/delete                      | Entity + Action                |
| `email_verification.tsx`     | verify-email                        | Entity                         |
| `explore.tsx`                | (tabs)/explore                      | Entity                         |
| `guide_new.tsx`              | create-guide, create-guide/[editId] | Entity + New                   |
| `guide.tsx`                  | guide/[id]                          | Entity                         |
| `guide_stops_manager.tsx`    | guide/[id]/stops                    | Entity + Subresource + Manager |
| `guide_translation_edit.tsx` | guide/[id]/translation/…            | Entity + Subresource + Edit    |
| `guide_translations.tsx`     | (modal from GuideScreen)            | Entity + Subresource (list)    |
| `guides_export.tsx`         | (modal/sheet or flow)               | Entity + Action                |
| `guides_import.tsx`         | (modal/sheet or flow)               | Entity + Action                |
| `help.tsx`                   | help                                | Entity                         |
| `help_article.tsx`           | help/article/…                     | Entity                         |
| `location_search.tsx`        | (modal/sheet)                       | Entity + Action                |
| `map.tsx`                    | map                                 | Entity                         |
| `my_guides.tsx`              | my-guides                           | Entity                         |
| `navigate.tsx`               | (tabs)/index                        | Entity                         |
| `onboarding.tsx`             | (tabs)/index (conditional)          | Entity                         |
| `place.tsx`                  | place/[id]                          | Entity                         |
| `place_translation_edit.tsx` | place/[id]/translation/…            | Entity + Subresource + Edit    |
| `place_translations.tsx`     | (modal from PlaceScreen)            | Entity + Subresource (list)    |
| `privacy.tsx`                | privacy                             | Entity                         |
| `profile.tsx`                | profile/[userId]                    | Entity                         |
| `saved.tsx`                  | (tabs)/saved                        | Entity                         |
| `security.tsx`               | account/security                    | Entity                         |
| `terms.tsx`                  | terms                               | Entity                         |

### 2.4 Relationship to Expo Router

Expo Router uses **file-based routing** in `app/`. Route paths come from folder and file names (e.g. `guide/[id].tsx` → `/guide/:id`). Screen **component** naming in `src/screens/` is independent of route paths; route files import from `screens/` by the screen file path (e.g. `../screens/guide`).

---

_Add more sections (e.g. Components, Hooks, Routes, API) as the project’s conventions are defined._
