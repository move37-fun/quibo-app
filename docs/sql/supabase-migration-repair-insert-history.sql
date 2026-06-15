-- One-time fix: repopulate migration history when the remote schema is already applied
-- but the migration history was cleared or doesn't match local filenames.
--
-- For timestamp-named migrations (YYYYMMDDHHmmss_*.sql), the CLI matches remote "version"
-- by the 14-digit timestamp prefix. Use the numeric version below, not the full filename stem.
--
-- ========== REPAIR: Phantom remote version ==========
-- If CI fails with "Remote migration versions not found in local migrations directory"
-- and suggests "supabase migration repair --status reverted <version>", the remote has a
-- version (e.g. from an MCP or Dashboard apply) that doesn't exist as a file in the repo.
-- Remove it so the next db push can run the repo's migrations:
--
--   DELETE FROM supabase_migrations.schema_migrations WHERE version = '<version>';
--
-- Example: DELETE ... WHERE version = '20260218102257'; (then db push will apply 00400, 00500)
-- Run in Supabase Dashboard → SQL Editor (wandr-test or wandr-live). Or locally:
--   supabase migration repair --status reverted <version>
--
-- 2026-02-18: Phantom 20260218110029 was from MCP apply of readd_fk_indexes_and_consolidate_translations;
-- repo has that migration as 20260218100600. Removed 20260218110029 so db push applies 00600 (idempotent).
--
-- ========== Option A: Mark only initial schema as applied ==========
-- (so next db push runs the fix migration):
--
DELETE FROM supabase_migrations.schema_migrations;
INSERT INTO supabase_migrations.schema_migrations (version) VALUES
  ('20260218100000');
--
-- Option B: Mark both migrations as applied (so next db push does nothing):
--
-- DELETE FROM supabase_migrations.schema_migrations;
-- INSERT INTO supabase_migrations.schema_migrations (version) VALUES
--   ('20260218100000'),
--   ('20260218100100');
--
-- Run Option A or B once in Supabase Dashboard → SQL Editor (wandr-test or wandr-live).
-- Then `supabase db push` will either apply 20260218100100 (Option A) or report in sync (Option B).
--
-- ========== HISTORICAL (old 46-migration setup, kept for reference) ==========
-- The block below was used before we squashed to 20260218100000_initial_schema.sql. Do not run it
-- unless you are on an old branch that still has the 46 migration files.
--
/*
INSERT INTO supabase_migrations.schema_migrations (version) VALUES
  ('000_base_schema_guides_pois'),
  ('001_profiles_setup'),
  ('002_categories_setup'),
  ('003_guide_interactions'),
  ('004_rename_favorites_to_saves'),
  ('005_add_preferred_language'),
  ('006_poi_localizations_rls'),
  ('007_01_add_translation_stats_cache'),
  ('008_performance_indexes'),
  ('009_add_photo_and_waypoint_indexes'),
  ('010_add_guide_status_enum'),
  ('011_add_waypoint_localizations'),
  ('012_remove_unused_tables'),
  ('013_add_status_and_interaction_indexes'),
  ('014_materialize_interaction_stats'),
  ('015_re_add_categories'),
  ('016_assign_categories_to_existing_guides'),
  ('017_seed_sample_guides'),
  ('018_consolidate_categories_and_descriptions'),
  ('019_fix_security_definer_views'),
  ('020_01_explore_published_index'),
  ('021_01_extend_guides_public_with_cover'),
  ('022_fix_rls_initplan_and_duplicate_indexes'),
  ('023_consolidate_multiple_permissive_policies'),
  ('024_drop_unused_indexes'),
  ('025_add_indexes_for_foreign_keys'),
  ('026_fix_guides_public_with_cover_security_definer'),
  ('027_unschedule_refresh_guide_interaction_stats_cron'),
  ('028_guide_waypoints_select_public_guides'),
  ('029_consolidate_guide_waypoints_select_policy'),
  ('030_guide_rating_stats_cache'),
  ('031_rename_localizations_to_translations'),
  ('032_backfill_guide_translations_default_lang'),
  ('033_user_settings'),
  ('034_add_wellness_relaxation_category'),
  ('035_fix_rls_auth_initplan_policies'),
  ('036_refresh_guide_interaction_stats_only_when_dirty'),
  ('037_add_navigation_preferences_to_user_settings'),
  ('038_shared_routes'),
  ('039_cron_delete_expired_shared_routes'),
  ('040_unschedule_delete_expired_shared_routes'),
  ('041_enable_rls_on_guide_interaction_stats_refresh_state'),
  ('042_fix_shared_routes_auth_rls_initplan'),
  ('043_fix_rls_initplan_remaining_policies'),
  ('044_consolidate_guide_categories_policies'),
  ('045_drop_duplicate_permissive_policies')
ON CONFLICT (version) DO NOTHING;
*/
