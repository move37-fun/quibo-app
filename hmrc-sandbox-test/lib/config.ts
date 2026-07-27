/**
 * Configuration for the HMRC sandbox smoke test — env access, API versions, and the
 * handful of derived constants the other modules share.
 *
 * Loading `dotenv/config` here (rather than in the orchestrator) means every entry point
 * gets `.env` regardless of import order: this module is the first thing anything touches.
 */

import "dotenv/config";

// ── Env plumbing ──────────────────────────────────────────────────────────────

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) {
    throw new Error(`Missing required env var ${name}. Copy .env.example to .env and fill it in.`);
  }
  return v;
}

function optionalEnv(name: string, fallback: string): string {
  return process.env[name] ?? fallback;
}

/** CLIENT_ID and BASE_URL are needed up front — BASE_URL drives even the no-auth step [1]. */
export const CLIENT_ID = requireEnv("HMRC_CLIENT_ID");
export const BASE_URL = requireEnv("HMRC_BASE_URL").replace(/\/$/, "");

/**
 * Resolved lazily so step [1] still works as a pure connectivity check before the secret
 * has been filled in — the original script's behaviour, preserved deliberately.
 */
export function clientSecretValue(): string {
  return requireEnv("HMRC_CLIENT_SECRET");
}

// ── OAuth redirect ────────────────────────────────────────────────────────────

/**
 * Port 8610 dodges Next dev (3000) and the usual 8080. The redirect URI must match what is
 * registered in the Developer Hub BYTE FOR BYTE — a mismatch surfaces as an opaque OAuth
 * error with no hint about the cause, so both halves are env-overridable to make fixing it
 * a one-line change rather than a code edit.
 */
export const REDIRECT_PORT = requirePort(optionalEnv("HMRC_REDIRECT_PORT", "8610"));

/** A bad port must fail loudly: NaN would bind a random port and build a nonsense redirect URI. */
function requirePort(raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`HMRC_REDIRECT_PORT must be an integer 1-65535, got "${raw}".`);
  }
  return n;
}
export const REDIRECT_PATH = optionalEnv("HMRC_REDIRECT_PATH", "/callback");
export const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}${REDIRECT_PATH}`;

/** Scopes every MTD ITSA endpoint we touch sits behind. Space-separated, per OAuth 2.0. */
export const USER_SCOPES = "read:self-assessment write:self-assessment";

// ── Test user ─────────────────────────────────────────────────────────────────

/**
 * Enrolments that mint the CIS-relevant identifiers (NINO, SA UTR, MTD-IT ID).
 * Confirmed against hmrc/api-platform-test-user's create-individual-request.json.
 */
export const TEST_USER_SERVICE_NAMES: string[] = [
  "national-insurance",
  "self-assessment",
  "mtd-income-tax",
];

/**
 * How long a cached test user is trusted before we mint a fresh one.
 *
 * Deliberately conservative: HMRC's published rule is that test users are deleted after
 * THREE MONTHS of inactivity, not seven days. Seven days keeps runs cheap without letting
 * a stale user linger long enough to produce confusing failures. Override if it gets
 * annoying — nothing depends on the exact number.
 */
export const TEST_USER_MAX_AGE_DAYS = Number(optionalEnv("HMRC_TEST_USER_MAX_AGE_DAYS", "7"));

// ── API versions ──────────────────────────────────────────────────────────────

/**
 * The `Accept: application/vnd.hmrc.<version>+json` version per API. These are NOT
 * interchangeable — an unsupported version returns 406 ACCEPT_HEADER_INVALID, and Business
 * Details in particular is v2.0 (both v1.0 and v3.0 404).
 */
export const API_VERSIONS = {
  helloWorld: "1.0",
  testUser: "1.0",
  fraudPreventionHeaders: "1.0",
  businessDetails: "2.0",
  cisDeductions: "3.0",
} as const;

// ── Tax year ──────────────────────────────────────────────────────────────────

/**
 * UK tax year label ("2025-26") for the year that ended most recently before `now`.
 *
 * We use the last COMPLETED year on purpose: retrieval endpoints can reject the in-progress
 * year with RULE_TAX_YEAR_NOT_SUPPORTED, which would read as a failure when it is really a
 * bad question. The UK tax year boundary is 6 April.
 */
export function previousUkTaxYear(now: Date = new Date()): string {
  const month = now.getUTCMonth(); // 0-indexed; 3 = April
  const day = now.getUTCDate();
  const currentYearStarted = month > 3 || (month === 3 && day >= 6);
  const currentStart = currentYearStarted ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const previousStart = currentStart - 1;
  return `${previousStart}-${String((previousStart + 1) % 100).padStart(2, "0")}`;
}

export const TAX_YEAR = optionalEnv("HMRC_TAX_YEAR", previousUkTaxYear());

/** Lets a negative-control run target a NINO the test user is not authorised for. */
export const OVERRIDE_NINO = process.env.HMRC_OVERRIDE_NINO;

// ── Run flags ─────────────────────────────────────────────────────────────────

/** `npm run fresh` / `HMRC_FRESH=1` — discard the cached test user and tokens. */
export const FRESH = process.argv.includes("--fresh") || process.env.HMRC_FRESH === "1";

/** `--no-fph` — omit fraud-prevention headers, to see whether sandbox rejects the call. */
export const SEND_FPH = !process.argv.includes("--no-fph");

/** `HMRC_FPH_FAKE_MFA=1` — emit a fabricated Gov-Client-Multi-Factor (see fraud-headers.ts). */
export const FAKE_MFA = process.env.HMRC_FPH_FAKE_MFA === "1";

/** Identifies this software in the Gov-Vendor-* headers. */
export const VENDOR_PRODUCT_NAME = "Quibo TaxBack";
export const VENDOR_VERSION_KEY = "quibo-hmrc-sandbox-test";
export const VENDOR_VERSION = "0.0.0";
