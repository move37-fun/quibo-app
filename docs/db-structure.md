# Quibo database structure

**Authoritative documentation for the Quibo Supabase schema (Phase 4 base).**

Quibo ships a **minimal** base schema: user profiles, avatar storage, and a helper RPC for account deletion. Add product tables in Quibo's own migrations.

---

## Overview

| Object | Purpose |
|--------|---------|
| `public.profiles` | User profile linked 1:1 to `auth.users` |
| `user-avatars` (Storage) | Profile pictures; public read, per-user folder RLS |
| `get_storage_object_keys_by_owner` | Lists Storage objects before `deleteUser()` |

**Fresh project required:** Apply migrations on a new Supabase project (or `supabase db reset` locally). Do not squash Phase 4 onto a database that already ran the legacy Wandr migration history.

---

## Authentication

### `auth.users` (Supabase managed)

Source of truth for identity. On insert, `handle_new_user()` creates a matching `public.profiles` row (required when email confirmation returns no client session).

---

## `public.profiles`

| Column | Type | Notes |
|--------|------|-------|
| `id` | uuid PK | FK → `auth.users(id)` ON DELETE CASCADE |
| `email` | text | Copied from auth at signup |
| `username` | text UNIQUE | Normalized by `normalize_username` trigger |
| `display_name` | text | Shown in UI |
| `first_name`, `last_name` | text | Optional; drive `full_name` |
| `full_name` | text | Derived by `update_full_name` trigger |
| `profile_picture` | text | `user-avatars` object key or public URL |
| `description` | text | Optional bio |
| `preferred_language` | text | App language code; default `en` |
| `created_at`, `updated_at` | timestamptz | `updated_at` maintained by trigger |

### Triggers

- **`normalize_profiles_username`** — `BEFORE INSERT OR UPDATE`; validates username rules (aligned with `src/lib/username-validation.ts`).
- **`update_profiles_full_name`** — `BEFORE INSERT OR UPDATE`; sets `full_name` from first/last.
- **`update_profiles_updated_at`** — `BEFORE UPDATE`; sets `updated_at = now()`.

### Auth trigger

- **`on_auth_user_created`** on `auth.users` → `handle_new_user()` creates profile with username from metadata or email-derived fallback.

### RLS policies

| Policy | Operation | Rule |
|--------|-----------|------|
| `profiles_select_public` | SELECT | Everyone (public profiles) |
| `profiles_insert_own` | INSERT | `authenticated`, `id = auth.uid()` |
| `profiles_update_own` | UPDATE | `authenticated`, own row |
| `profiles_delete_own` | DELETE | `authenticated`, own row |
| `profiles_insert_auth_service` | INSERT | `supabase_auth_admin` (signup trigger) |
| `profiles_delete_auth_service` | DELETE | `supabase_auth_admin` (CASCADE on user delete) |

---

## Storage: `user-avatars`

- **Public read** — stable `/object/public/user-avatars/...` URLs in `profiles.profile_picture`.
- **Write scope** — authenticated users only under `{auth.uid()}/` prefix.
- **Policies on `storage.objects`** (documented here; hosted Supabase cannot attach `COMMENT ON POLICY` on `storage.objects`):

| Policy | Operation | Description |
|--------|-----------|-------------|
| `user_avatars_select_own` | SELECT | Authenticated users can read avatar objects in their own user-avatars folder. |
| `user_avatars_insert_own` | INSERT | Authenticated users can upload avatars only under their own user id prefix. |
| `user_avatars_update_own` | UPDATE | Authenticated users can update avatar objects in their own folder. |
| `user_avatars_delete_own` | DELETE | Authenticated users can delete avatar objects in their own folder. |

All four policies scope access to `bucket_id = 'user-avatars'` and folder prefix `(storage.foldername(name))[1] = auth.uid()::text`.

---

## Functions

### `get_storage_object_keys_by_owner(owner_uuid uuid)`

Returns `(bucket_id, name)` for all Storage objects owned by the user. Used by the **delete-account** Edge Function before `auth.admin.deleteUser()`.

---

## Type generation

After applying migrations to your live project:

```bash
npm run types:generate
```

Committed types live in `src/lib/supabase-types.ts`. CI fails if they drift from the linked live schema.

---

## Adding product schema

Create new migrations under `supabase/migrations/` with timestamp prefix `YYYYMMDDHHmmss_description.sql`. Include `COMMENT ON` for every new table, column, view, function, and policy (see `npm run db:docs:check`).
