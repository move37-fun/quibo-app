/**
 * ============================================================================
 *  CUSTOMER DASHBOARD — GO-LIVE GATE
 * ============================================================================
 *
 *  Single source of truth for the customer-facing dashboard's go-live gate.
 *  Env-driven, unset ⇒ false, mirroring ADMIN_DASHBOARD_ENABLED
 *  (config/admin.ts) and AI_PARSE_ENABLED (config/ai-parse.ts): a non-secret
 *  Worker var so "on for staging" and "on for production" stay separate
 *  decisions, and any environment without the var stays dark by default.
 *
 *  DELIBERATELY SEPARATE FROM ADMIN_DASHBOARD_ENABLED: that flag's promise is
 *  "internal staff surface, dark by default" — the customer surface under
 *  /dashboard must not ride it. Flipping ADMIN_DASHBOARD_ENABLED must never
 *  expose this customer surface, and flipping this flag must never expose the
 *  admin one. This is why middleware.ts's early return checks BOTH flags: the
 *  Supabase session cookie must still refresh for a signed-in customer even
 *  while the admin dashboard is dark.
 * ============================================================================
 */

import { readEnv } from "@/lib/env";

/**
 * Go-live gate for the customer dashboard (/dashboard and its subpaths). Set
 * the non-secret Worker var CUSTOMER_DASHBOARD_ENABLED="true" per environment
 * to enable it there.
 */
export const CUSTOMER_DASHBOARD_ENABLED =
  readEnv("CUSTOMER_DASHBOARD_ENABLED") === "true";
