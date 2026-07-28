/**
 * Local cache of the sandbox test user, its OAuth tokens, and the stable device id.
 *
 * Without this, every run would mint a brand-new test user and force a browser sign-in. With
 * it, run 1 is interactive and runs 2..N inside the 4-hour token life are not — which makes
 * the negative-control runs (wrong NINO, unsubscribed API) actually pleasant to do.
 *
 * The file holds a password and two tokens, so it is written 0600 and gitignored. Every
 * secret in it is passed to registerSecret() on load, so it stays scrubbed from output even
 * though it lives on disk in the clear.
 */

import { chmod, readFile, rm, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  API_VERSIONS,
  BASE_URL,
  CLIENT_ID,
  FRESH,
  TEST_USER_MAX_AGE_DAYS,
  TEST_USER_SERVICE_NAMES,
} from "./config";
import { hmrcFetch, registerSecret, type Secret, step } from "./hmrc-client";
import type { BrowserTelemetry } from "./callback-server";
import type { UserTokens } from "./oauth";

const SESSION_FILE = join(dirname(dirname(fileURLToPath(import.meta.url))), ".hmrc-session.json");

export type TestUser = {
  userId: string;
  password: string;
  nino: string;
  mtdItId?: string;
  saUtr?: string;
};

export type CachedSession = {
  version: 2;
  baseUrl: string;
  /** sha256(clientId) prefix — detects an application swap without storing the id itself. */
  clientIdFingerprint: string;
  /**
   * sha256 of the SORTED service-name list the test user was minted with.
   *
   * Load-bearing: without it, changing HMRC_TEST_USER_SERVICES would silently reuse the
   * previously cached user. A run intended to test a NON-MTD subcontractor would quietly
   * exercise the MTD-enrolled one instead and "prove" the opposite of the truth.
   */
  serviceFingerprint: string;
  createdAt: string;
  /** Stable UUID standing in for the first-party device cookie a real web app would set. */
  deviceId: string;
  testUser: TestUser;
  browser?: BrowserTelemetry;
  /** Browser source port observed at the OAuth callback; reused so cached runs match. */
  remotePort?: number;
  tokens?: UserTokens & { obtainedAt: string };
};

function fingerprint(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 12);
}

/**
 * Fingerprint of the enrolment set a test user was minted with. Sorted, so listing the same
 * services in a different order is correctly treated as the same user.
 */
export function serviceFingerprint(): string {
  return fingerprint([...TEST_USER_SERVICE_NAMES].sort().join(","));
}

function ageInDays(iso: string): number {
  return (Date.now() - new Date(iso).getTime()) / 86_400_000;
}

/** Re-registers everything sensitive in a loaded session so scrub() keeps working. */
function registerSessionSecrets(s: CachedSession): void {
  registerSecret(s.testUser.password, "test_user_password");
  if (s.tokens) {
    registerSecret(s.tokens.accessToken, "user_token");
    registerSecret(s.tokens.refreshToken, "refresh_token");
  }
}

/**
 * Loads the cached session, or returns null with a printed reason.
 *
 * Invalidation is ordered cheapest-first and each rule prints why, because "it opened a
 * browser again and I don't know why" is exactly the kind of friction that makes people stop
 * running a smoke test.
 */
export async function loadSession(stepNo: number): Promise<CachedSession | null> {
  if (FRESH) {
    await clearSession();
    step(stepNo, "--fresh: discarded any cached session.");
    return null;
  }

  let parsed: CachedSession;
  try {
    parsed = JSON.parse(await readFile(SESSION_FILE, "utf8")) as CachedSession;
  } catch {
    return null; // absent or unreadable — silent, this is the normal first run
  }

  if (parsed.version !== 2) {
    step(stepNo, "cached session has an old format — starting fresh.");
    return null;
  }
  if (parsed.baseUrl !== BASE_URL || parsed.clientIdFingerprint !== fingerprint(CLIENT_ID)) {
    step(stepNo, "cached session belongs to a different application or environment — starting fresh.");
    return null;
  }
  // Reusing a user minted with a DIFFERENT enrolment set would answer a different question
  // than the one being asked, so this must invalidate rather than warn.
  if (parsed.serviceFingerprint !== serviceFingerprint()) {
    step(
      stepNo,
      `cached test user was minted with different enrolments — starting fresh (now: ${TEST_USER_SERVICE_NAMES.join(", ")}).`,
    );
    return null;
  }
  if (ageInDays(parsed.createdAt) > TEST_USER_MAX_AGE_DAYS) {
    step(
      stepNo,
      `cached test user is ${ageInDays(parsed.createdAt).toFixed(1)} days old (limit ${TEST_USER_MAX_AGE_DAYS}) — starting fresh.`,
    );
    return null;
  }

  registerSessionSecrets(parsed);
  return parsed;
}

export async function saveSession(s: CachedSession): Promise<void> {
  await writeFile(SESSION_FILE, JSON.stringify(s, null, 2), { mode: 0o600 });
  // writeFile's mode only applies at creation, so enforce it on every write.
  await chmod(SESSION_FILE, 0o600);
}

export async function clearSession(): Promise<void> {
  await rm(SESSION_FILE, { force: true });
}

/** True when the cached access token is expired or within two minutes of it. */
export function tokensAreStale(tokens: CachedSession["tokens"]): boolean {
  if (!tokens) return true;
  const expiresAt = new Date(tokens.obtainedAt).getTime() + tokens.expiresIn * 1000;
  return Date.now() >= expiresAt - 120_000;
}

export function newDeviceId(): string {
  return randomUUID();
}

/**
 * Mints a sandbox test user enrolled in the services that produce the identifiers a CIS
 * refund needs: NINO, SA UTR and MTD-IT ID.
 */
export async function createTestUser(stepNo: number, appToken: Secret): Promise<TestUser> {
  // Printed before the call: which enrolments a user was minted with determines how every
  // later result must be read, so it belongs in the transcript as evidence.
  step(stepNo, `minting test user with services: ${TEST_USER_SERVICE_NAMES.join(", ")}`);
  const res = await hmrcFetch({
    method: "POST",
    path: "/create-test-user/individuals",
    version: API_VERSIONS.testUser,
    token: appToken,
    jsonBody: { serviceNames: TEST_USER_SERVICE_NAMES },
  });

  step(stepNo, `POST /create-test-user/individuals → status ${res.status} ${res.statusText}`);

  if (res.status < 200 || res.status >= 300 || !res.json) {
    step(stepNo, `body: ${res.bodyText}`);
    throw new Error(`Create Test User failed with status ${res.status}`);
  }

  const body = res.json as Record<string, unknown>;
  const userId = String(body.userId ?? "");
  const password = String(body.password ?? "");
  const nino = String(body.nino ?? "");

  if (!userId || !password || !nino) {
    step(stepNo, `unexpected body shape: ${res.bodyText}`);
    throw new Error("Create Test User response was missing userId/password/nino.");
  }

  registerSecret(password, "test_user_password");

  const user: TestUser = {
    userId,
    password,
    nino,
    mtdItId: body.mtdItId ? String(body.mtdItId) : undefined,
    saUtr: body.saUtr ? String(body.saUtr) : undefined,
  };

  // Sandbox-only identifiers, safe (and necessary) to print — you need them to sign in.
  step(stepNo, `test user created: nino=${user.nino} mtdItId=${user.mtdItId ?? "-"} saUtr=${user.saUtr ?? "-"}`);
  return user;
}
