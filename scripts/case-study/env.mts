/**
 * Shared environment loading and safety guards for the case-study screenshot harness.
 *
 * Both stages (seed, shoot) import this. It is the single place that decides which
 * Supabase project the harness is allowed to touch, so the refusal cannot be
 * forgotten in one entry point and remembered in the other.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The ONLY project this harness may touch. Production is symmsokstcriudmhjdna and is
 * deliberately absent: an allowlist of one means an unrecognised project also aborts,
 * rather than a denylist that silently permits whatever it has not heard of.
 */
const ALLOWED_SUPABASE_REF = "jrfyfzmvrepjnlefimwm"; // quibo-test (staging)

const here = dirname(fileURLToPath(import.meta.url));
/** Repo root, whether this runs from the main checkout or a nested worktree. */
export const REPO_ROOT = resolve(here, "../..");

/** Parse a .dev.vars / dotenv file into a plain object. Quotes optional, # comments skipped. */
function parseEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    out[match[1]] = match[2]
      .replace(/^"(.*)"$/, "$1")
      .replace(/^'(.*)'$/, "$1");
  }
  return out;
}

export interface HarnessEnv {
  supabaseUrl: string;
  serviceRoleKey: string;
  anonKey: string;
  baseUrl: string;
}

/**
 * Load .dev.vars and assert it points at staging.
 *
 * Throws rather than returning an error, because every caller's correct response to
 * "this might be production" is to stop, and a thrown error cannot be ignored by a
 * caller that forgot to check a return value.
 */
export function loadEnv(baseUrl = "http://localhost:3000"): HarnessEnv {
  const path = resolve(REPO_ROOT, ".dev.vars");
  if (!existsSync(path)) {
    throw new Error(
      `.dev.vars not found at ${path}. Copy it from the main checkout.`,
    );
  }
  const vars = parseEnvFile(path);
  const supabaseUrl = vars.SUPABASE_URL ?? "";

  if (!supabaseUrl.includes(ALLOWED_SUPABASE_REF)) {
    throw new Error(
      `REFUSING TO RUN.\n` +
        `  SUPABASE_URL = ${supabaseUrl || "(unset)"}\n` +
        `  This harness writes test data and may only run against the staging project\n` +
        `  (${ALLOWED_SUPABASE_REF}). Point .dev.vars at staging and try again.`,
    );
  }

  const serviceRoleKey = vars.SUPABASE_SERVICE_ROLE_KEY ?? "";
  const anonKey = vars.SUPABASE_ANON_KEY ?? "";
  if (!serviceRoleKey || !anonKey)
    throw new Error("Missing Supabase keys in .dev.vars");

  return { supabaseUrl, serviceRoleKey, anonKey, baseUrl };
}

/**
 * Environment for a child `next dev` process, with messaging credentials removed.
 *
 * Lead creation really sends WhatsApp via Twilio and .dev.vars holds live credentials.
 * Starving the code path of credentials is safer than routing around it, because the
 * route keeps running exactly as it does in production and simply cannot deliver.
 */
export function mutedEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    TWILIO_ACCOUNT_SID: "",
    TWILIO_AUTH_TOKEN: "",
    TWILIO_MESSAGING_SERVICE_SID: "",
    STRIPE_READONLY_KEY: "", // rk_live_ key; nothing in this harness may read it
  };
}

/** Where captured PNGs land. Outside the repo on purpose: these are artifacts, not source. */
export const OUTPUT_DIR = resolve(
  process.env.HOME ?? "~",
  "Downloads/quibo-screenshots",
);
