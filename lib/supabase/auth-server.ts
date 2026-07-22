/**
 * Server-side Supabase AUTH client (@supabase/ssr).
 *
 * This is NOT the data client. It exists ONLY to establish and read the logged-in
 * identity (magic-link session) via the ANON key + request cookies. It never reads
 * the RLS-locked data tables — all PII/table reads go through the service-role
 * client in `lib/supabase/server.ts`. Keeping the two apart preserves the repo's
 * "server-only, service-role reads" invariant.
 *
 * Env is read at runtime (readEnv), matching how this app runs on Cloudflare
 * Workers — no NEXT_PUBLIC_ build-time vars (see lib/env.ts SUPABASE_ANON_KEY).
 */

import "server-only";
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { readEnv } from "@/lib/env";

/** Anon (url + publishable key) config, or null when unconfigured (local dev w/o .dev.vars). */
export function getSupabaseAnonConfig(): {
  url: string;
  anonKey: string;
} | null {
  const url = readEnv("SUPABASE_URL");
  const anonKey = readEnv("SUPABASE_ANON_KEY");
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

/**
 * An auth client bound to the current request's cookies, for use in Server
 * Components, Server Actions and Route Handlers. Returns null when Supabase auth
 * isn't configured. Writing cookies from a Server Component throws (they're
 * read-only there); we swallow that — the middleware is what refreshes the
 * session cookie on each request.
 */
export async function createAuthServerClient(): Promise<SupabaseClient | null> {
  const cfg = getSupabaseAnonConfig();
  if (!cfg) return null;

  const cookieStore = await cookies();
  return createServerClient(cfg.url, cfg.anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component (read-only cookies). Safe to ignore:
          // middleware refreshes the session cookie for subsequent requests.
        }
      },
    },
  });
}
