/**
 * ============================================================================
 *  ADMIN DASHBOARD — FEATURE GATE + ROLE MODEL
 * ============================================================================
 *
 *  Single source of truth for the internal admin dashboard's go-live gate and
 *  role model. Now ENV-DRIVEN (read from the Worker runtime), mirroring the
 *  per-environment gate used by config/paper-post.ts (PAPER_POST_FLOW_ENABLED):
 *  set the non-secret var ADMIN_DASHBOARD_ENABLED="true" per environment, so
 *  "on for staging" vs "on for production" are separate decisions. Unset/absent
 *  ⇒ `false`, so any environment without the var stays dark by default.
 *
 *  Why a gate at all: the dashboard adds shared runtime (middleware + new routes).
 *  While this is `false`, /admin and /api/admin/* are dark (they 404), so the
 *  live customer app is unaffected until the dashboard is deliberately enabled.
 *  The middleware matcher is ALSO scoped to those paths only — belt and suspenders.
 *
 *  WHAT THIS FLAG NO LONGER GATES ON ITS OWN. /dashboard belongs to
 *  CUSTOMER_DASHBOARD_ENABLED (config/customer-dashboard.ts). /login and
 *  /auth/callback are shared by both audiences, so they gate on the derived
 *  AUTH_SURFACE_ENABLED (config/auth-surface.ts) — dark only when BOTH dashboards
 *  are — as does middleware's pass-through. Gating the sign-in surface on this
 *  flag alone left a customer-only environment serving /dashboard while 404ing
 *  the only door into it.
 *
 *  SERVER-SIDE ONLY: readEnv reads the Cloudflare Worker context (empty in the
 *  browser), and every consumer of this flag is server-only (the admin server
 *  components, the /api/admin/* routes, and the two derived flags above) — no
 *  client bundle imports it.
 */

import { readEnv } from "@/lib/env";

/**
 * Go-live gate for the admin surface (/admin, /api/admin/*). Set the non-secret
 * Worker var ADMIN_DASHBOARD_ENABLED="true" on an environment to enable it there.
 * The shared sign-in surface is NOT gated on this alone — see AUTH_SURFACE_ENABLED.
 */
export const ADMIN_DASHBOARD_ENABLED =
  readEnv("ADMIN_DASHBOARD_ENABLED") === "true";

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
 *
 * PURE — it knows nothing about which dashboards are switched on. Call sites that
 * redirect a real user go through signedInHomePath (lib/auth/home-path.ts), which
 * wraps this so nobody is sent to a route that is dark in this environment.
 */
export function roleHomePath(role: AppRole): string {
  return role === ADMIN_ROLE ? "/admin" : "/dashboard";
}
