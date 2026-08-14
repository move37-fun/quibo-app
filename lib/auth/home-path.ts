/**
 * Where a freshly-authenticated user lands, given which dashboards are actually
 * live in this environment (server-only — it reads both gates).
 *
 * roleHomePath (config/admin.ts) stays the PURE role→route mapping and is still
 * the only place that mapping lives. This wraps it with the one thing that
 * mapping cannot know: whether the route it names is switched on here. Since
 * the two dashboards are deliberately gated separately, an environment can run
 * one without the other — and sending a successfully signed-in user to a route
 * that notFound()s makes a working sign-in look broken.
 *
 * The degrade is one-way and never grants anything: /admin still calls
 * requireAdmin(), and /dashboard still resolves the case by verified session
 * email, so a user redirected here sees exactly what their role allows. Landing
 * a non-admin on /admin means a redirect back out, which is honest; landing
 * them on a 404 is not.
 */

import "server-only";
import {
  ADMIN_DASHBOARD_ENABLED,
  type AppRole,
  roleHomePath,
} from "@/config/admin";
import { AUTH_SURFACE_ENABLED } from "@/config/auth-surface";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";

export function signedInHomePath(role: AppRole): string {
  const home = roleHomePath(role);

  // Both dark ⇒ there is no lit route to degrade to, so return the pure
  // mapping. Unreachable in practice (the sign-in surface 404s on this same
  // flag before any role is resolved), but without it the admin branch below
  // would "degrade" to a /dashboard that is equally dark.
  if (!AUTH_SURFACE_ENABLED) return home;

  // Compared against roleHomePath's own output rather than branching on `role`,
  // so the mapping is never duplicated. A home this doesn't recognise (a role
  // added later) falls through to the pure mapping instead of being silently
  // rerouted — the safe default, since only these two routes carry a gate.
  if (home === "/admin" && !ADMIN_DASHBOARD_ENABLED) return "/dashboard";
  if (home === "/dashboard" && !CUSTOMER_DASHBOARD_ENABLED) return "/admin";
  return home;
}
