# Live sync status (wandr-live)

Live (wandr-live, project ref `diajrtolyxpzqefcffhg`) is **fully synced** with the migration set. No sample guides were applied; only categories are seeded as real data.

## Applied on live (via MCP)

All migrations through **042** are applied, plus **043** and **044** (live-only fixes for parity with test):

- **043_fix_rls_initplan_remaining_policies** — Replaced bare `auth.uid()` with `(select auth.uid())` in all remaining RLS policies so live matches test (initplan behaviour).
- **044_consolidate_guide_categories_policies** — guide_categories: one SELECT + separate INSERT/UPDATE/DELETE (matches 023 on test).

**Skipped / adapted:**

- **017_seed_sample_guides** — Intentionally skipped (no sample guides on live).
- 008–009, 011: adapted for live’s `poi_translations` / `waypoint_translations`. 022: only index drops applied; full RLS rewrite skipped. 031 skipped (live already had _translations names). 034, 041 already applied earlier.

**Index names:** PKs on `poi_translations` / `waypoint_translations` are already `poi_localizations_pkey` and `waypoint_localizations_pkey` (same as test after 031). No extra indexes to rename.

**Data:** Only structural and RLS parity; no copy of test data. Categories are from repo seed (015, 018, 034).

## Categories

- Categories come from the **repo seed** only (002 → 015 → 018 → 034): 8 active categories after consolidation, plus Wellness / Relaxation. No data was copied from test.

## After schema changes

Run locally to refresh TypeScript types from live:

```bash
npm run types:generate
```

(Uses live project ID `diajrtolyxpzqefcffhg` per `package.json`.)
