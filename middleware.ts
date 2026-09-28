/**
 * Next.js middleware — Supabase session refresh for the admin/auth surface only.
 *
 * NOTE: this MUST stay `middleware.ts` (edge runtime), NOT Next 16's `proxy.ts`.
 * `proxy` always runs on the Node.js runtime, and @opennextjs/cloudflare rejects
 * Node.js middleware at build time ("Node.js middleware is not currently
 * supported"). `middleware.ts` keeps the edge runtime OpenNext/Workers requires —
 * and edge is the canonical runtime for the Supabase SSR cookie-refresh pattern.
 *
 * Scope is deliberately narrow (see `matcher`): it runs ONLY on /login, /admin,
 * /dashboard and /api/admin/*, so the live customer routes are never touched.
 * /dashboard now renders the real customer case overview
 * (app/dashboard/page.tsx), gated on its own CUSTOMER_DASHBOARD_ENABLED
 * (config/customer-dashboard.ts) rather than the admin flag. The early return
 * below reads AUTH_SURFACE_ENABLED (config/auth-surface.ts) — either dashboard
 * lit, not admin-flag-on — so a signed-in customer's session cookie still
 * refreshes even while the admin dashboard stays dark, and vice versa. /login
 * and /auth/callback share that same derived flag, so the door and the cookie
 * refresh can no longer disagree about when sign-in exists. When Supabase auth
 * is unconfigured (local dev without `.dev.vars`) it also passes through.
 *
 * All it does is call getUser() to rotate the session cookie before rendering, so
 * a freshly-refreshed token is present for the server components that gate access
 * (see lib/admin/session.ts). It performs NO authorisation itself — redirects live
 * in the layouts via requireAdmin(), which can read the role via the service role.
 */

import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { AUTH_SURFACE_ENABLED } from "@/config/auth-surface";
import { readEnv } from "@/lib/env";

export async function middleware(request: NextRequest) {
  const response = NextResponse.next({ request });

  // Dark until deliberately enabled — the routes themselves also 404 when off.
  // AUTH_SURFACE_ENABLED covers BOTH dashboards, which is load-bearing: a
  // customer signed into /dashboard must still get a refreshed session cookie
  // even when the admin dashboard is off, and vice versa.
  if (!AUTH_SURFACE_ENABLED) return response;

  const url = readEnv("SUPABASE_URL");
  const anonKey = readEnv("SUPABASE_ANON_KEY");
  if (!url || !anonKey) return response; // unconfigured ⇒ nothing to refresh

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  // Touch the session so an expiring token is rotated into `response` cookies.
  await supabase.auth.getUser();
  return response;
}

export const config = {
  // Keep this in lockstep with the flag's promise: admin/auth paths only.
  // /signup is here for the same reason as /login — both redirect an ALREADY
  // signed-in visitor to their home, and that check reads the session, so a
  // token expiring mid-visit would otherwise offer a signed-in customer a
  // second account instead of bouncing them to /dashboard.
  matcher: [
    "/admin/:path*",
    "/login",
    "/signup",
    "/dashboard/:path*",
    "/api/admin/:path*",
  ],
};
