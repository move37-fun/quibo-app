/**
 * ============================================================================
 *  ADMIN DASHBOARD — FEATURE GATE + ROLE MODEL
 * ============================================================================
 *
 *  Single source of truth for the internal admin dashboard's go-live gate and
 *  role model. Mirrors the code-only, default-closed flag pattern used by
 *  config/billing.ts (BILLING_ENABLED) and config/trade-rates.ts
 *  (RATES_SIGNED_OFF): a boolean flipped in ONE line, never read from env/Supabase.
 *
 *  Why a flag at all: the dashboard adds shared runtime (middleware + new routes).
 *  While this is `false`, /login, /admin, /dashboard and /api/admin/* are dark
 *  (they 404) and middleware is a no-op pass-through, so the live customer app is
 *  unaffected until the dashboard is deliberately enabled. The middleware matcher
 *  is ALSO scoped to those paths only — belt and suspenders.
 */

/** Go-live gate for the whole admin/auth surface. Flip to `true` to enable. */
export const ADMIN_DASHBOARD_ENABLED = false;

/**
 * Authenticated-user role. `admin` reaches /admin; every other role is routed to
 * /dashboard (the future user dashboard, a placeholder in v1). Kept deliberately
 * small — richer roles can be added to the `app_role` DB enum + this union later.
 */
export type AppRole = "admin" | "user";

/** The privileged role. */
export const ADMIN_ROLE: AppRole = "admin";

/**
 * Where a freshly-authenticated user lands, by role. The one place role→route
 * mapping lives, so the login callback and the layouts stay in sync.
 */
export function roleHomePath(role: AppRole): string {
  return role === ADMIN_ROLE ? "/admin" : "/dashboard";
}
