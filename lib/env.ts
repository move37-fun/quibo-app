/**
 * Runtime environment access.
 *
 * On Cloudflare Workers the bindings (vars + secrets) live on the request
 * context, not `process.env`. `getCloudflareContext()` exposes them; under
 * `next dev`, `initOpenNextCloudflareForDev()` (see next.config.ts) makes the
 * same call work against `.dev.vars`. We fall back to `process.env` so the code
 * also runs under plain Node (tests, non-Cloudflare hosts).
 */

import { getCloudflareContext } from "@opennextjs/cloudflare";

export interface AppEnv {
  /** Supabase project URL, e.g. https://abcd.supabase.co (per environment). */
  SUPABASE_URL?: string;
  /** Supabase service-role key — SERVER-ONLY secret. Never exposed to the client. */
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

/** Read a single env value, preferring the Cloudflare context, then process.env. */
export function readEnv(key: keyof AppEnv): string | undefined {
  try {
    const cf = getCloudflareContext();
    const fromCf = (cf?.env as Record<string, unknown> | undefined)?.[key];
    if (typeof fromCf === "string" && fromCf.length > 0) return fromCf;
  } catch {
    // getCloudflareContext throws outside a Cloudflare/dev context — fall through.
  }
  const fromProcess =
    typeof process !== "undefined" ? process.env?.[key] : undefined;
  return fromProcess && fromProcess.length > 0 ? fromProcess : undefined;
}
