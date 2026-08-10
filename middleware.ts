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
 * At this commit /dashboard still renders only the staff placeholder —
 * app/dashboard/page.tsx gates on ADMIN_DASHBOARD_ENABLED alone, and the
 * customer dashboard itself lands in a later commit on this branch (Task 11).
 * The early return below already checks CUSTOMER_DASHBOARD_ENABLED
 * (config/customer-dashboard.ts, defaults off) too, ahead of that page
 * landing, so the pass-through is NEITHER-flag-on rather than
 * admin-flag-on: once the customer dashboard lands, a signed-in customer's
 * session cookie must refresh even while the admin dashboard stays dark,
 * and this is already correct for that day. When Supabase auth is
 * unconfigured (local dev without `.dev.vars`) it also passes through.
 *
 * All it does is call getUser() to rotate the session cookie before rendering, so
 * a freshly-refreshed token is present for the server components that gate access
 * (see lib/admin/session.ts). It performs NO authorization itself — redirects live
 * in the layouts via requireAdmin(), which can read the role via the service role.
 */

import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { ADMIN_DASHBOARD_ENABLED } from "@/config/admin";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { readEnv } from "@/lib/env";

export async function middleware(request: NextRequest) {
  const response = NextResponse.next({ request });

  // Dark until deliberately enabled — the routes themselves also 404 when off.
  // Checking BOTH flags (not just the admin one) is load-bearing: a customer
  // signed into /dashboard must still get a refreshed session cookie even
  // when the admin dashboard is off, and vice versa.
  if (!ADMIN_DASHBOARD_ENABLED && !CUSTOMER_DASHBOARD_ENABLED) return response;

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
  matcher: [
    "/admin/:path*",
    "/login",
    "/dashboard/:path*",
    "/api/admin/:path*",
  ],
};
