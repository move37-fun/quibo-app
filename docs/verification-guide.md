# Database verification guide (App Starter template)

Use these checks after applying Phase 4 migrations to a **fresh** Supabase project.

---

## 1. Tables

### Dashboard

**Database → Tables** should show only:

- `profiles`

### SQL

```sql
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_type = 'BASE TABLE'
ORDER BY table_name;
```

**Expected:** `profiles`

---

## 2. Columns on `profiles`

```sql
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'profiles'
ORDER BY ordinal_position;
```

**Expected columns:** `id`, `email`, `username`, `display_name`, `first_name`, `last_name`, `full_name`, `profile_picture`, `description`, `preferred_language`, `created_at`, `updated_at`

**Not expected:** `guide_count` (removed in Phase 4)

---

## 3. Functions

```sql
SELECT routine_name
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_type = 'FUNCTION'
ORDER BY routine_name;
```

**Expected (public):**

- `get_storage_object_keys_by_owner`
- `handle_new_user`
- `normalize_username`
- `update_full_name`
- `update_updated_at_column`

---

## 4. RLS on `profiles`

```sql
SELECT policyname, cmd, roles
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename = 'profiles'
ORDER BY policyname;
```

**Expected policies:**

- `profiles_select_public`
- `profiles_insert_own`
- `profiles_update_own`
- `profiles_delete_own`
- `profiles_insert_auth_service`
- `profiles_delete_auth_service`

---

## 5. Storage bucket

**Storage → Buckets:** `user-avatars` (public)

```sql
SELECT id, name, public
FROM storage.buckets
WHERE id = 'user-avatars';
```

**RLS policies on `storage.objects`:** Hosted Supabase cannot store `COMMENT ON POLICY` metadata on `storage.objects` (ownership is system-managed). Verify policy names and operations instead:

```sql
SELECT policyname, cmd
FROM pg_policies
WHERE schemaname = 'storage'
  AND tablename = 'objects'
  AND policyname LIKE 'user_avatars_%'
ORDER BY policyname;
```

**Expected:** four rows — `user_avatars_delete_own`, `user_avatars_insert_own`, `user_avatars_select_own`, `user_avatars_update_own`. Policy intent is documented in [db-structure.md](db-structure.md#storage-user-avatars).

---

## 6. Auth trigger

```sql
SELECT tgname
FROM pg_trigger t
JOIN pg_class c ON t.tgrelid = c.oid
JOIN pg_namespace n ON c.relnamespace = n.oid
WHERE n.nspname = 'auth'
  AND c.relname = 'users'
  AND tgname = 'on_auth_user_created';
```

**Expected:** one row

---

## 7. PostgreSQL comments (CI)

Repo CI runs `npm run db:docs:check` — migrations from `20260406100000` onward must include `COMMENT ON TABLE/COLUMN/VIEW/FUNCTION/POLICY` and no `TODO:` placeholders.

Verify undocumented objects:

```sql
SELECT c.relname AS object_name, 'table' AS kind
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'r'
  AND obj_description(c.oid) IS NULL;
```

Phase 4 migrations should leave **no** undocumented public tables.

---

## 8. TypeScript types

```bash
npm run type-check
```

Committed `src/lib/supabase-types.ts` should list only `profiles` under `Tables` and `get_storage_object_keys_by_owner` under `Functions`.

After deploying to live:

```bash
npm run types:generate
git diff src/lib/supabase-types.ts
```

No diff expected when types are in sync.

---

## 9. Manual app flows (fresh project)

1. **Sign up** — profile row created (check `profiles` in Table Editor).
2. **Edit profile / username** — update succeeds; invalid usernames rejected.
3. **Upload avatar** — object under `{user_id}/` in `user-avatars`.
4. **Change language** — `preferred_language` updates on `profiles`.
5. **Delete account** — Edge Function clears Storage then removes auth user; profile gone.

---

## 10. Repo CI

```bash
npm run migrations:check
npm run db:docs:check
npm run ci:local
```

All should pass before opening a PR.
