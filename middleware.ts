/**
 * Next.js Edge middleware — production waitlist access gate and session refresh.
 *
 * NOTE: this MUST stay `middleware.ts` (edge runtime), NOT Next 16's `proxy.ts`.
 * `proxy` always runs on the Node.js runtime, and @opennextjs/cloudflare rejects
 * Node.js middleware at build time ("Node.js middleware is not currently
 * supported"). `middleware.ts` keeps the edge runtime OpenNext/Workers requires —
 * and edge is the canonical runtime for the Supabase SSR cookie-refresh pattern.
 *
 * The matcher covers every route so the waitlist decision runs before customer
 * pages and APIs. Supabase refresh remains limited to the original auth surfaces;
 * admin authorisation and callback signatures stay in their existing handlers.
 */

import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";
import { AUTH_SURFACE_ENABLED } from "@/config/auth-surface";
import { waitlistOnlyMode } from "@/config/waitlist";
import { readEnv } from "@/lib/env";
import { routeDecision } from "@/lib/waitlist/route-policy";

export async function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const decision = routeDecision(path, request.method, waitlistOnlyMode());
  if (decision === "closed") {
    return new NextResponse("Not found", {
      status: 404,
      headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
    });
  }
  if (decision === "redirect") {
    const response = NextResponse.redirect(new URL("/", request.url), {
      status: 307,
    });
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("X-Robots-Tag", "noindex");
    return response;
  }
  const response = NextResponse.next({ request });

  // Dark until deliberately enabled — the routes themselves also 404 when off.
  // AUTH_SURFACE_ENABLED covers BOTH dashboards, which is load-bearing: a
  // customer signed into /dashboard must still get a refreshed session cookie
  // even when the admin dashboard is off, and vice versa.
  const refreshPath = [
    "/login",
    "/signup",
    "/admin",
    "/api/admin",
    "/dashboard",
  ].some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
  if (!AUTH_SURFACE_ENABLED || !refreshPath) return response;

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
  // Gate every app route; routeDecision exempts assets and approved callbacks.
  // Keep middleware.ts on Edge for OpenNext (proxy.ts runs on Node).
  matcher: ["/:path*"],
};
