# Migration history update after renaming duplicate-numbered files

After renaming migrations from `NNN_name.sql` to `NNN_MM_name.sql` (e.g. `007_add_...` → `007_01_add_...`, `007_02_verify_...`), existing databases that already applied the old filenames must have their migration history updated so `supabase db push` does not re-apply them.

Supabase records applied migrations in **`supabase_migrations.schema_migrations`**. The **`version`** column is the primary key and is what the CLI uses to decide whether a migration has been applied (it compares the local migration filename to `version`).

## Option (a): Update existing rows (old filename → new filename)

Use this when your DB already has rows for the old migration names (e.g. `name = '007_add_translation_stats_cache'` or `version` matching that migration).

### 1. Map old → new

| Old (name or version)                   | New version (filename)                         | New name                                   |
| --------------------------------------- | ---------------------------------------------- | ------------------------------------------ |
| 007_add_translation_stats_cache         | 007_01_add_translation_stats_cache.sql         | 007_01_add_translation_stats_cache         |
| 007_verify_translation_stats            | 007_02_verify_translation_stats.sql            | 007_02_verify_translation_stats            |
| 020_explore_published_index             | 020_01_explore_published_index.sql             | 020_01_explore_published_index             |
| 020_fix_function_search_path_and_mv_api | 020_02_fix_function_search_path_and_mv_api.sql | 020_02_fix_function_search_path_and_mv_api |
| 021_extend_guides_public_with_cover     | 021_01_extend_guides_public_with_cover.sql     | 021_01_extend_guides_public_with_cover     |
| 021_revoke_mv_from_authenticated        | 021_02_revoke_mv_from_authenticated.sql        | 021_02_revoke_mv_from_authenticated        |

### 2. If matching by `name`

- **Single row per migration:**  
  `UPDATE supabase_migrations.schema_migrations SET version = '<new_version>', name = '<new_name>' WHERE name = '<old_name>';`

- **Duplicate rows (same migration applied twice):**  
  Delete the duplicate row(s), then run the UPDATE above for the row you keep. Example for 020_explore on live (two rows):

  ```sql
  DELETE FROM supabase_migrations.schema_migrations WHERE version = '20260217130109';  -- keep the other
  UPDATE supabase_migrations.schema_migrations SET version = '020_01_explore_published_index.sql', name = '020_01_explore_published_index' WHERE version = '20260217115848';
  ```

### 3. If your DB uses short `name` (e.g. test: `explore_published_index`)

Update the row where `name` matches the old short name, and set both `version` and `name` to the new values:

```sql
UPDATE supabase_migrations.schema_migrations SET version = '020_01_explore_published_index.sql', name = '020_01_explore_published_index' WHERE name = 'explore_published_index';
```

### 4. Do not insert fake rows

Only update or delete existing rows. Do not insert a row for a migration that was never applied; otherwise the CLI will skip it and the schema will be missing that migration.

---

## Applied 2025-02-17 (wandr-live and wandr-test)

**wandr-live:** Deleted 4 duplicate rows (later timestamps for 020/021), then updated 5 rows so `version` and `name` match the new filenames. `007_verify_translation_stats` had no row on live (only `007_add_...` existed), so no row for `007_02_verify_translation_stats.sql` was added.

**wandr-test:** Updated 4 rows (short names → new version+name) for 020 and 021. Test had no rows for 007_add/007_verify under those names, so no 007 updates; if test is missing 007_01/007_02, the next `supabase db push` will apply them.

**Exact SQL used (live):**

```sql
DELETE FROM supabase_migrations.schema_migrations WHERE version IN ('20260217130109','20260217130113','20260217130126','20260217130127');
UPDATE supabase_migrations.schema_migrations SET version = '007_01_add_translation_stats_cache.sql', name = '007_01_add_translation_stats_cache' WHERE version = '20260217115251';
UPDATE supabase_migrations.schema_migrations SET version = '020_01_explore_published_index.sql', name = '020_01_explore_published_index' WHERE version = '20260217115848';
UPDATE supabase_migrations.schema_migrations SET version = '020_02_fix_function_search_path_and_mv_api.sql', name = '020_02_fix_function_search_path_and_mv_api' WHERE version = '20260217115852';
UPDATE supabase_migrations.schema_migrations SET version = '021_01_extend_guides_public_with_cover.sql', name = '021_01_extend_guides_public_with_cover' WHERE version = '20260217115856';
UPDATE supabase_migrations.schema_migrations SET version = '021_02_revoke_mv_from_authenticated.sql', name = '021_02_revoke_mv_from_authenticated' WHERE version = '20260217115857';
```

**Exact SQL used (test):**

```sql
UPDATE supabase_migrations.schema_migrations SET version = '020_01_explore_published_index.sql', name = '020_01_explore_published_index' WHERE name = 'explore_published_index';
UPDATE supabase_migrations.schema_migrations SET version = '020_02_fix_function_search_path_and_mv_api.sql', name = '020_02_fix_function_search_path_and_mv_api' WHERE name = 'fix_function_search_path_and_mv_api';
UPDATE supabase_migrations.schema_migrations SET version = '021_01_extend_guides_public_with_cover.sql', name = '021_01_extend_guides_public_with_cover' WHERE name = 'extend_guides_public_with_cover';
UPDATE supabase_migrations.schema_migrations SET version = '021_02_revoke_mv_from_authenticated.sql', name = '021_02_revoke_mv_from_authenticated' WHERE name = 'revoke_mv_from_authenticated';
```
