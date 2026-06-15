# Walking distance and time model (matrix and helpers)

This document is the **single source of truth** for how Wandr derives **walking distance** and **base walking duration** for the **local walking matrix** (`getWalkingDurationMatrixSeconds` in [`src/lib/walking-eta.ts`](../src/lib/walking-eta.ts)) and related helpers. There is **no external network routing service** in this path—matrices are computed on-device from chord geometry and pacing constants.

## Chord distance

**Chord distance** is the great-circle (Haversine) distance in meters between two WGS84 coordinates. It is the straight-line distance on the globe, not along sidewalks.

## Matrix outputs (`WalkingDurationMatrixResult`)

- **`legDistanceMeters`**: built with [`buildChordDistanceMetersMatrix`](../src/lib/walking-eta.ts) — **chord only** per cell (0 on the diagonal). This is what list/matrix UIs should use when they want “distance as drawn straight on the map.”
- **`matrix`**: walking **seconds** per cell before the user’s ETA buffer — chord length × **`OFFLINE_STRAIGHT_LINE_DETOUR_FACTOR`** (currently **1.28**), then divided by **~5 km/h** (see `offlineStraightLineWalkingSecondsFromMeters` and `FALLBACK_WALKING_SPEED_M_PER_S` in code).

So: **detour applies only to time**, not to the matrix’s displayed leg length.

User-facing labels then apply [`applyEtaBufferSeconds`](../src/lib/walking-eta.ts) using `navigation_eta_buffer_percent` from `user_settings`.

## Effective-walk helpers (non-matrix UI)

[`effectiveWalkMetersFromChordMeters`](../src/lib/walking-eta.ts) and [`effectiveWalkWalkingSecondsFromChordMeters`](../src/lib/walking-eta.ts) still expose **chord × detour** as a distance and matching seconds for screens that intentionally show an “effective” length (e.g. compass strip, navigation preview). They are **not** the same as `legDistanceMeters` in the matrix, which stays raw chord.

## Schema history

`user_settings.navigation_compass_distance_mode` previously toggled compass display between routed leg length and raw chord. That column was **removed**; see the migration [`20260514094120_drop_user_settings_navigation_compass_distance_mode.sql`](../supabase/migrations/20260514094120_drop_user_settings_navigation_compass_distance_mode.sql).
