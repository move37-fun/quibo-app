/**
 * Server-only Supabase client.
 *
 * Uses the SERVICE-ROLE key, so this module must NEVER be imported into client
 * components — only into route handlers / server code. The service role bypasses
 * Row-Level Security, which is why all lead writes go through the server route
 * (the browser never sees a database key).
 */

import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readEnv } from "@/lib/env";

/**
 * Build a service-role Supabase client for the current environment, or return
 * null if the env isn't configured (e.g. local dev without `.dev.vars`).
 */
export function getServiceSupabase(): SupabaseClient | null {
  const url = readEnv("SUPABASE_URL");
  const key = readEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;

  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
