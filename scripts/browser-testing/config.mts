import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const PRIVATE_DIR = resolve(ROOT, ".superpowers/browser-testing");
export const ADMIN_EMAIL = "quibo-browser-admin@example.com";
export const CDP_URL = "http://127.0.0.1:9222";

/** Refuse production, lookalike hosts and path-bearing URLs before using credentials. */
export function testingTarget(
  origin: string,
  vars: Record<string, string | undefined>,
) {
  const url = new URL(origin);
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    !(local
      ? url.protocol === "http:"
      : url.origin === "https://staging.quibo.co.uk")
  )
    throw new Error(
      "Browser testing requires a local HTTP origin or https://staging.quibo.co.uk.",
    );
  if (vars.SUPABASE_URL !== "https://jrfyfzmvrepjnlefimwm.supabase.co")
    throw new Error(
      "Browser testing requires the quibo-test Supabase project.",
    );
  if (!vars.SUPABASE_SERVICE_ROLE_KEY || !vars.SUPABASE_ANON_KEY)
    throw new Error("Missing Supabase service-role or anon key.");
  return {
    origin: url.origin,
    statePath: resolve(
      PRIVATE_DIR,
      `admin-${local ? `local-${url.hostname}-${url.port || "80"}` : "staging"}.json`,
    ),
    supabaseUrl: vars.SUPABASE_URL,
    serviceRoleKey: vars.SUPABASE_SERVICE_ROLE_KEY,
    anonKey: vars.SUPABASE_ANON_KEY,
    baseUrl: url.origin,
  };
}

/** Explicit environment values override .dev.vars, then undergo the same guards. */
export function loadTestingTarget() {
  const path = resolve(ROOT, ".dev.vars");
  if (existsSync(path)) process.loadEnvFile(path);
  return testingTarget(
    process.env.BROWSER_TEST_URL ?? "http://localhost:3000",
    process.env,
  );
}
