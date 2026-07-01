/**
 * HMRC Sandbox API smoke test — throwaway de-risking script.
 * -----------------------------------------------------------------------------
 * Confirms basic connectivity and the OAuth2 client-credentials → create-test-user
 * flow against the HMRC *sandbox* (test-api). NOT production code, NOT wired into
 * quibo-app. Run it, read the labelled output, throw it away.
 *
 * Endpoints exercised (all relative to HMRC_BASE_URL):
 *   1. GET  /hello/world                       — no auth; connectivity check.
 *   2. POST /oauth/token                        — OAuth2 client_credentials grant;
 *                                                 yields an *application-restricted* token.
 *   3. POST /create-test-user/individuals       — app-restricted; mints a sandbox
 *                                                 test user with the requested enrolments.
 *
 * Versioned-API header pattern — every HMRC API call carries:
 *     Accept: application/vnd.hmrc.VERSION+json
 * where VERSION is the API version (bump `API_VERSION` below). The OAuth token
 * endpoint is the one exception: it is a standard form-encoded OAuth2 call and
 * takes no vnd.hmrc Accept header.
 *
 * Docs: https://developer.service.hmrc.gov.uk/api-documentation
 *
 * Run:  npm install && npm start      (see package.json / README.md)
 * -----------------------------------------------------------------------------
 */

import "dotenv/config";

// ── Config ────────────────────────────────────────────────────────────────

/** HMRC API version baked into the `Accept: application/vnd.hmrc.<VERSION>+json` header. Bump as needed. */
const API_VERSION = "1.0";

/**
 * CONFIRMED against HMRC's OpenAPI spec: the create-test-user endpoints use the
 * OAuth2 client_credentials flow with NO scopes (`scopes: {}`). So no scope is
 * requested — leave this empty and getAppToken() omits the `scope` param entirely.
 * (Kept configurable because other HMRC APIs *do* require named scopes.)
 * Source: resources/public/api/conf/1.0/application.yaml — github.com/hmrc/api-platform-test-user
 */
const OAUTH_SCOPE = ""; // empty = send no scope (correct for create-test-user)

/**
 * CONFIRMED against HMRC's schema (create-individual-request.json): the body is
 *   { "serviceNames": [ ... ] }   (serviceNames is required).
 * Valid values: national-insurance, self-assessment, mtd-income-tax, customs-services,
 *   goods-vehicle-movements, import-control-system, mtd-vat,
 *   common-transit-convention-traders, common-transit-convention-traders-legacy.
 * For a CIS tax-refund flow we want the Self Assessment / NINO / MTD-IT identifiers,
 * so we enrol those three. Tweak freely.
 * Source: resources/public/api/conf/1.0/schemas/create-individual-request.json — hmrc/api-platform-test-user
 */
const TEST_USER_SERVICE_NAMES: string[] = [
  "national-insurance",
  "self-assessment",
  "mtd-income-tax",
];

/** Builds the create-test-user request body: { serviceNames: [...] } (confirmed against the HMRC schema). */
function buildCreateTestUserBody(): Record<string, unknown> {
  return {
    serviceNames: TEST_USER_SERVICE_NAMES,
  };
}

// ── Env ─────────────────────────────────────────────────────────────────────

// CLIENT_ID and BASE_URL are needed up front (BASE_URL drives even the no-auth
// step 1). CLIENT_SECRET is resolved lazily inside getAppToken() so that step 1
// still runs as a connectivity check before the secret has been filled in.
const CLIENT_ID = requireEnv("HMRC_CLIENT_ID");
const BASE_URL = requireEnv("HMRC_BASE_URL").replace(/\/$/, "");

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) {
    throw new Error(`Missing required env var ${name}. Copy .env.example to .env and fill it in.`);
  }
  return v;
}

/** Standard HMRC versioned Accept header. */
const hmrcAccept = `application/vnd.hmrc.${API_VERSION}+json`;

// ── Step 1 — Hello World (no auth) ────────────────────────────────────────────

async function helloWorld(): Promise<void> {
  const url = `${BASE_URL}/hello/world`;
  const res = await fetch(url, {
    method: "GET",
    headers: { Accept: hmrcAccept },
  });
  const body = await res.text();
  console.log(`[1] GET /hello/world → status ${res.status} ${res.statusText}`);
  console.log(`[1] body: ${body}`);
  if (!res.ok) {
    throw new Error(`Hello World failed with status ${res.status}`);
  }
}

// ── Step 2 — Application-restricted token (client_credentials) ─────────────────

/** Returns the access token. The caller passes it onward; we never log it. */
async function getAppToken(): Promise<string> {
  const clientSecret = requireEnv("HMRC_CLIENT_SECRET");
  const url = `${BASE_URL}/oauth/token`;
  const form = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: CLIENT_ID,
    client_secret: clientSecret,
  });
  // create-test-user requires no scope; only send one if configured (other APIs may need it).
  if (OAUTH_SCOPE) form.set("scope", OAUTH_SCOPE);

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json", // OAuth token endpoint: plain JSON, not vnd.hmrc.
    },
    body: form,
  });

  const data = (await res.json()) as { access_token?: string; scope?: string; expires_in?: number; error?: string; error_description?: string };

  if (!res.ok || !data.access_token) {
    // Surface the OAuth error WITHOUT echoing any secret.
    console.log(`[2] POST /oauth/token → status ${res.status} ${res.statusText}`);
    console.log(`[2] error: ${data.error ?? "unknown"} — ${data.error_description ?? "(no description)"}`);
    throw new Error("Failed to obtain application-restricted token.");
  }

  console.log(`[2] POST /oauth/token → status ${res.status}`);
  console.log(`[2] token received: YES (scope="${data.scope ?? OAUTH_SCOPE}", expires_in=${data.expires_in ?? "?"}s)`);
  return data.access_token;
}

// ── Step 3 — Create Test User ─────────────────────────────────────────────────

async function createTestUser(accessToken: string): Promise<void> {
  const url = `${BASE_URL}/create-test-user/individuals`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Accept: hmrcAccept,
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(buildCreateTestUserBody()),
  });

  const body = await res.text();
  console.log(`[3] POST /create-test-user/individuals → status ${res.status} ${res.statusText}`);

  if (!res.ok) {
    console.log(`[3] body: ${body}`);
    throw new Error(`Create Test User failed with status ${res.status}`);
  }

  // Print the credentials clearly — these are needed for later user-restricted calls.
  // (These are sandbox-only test credentials, safe to print.)
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(body) as Record<string, unknown>;
  } catch {
    console.log(`[3] body (unparseable JSON): ${body}`);
    return;
  }

  console.log("[3] === Test user created — save these for user-restricted calls ===");
  for (const key of ["userId", "password", "userFullName", "emailAddress", "nino", "mtdItId", "saUtr"]) {
    if (key in parsed) {
      console.log(`[3]   ${key}: ${String(parsed[key])}`);
    }
  }
  // Dump the full payload too, in case the field names differ from the above.
  console.log("[3] full response:");
  console.log(JSON.stringify(parsed, null, 2));
}

// ── Orchestration ─────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log(`HMRC sandbox smoke test — base=${BASE_URL}, API_VERSION=${API_VERSION}\n`);

  try {
    await helloWorld();
  } catch (err) {
    console.error(`[1] Hello World ERROR:`, err instanceof Error ? err.message : err);
  }

  let token: string | undefined;
  try {
    token = await getAppToken();
  } catch (err) {
    console.error(`[2] App token ERROR:`, err instanceof Error ? err.message : err);
  }

  try {
    if (!token) {
      console.log("[3] Skipped — no application-restricted token available.");
    } else {
      await createTestUser(token);
    }
  } catch (err) {
    console.error(`[3] Create Test User ERROR:`, err instanceof Error ? err.message : err);
  }

  console.log("\nDone.");
}

void main();
