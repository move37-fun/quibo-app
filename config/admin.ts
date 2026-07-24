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
 *  While this is `false`, /login, /admin, /dashboard and /api/admin/* are dark
 *  (they 404) and middleware is a no-op pass-through, so the live customer app is
 *  unaffected until the dashboard is deliberately enabled. The middleware matcher
 *  is ALSO scoped to those paths only — belt and suspenders.
 *
 *  SERVER-SIDE ONLY: readEnv reads the Cloudflare Worker context (empty in the
 *  browser), and every consumer of this flag is server-only (middleware, the
 *  admin/dashboard/login server components, /auth/callback, and the /api/admin/*
 *  routes) — no client bundle imports it.
 */

import { readEnv } from "@/lib/env";

/**
 * Go-live gate for the whole admin/auth surface. Set the non-secret Worker var
 * ADMIN_DASHBOARD_ENABLED="true" on an environment to enable it there.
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
 */
export function roleHomePath(role: AppRole): string {
  return role === ADMIN_ROLE ? "/admin" : "/dashboard";
}
