/**
 * ============================================================================
 *  SHARED SIGN-IN SURFACE — DERIVED GATE
 * ============================================================================
 *
 *  /login and /auth/callback are not owned by either dashboard. They are the
 *  ONE door into a session, shared by staff signing in to /admin and customers
 *  signing in to /dashboard. So neither dashboard's flag can gate them on its
 *  own — the door is lit while EITHER surface behind it is lit, and dark only
 *  when both are.
 *
 *  Why this is a named predicate rather than `!A && !B` at each call site:
 *  middleware.ts got the combination right from the start, while
 *  app/login/page.tsx and app/auth/callback/route.ts kept reading
 *  ADMIN_DASHBOARD_ENABLED alone. That left a customer-only environment
 *  (CUSTOMER_DASHBOARD_ENABLED="true", ADMIN_DASHBOARD_ENABLED unset) serving
 *  /dashboard while 404ing both /login and /auth/callback — so the dashboard
 *  redirected an unauthenticated visitor to a 404, and a magic link could not
 *  be redeemed. The customer surface was reachable only by someone who already
 *  held a session cookie, which nothing could mint. Same shape as
 *  isSupportedTaxRegion in config/tax-rates.ts: derive the predicate once so no
 *  call site can hardcode half of it and drift.
 *
 *  This flag does NOT authorise anything. It says only whether the sign-in
 *  surface exists in this environment; who may sign in is still decided by
 *  Supabase (LoginForm sets shouldCreateUser: false, so only accounts that
 *  already exist get a link), and what they may then see is still decided by
 *  each dashboard's own flag plus requireAdmin()/getCurrentProfile().
 *
 *  IT DOES NOT GATE /signup, which is deliberately NARROWER. Account creation
 *  reads CUSTOMER_DASHBOARD_ENABLED on its own, because there is nothing to sign
 *  up for when the customer dashboard is dark — and deriving it from this union
 *  instead would let anyone self-provision an account on an admin-only
 *  deployment. So: /login and /auth/callback are the shared door and use this
 *  flag; /signup is a customer-only door and uses the customer flag alone.
 *
 *  SERVER-SIDE ONLY, like both flags it derives from.
 * ============================================================================
 */

import { ADMIN_DASHBOARD_ENABLED } from "@/config/admin";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";

/**
 * Whether the shared sign-in surface (/login, /auth/callback) is live in this
 * environment. True while either dashboard is enabled; false only when both
 * are dark, which is when those routes 404 and middleware is a pass-through.
 */
export const AUTH_SURFACE_ENABLED =
  ADMIN_DASHBOARD_ENABLED || CUSTOMER_DASHBOARD_ENABLED;
