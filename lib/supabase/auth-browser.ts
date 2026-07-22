/**
 * Browser-side Supabase AUTH client (@supabase/ssr).
 *
 * Used ONLY by the login form to request a magic link (signInWithOtp) and manage
 * the session cookie in the browser. It is handed the url + anon key as arguments
 * (threaded down from a Server Component prop) rather than reading NEXT_PUBLIC_
 * env, because this app resolves env at runtime on the Worker — see
 * lib/env.ts (SUPABASE_ANON_KEY). The anon key is non-secret and RLS-scoped.
 */

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

export function createAuthBrowserClient(
  url: string,
  anonKey: string,
): SupabaseClient {
  // createBrowserClient defaults to document.cookie for storage — no adapter needed.
  return createBrowserClient(url, anonKey);
}
