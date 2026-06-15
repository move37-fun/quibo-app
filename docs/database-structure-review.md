# Database structure review

This document summarizes a review of the Wandr Supabase schema using query performance data and Supabase Performance Advisor warnings. It lists concrete improvements and their root causes.

---

## 1. Query performance summary

### Top consumers of total DB time

| Query / pattern | Role | % total time | Calls | Mean (ms) | Max (ms) | Notes |
|-----------------|------|--------------|-------|-----------|----------|--------|
| **user_settings upsert** (INSERT … ON CONFLICT DO UPDATE) | authenticated | **48.0%** | 409,269 | 6.59 | 534.7 | Single biggest cost; very high call count |
| **refresh_guide_interaction_stats()** | postgres | **40.1%** | 16,736 | 134.6 | 699.0 | Cron/trigger; heavy per run |
| **pgbouncer get_auth** | pgbouncer | 2.2% | 63,304 | 1.9 | 1523.7 | Infra; occasional high max |
| **user_settings SELECT** (by user_id) | authenticated | 1.0% | 641,183 | 0.09 | 245.6 | High volume but low mean; index on user_id is used (cache 100%) |
| **maybe_refresh_guide_interaction_stats()** | postgres | 0.55% | 1,402 | 22.1 | 199.6 | Lighter wrapper around refresh |
| **storage objects** (name + bucket_id) | anon/authenticated | ~0.9% each | ~43–51k | ~1.0–1.2 | 254–747 | Consider composite index if not present |

Observations:

- **user_settings**: Upsert dominates total time. The pattern (read then upsert on every change) is correct for “one row per user,” but the volume (409k calls) drives cost. Application-level improvements (e.g. debounce, batch, or avoid upsert on every keystroke) will have more impact than schema changes. The SELECT by `user_id` is already cheap and cache-friendly.
- **refresh_guide_interaction_stats**: Second-largest consumer. Worth optimizing the function itself and/or how often it runs (cron vs on-demand, and “dirty” checks in `maybe_refresh_guide_interaction_stats`).
- **Cache hit rates** for the main app queries are very high (99.99–100%), so the main gains are from reducing work per query (RLS, policy count, and heavy functions), not from adding indexes for cache.

---

## 2. Performance Advisor warnings

Supabase reports two recurring issues across many tables.

### 2.1 Auth RLS initplan (auth_rls_initplan)

**What it is:** Policies that call `auth.uid()` (or `current_setting`/other auth helpers) directly are evaluated **per row**. Wrapping them in a scalar subquery, e.g. `(select auth.uid())`, makes the planner evaluate them **once per statement** (initplan), which is much cheaper at scale.

**Fix:** For every affected policy, use `(select auth.uid())` instead of `auth.uid()` (and similarly for other auth helpers if used).

**Affected tables and policies (from advisor):**

- **guide_likes**: `guide_likes_select_policy`, `guide_likes_delete_policy`
- **guide_saves**: `guide_saves_select_policy`, `guide_saves_delete_policy`
- **poi_translations** (legacy `poi_localizations` was consolidated in migration 00600): policies now named `poi_translations_select`, `poi_translations_insert`, etc.
- **waypoint_translations** (legacy `waypoint_localizations` was consolidated in migration 00600): policies now named `waypoint_translations_select`, `waypoint_translations_insert`, etc.
- **guides**: `guides_select`, `guides_update`, `guides_delete`
- **guide_ratings**: `guide_ratings_all`
- **guide_favorites** (table is **guide_saves**): `guide_favorites_insert_policy`, `guide_favorites_delete_policy` — note: these policy names may still exist on `guide_saves` if created before the rename
- **guide_translations**: `guide_translations_all`
- **pois**: `pois_update`, `pois_delete`
- **guide_waypoints**: `guide_waypoints_all`
- **guide_photos**: `guide_photos_all`
- **poi_photos**: `poi_photos_all`
- **profiles**: `Users can delete their own profile`

**Root cause in this repo:** The squashed migration `20260218100000_initial_schema.sql` defines two sets of policies:

1. **Early in the file** (e.g. ~lines 35–247, 529–946, 1128–1182, 1739–1800): policies with **snake_case** names (`guides_select`, `guide_ratings_all`, `poi_localizations_*_policy`, etc.) that use **`auth.uid()`**.
2. **Later “consolidation” blocks** (e.g. 023, 035, 042, 043): policies with **Title Case** names (`Guides select`, etc.) that use **`(select auth.uid())`**.

The consolidation sections only **drop** the Title Case (or other alternate) names. They **do not drop** the original snake_case policies. So the database ends up with:

- The **old** policies (snake_case, `auth.uid()`) still in place → **auth_rls_initplan** warnings.
- **Both** old and new policies for the same (table, role, action) → **multiple_permissive_policies** (see below).

So the fix is: in a **new migration**, drop every policy that still uses `auth.uid()` and replace it with an equivalent policy that uses `(select auth.uid())`, and at the same time remove duplicates so only one policy per (table, role, action) remains.

---

### 2.2 Multiple permissive policies (multiple_permissive_policies)

**What it is:** For a given table, role, and action (e.g. SELECT), having **more than one permissive** RLS policy means the planner must evaluate **all** of them on every row. One policy per (table, role, action) is enough and is faster.

**Fix:** For each (table, role, action) that has multiple permissive policies, keep a **single** policy that expresses the intended rule (e.g. “select if public or owner”) and drop the rest.

**Affected tables (from advisor):**

- **guide_categories**: For anon/authenticated/authenticator/dashboard_user, SELECT/UPDATE/DELETE each have two policies (e.g. “Guide categories are viewable by everyone” + “Users can manage categories for their own guides”). Consolidate to one SELECT (everyone) and one per write action (owner-only).
- **guide_photos**: Multiple SELECT policies (“Guide photos select”, `guide_photos_all`, `guide_photos_select`); multiple INSERT/DELETE. Keep one SELECT (public or own guide), one INSERT, one DELETE.
- **guide_ratings**: Multiple policies per action (e.g. “Guide ratings delete by rater” + `guide_ratings_all`). One per action.
- **guide_translations**: Same pattern (e.g. “Guide translations delete by owner” + `guide_translations_all`). One per action.
- **guide_waypoints**: Same (e.g. “Users can delete waypoints from their guides” + `guide_waypoints_all`). One per action.
- **guides**: Two policies per action (e.g. “Guides select” and `guides_select`). Drop the snake_case duplicate and keep the one that uses `(select auth.uid())`.
- **poi_photos**: Multiple SELECT (and write) policies. One per action.
- **pois**: Same (e.g. “POIs select” and `pois_select`). One per action.

**Root cause:** Same as above: the early migration creates one set of policies (snake_case); later blocks create another set (Title Case or different names) but do not drop the early set, so both remain and the linter reports duplicates.

---

## 3. RLS policy naming standard

After the migration below, all affected tables use a single convention:

- **Name:** `table_action` in snake_case, **unquoted** (e.g. `guides_select`, `guide_saves_insert`). Stored in the catalog as lowercase.
- **One policy per action** per table (select, insert, update, delete as applicable).
- **Auth in initplan:** Every policy that needs the current user must use `(SELECT auth.uid())`, not `auth.uid()`.

New RLS policies added in future migrations should follow this convention.

---

## 4. Recommended migration: fix RLS at once

The migration **`20260218100300_rls_standardize_policies.sql`** does the following:

1. **Fixes auth_rls_initplan**  
   Drops every policy that used `auth.uid()` (or similar) and recreates it with the same logical rule using `(SELECT auth.uid())`.

2. **Resolves multiple_permissive_policies**  
   For each table, drops all existing policy names (legacy + consolidated), then creates exactly **one** policy per action with the standardized name `table_action`.

3. **Applies the naming standard**  
   New policies are created with unquoted identifiers (e.g. `guides_select`), so the catalog stores them in lowercase and the convention is consistent.

After applying, re-run the Supabase database linter / Performance Advisor and confirm auth_rls_initplan and multiple_permissive_policies are cleared. Run `npm run types:generate` after applying to production if you expose RPCs or types that depend on schema.

---

## 5. Performance and security migration (20260218100500)

After RLS was standardized, the advisors still reported:

- **Unindexed foreign keys:** `guide_favorites(user_id)`, `shared_routes(created_by)` — add indexes for JOINs and CASCADE.
- **Unused indexes:** Several indexes were never used in the observed workload; dropping them reduces write overhead and speeds `REFRESH MATERIALIZED VIEW CONCURRENTLY` (MV refresh is ~40% of DB time). Migration drops: `idx_guide_interaction_stats_mv_rating`, `idx_guide_interaction_stats_mv_likes`, `idx_guide_interaction_stats_mv_saves`, `idx_guide_photos_created_by`, `idx_guide_ratings_rater_id`, `idx_poi_photos_created_by`.
- **RLS enabled, no policy:** `guide_interaction_stats_refresh_state` had RLS on but no policies. Migration adds explicit `USING (false)` policies for `anon` and `authenticated` so the table is app-inaccessible (cron/service role bypasses RLS).

**Not changed in migration (optional / dashboard):** Unused but kept for now: `idx_profiles_username`, `idx_profiles_email`, `idx_shared_routes_expires_at`. Leaked password protection: enable in Dashboard → Auth → Settings → Password.

---

## 6. Optional improvements

- **user_settings write volume:** The main lever is app-side: reduce how often upserts are triggered (e.g. debounce, or only send changes when leaving the screen). Schema-wise, the table and unique constraint on `user_id` are appropriate; no change required for correctness.
- **refresh_guide_interaction_stats:** Already guarded by “dirty” logic in `maybe_refresh_guide_interaction_stats`. Consider reviewing the cron schedule and the cost of the underlying aggregation/joins so the function stays cheap when it runs.
- **storage `objects` lookup by (name, bucket_id):** If not already present, a composite index on `(bucket_id, name)` can help. This is in the storage schema (Supabase-managed); only change if you have a way to apply it (e.g. documented Supabase hook or support).
- **docs/db-structure.md:** Update the “RLS Policies” and “Best Practices” sections to state that all new RLS policies must use `(select auth.uid())` (and one permissive policy per table/role/action) so future migrations don’t reintroduce the same warnings.

---

## 7. Summary table

| Area | Issue | Cause | Action |
|------|--------|--------|--------|
| **RLS** | auth_rls_initplan on 14 tables | Early policies use `auth.uid()`; never updated | New migration: replace with `(select auth.uid())` in all affected policies |
| **RLS** | multiple_permissive_policies on 8 tables | Early + consolidation policies both kept | Same migration: drop duplicates, keep one policy per (table, role, action) |
| **App** | user_settings upsert ≈48% of DB time | Very high upsert volume | Reduce frequency of upserts in app (debounce / batch) |
| **Backend** | refresh_guide_interaction_stats ≈40% of DB time | Heavy function, many runs | Tune schedule and/or optimize the function and its “dirty” logic |

Fixing the RLS migration will address all current Performance Advisor warnings and reduce per-row overhead on every query that hits those tables.
