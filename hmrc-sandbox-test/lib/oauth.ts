/**
 * The two OAuth flows this smoke test needs.
 *
 * They are NOT interchangeable, and conflating them is the single most likely way to get a
 * confusing failure:
 *
 *   - client_credentials  → an APPLICATION-restricted token. Works for Hello World,
 *                           Create Test User, and the fraud-prevention-header validator.
 *   - authorization_code  → a USER-restricted token. Required by every MTD ITSA endpoint.
 *                           Needs a browser, a test user to sign in as, and a redirect URI
 *                           registered in the Developer Hub.
 *
 * Sending the first where the second is needed yields 401 INCORRECT_ACCESS_TOKEN_TYPE, which
 * classify() reports as a bug in this script rather than a portal problem.
 */

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  BASE_URL,
  CLIENT_ID,
  REDIRECT_PATH,
  REDIRECT_PORT,
  REDIRECT_URI,
  USER_SCOPES,
  clientSecretValue,
} from "./config";
import { printDeliberately, registerSecret, Secret, step } from "./hmrc-client";
import { captureAuthorizationCode, type BrowserTelemetry } from "./callback-server";

export type UserTokens = {
  accessToken: string;
  refreshToken: string;
  scope: string;
  expiresIn: number;
};

type TokenResponse = {
  access_token?: string;
  refresh_token?: string;
  scope?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
};

/** Shared form-POST to /oauth/token. The one place the client secret is revealed. */
async function postToken(form: URLSearchParams): Promise<TokenResponse & { ok: boolean; status: number }> {
  const secret = clientSecretValue();
  // Register at point of use, so the secret is masked even if it ever lands in an
  // echoed request body or an error message.
  registerSecret(secret, "client_secret");
  form.set("client_id", CLIENT_ID);
  form.set("client_secret", secret);

  const res = await fetch(`${BASE_URL}/oauth/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      // The token endpoint is standard OAuth2 — it takes no vnd.hmrc Accept header.
      Accept: "application/json",
    },
    body: form,
  });

  // Read as text and parse defensively: a gateway 502/maintenance page is HTML, and
  // res.json() would throw a bare SyntaxError. During the authorization_code exchange
  // that would happen AFTER the one-time code was spent, forcing a whole new sign-in
  // for what is really just a transient upstream error.
  const raw = await res.text();
  let data: TokenResponse;
  try {
    data = JSON.parse(raw) as TokenResponse;
  } catch {
    data = { error: "non_json_response", error_description: raw.slice(0, 200) };
  }

  // Register both tokens the moment they exist, not at some distant call site.
  if (data.access_token) registerSecret(data.access_token, "user_token");
  if (data.refresh_token) registerSecret(data.refresh_token, "refresh_token");

  return { ...data, ok: res.ok, status: res.status };
}

// ── Application-restricted ────────────────────────────────────────────────────

/**
 * Application-restricted token via client_credentials.
 *
 * create-test-user and the fraud-prevention validator both declare `scopes: {}`, so no scope
 * is requested — sending one would be rejected.
 */
export async function getAppToken(stepNo: number): Promise<Secret> {
  const data = await postToken(new URLSearchParams({ grant_type: "client_credentials" }));

  if (!data.ok || !data.access_token) {
    step(stepNo, `POST /oauth/token → status ${data.status}`);
    step(stepNo, `error: ${data.error ?? "unknown"} — ${data.error_description ?? "(no description)"}`);
    throw new Error("Failed to obtain application-restricted token.");
  }

  step(stepNo, `POST /oauth/token → status ${data.status}`);
  step(stepNo, `application token received (expires_in=${data.expires_in ?? "?"}s)`);
  return new Secret(data.access_token, "app_token");
}

// ── User-restricted ───────────────────────────────────────────────────────────

/**
 * The sandbox /oauth/authorize endpoint 301s to test-www.tax.service.gov.uk, where the test
 * user actually signs in. The browser follows that automatically; we only build the entry URL.
 */
export function buildAuthorizeUrl(state: string): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    scope: USER_SCOPES,
    state,
    redirect_uri: REDIRECT_URI,
  });
  return `${BASE_URL}/oauth/authorize?${params.toString()}`;
}

/** Best-effort browser launch. The URL is always printed too, so headless/SSH still works. */
function openBrowser(url: string): void {
  const cmd =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.on("error", () => {
      /* no browser available — the printed URL is the fallback */
    });
    child.unref();
  } catch {
    /* same */
  }
}

/**
 * Runs the full authorization-code dance and returns the user-restricted tokens plus any
 * browser telemetry harvested at the redirect.
 *
 * PKCE is deliberately not implemented: HMRC lists it as optional, and this is a confidential
 * client with a secret talking over loopback. Production should add it.
 */
export async function authorizeUser(
  stepNo: number,
  testUser: { userId: string; password: string },
): Promise<{ tokens: UserTokens; browser?: BrowserTelemetry; remotePort: number }> {
  const state = randomUUID();

  // Start listening BEFORE opening the browser, or a fast redirect races the listener.
  const capturePromise = captureAuthorizationCode({
    port: REDIRECT_PORT,
    path: REDIRECT_PATH,
    expectedState: state,
    timeoutMs: 180_000,
    onCode: () => step(stepNo, "authorization code received; collecting browser telemetry…"),
  });

  const authorizeUrl = buildAuthorizeUrl(state);

  step(stepNo, "Sign in as the SANDBOX TEST USER when the browser opens.");
  step(stepNo, `  user ID:  ${testUser.userId}`);
  // The one sanctioned unscrubbed line: the password IS a registered secret (it is cached
  // on disk and must never leak through an echoed error body), but you cannot complete the
  // sign-in without reading it here. See printDeliberately() in hmrc-client.ts.
  printDeliberately(stepNo, `  password: ${testUser.password}`);
  step(stepNo, "If no browser opens, paste this URL yourself:");
  step(stepNo, `  ${authorizeUrl}`);
  openBrowser(authorizeUrl);

  const capture = await capturePromise;

  const data = await postToken(
    new URLSearchParams({
      grant_type: "authorization_code",
      code: capture.code,
      // Must be the IDENTICAL string registered in the Developer Hub and sent to /authorize.
      redirect_uri: REDIRECT_URI,
    }),
  );

  if (!data.ok || !data.access_token || !data.refresh_token) {
    step(stepNo, `POST /oauth/token (authorization_code) → status ${data.status}`);
    step(stepNo, `error: ${data.error ?? "unknown"} — ${data.error_description ?? "(no description)"}`);
    throw new Error("Failed to exchange the authorization code for a user-restricted token.");
  }

  step(stepNo, `user token received (scope="${data.scope ?? USER_SCOPES}", expires_in=${data.expires_in ?? "?"}s)`);

  return {
    tokens: {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      scope: data.scope ?? USER_SCOPES,
      expiresIn: data.expires_in ?? 14_400,
    },
    browser: capture.browser,
    remotePort: capture.remotePort,
  };
}

/** Refreshes a user token. Returns null when the refresh token itself has expired. */
export async function refreshUserToken(refreshToken: string): Promise<UserTokens | null> {
  const data = await postToken(
    new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }),
  );

  if (!data.ok || !data.access_token || !data.refresh_token) return null;

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    scope: data.scope ?? USER_SCOPES,
    expiresIn: data.expires_in ?? 14_400,
  };
}
