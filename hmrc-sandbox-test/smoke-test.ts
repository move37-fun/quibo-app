/**
 * HMRC Sandbox smoke test — de-risking script for MTD ITSA access.
 * -----------------------------------------------------------------------------
 * Answers one question: CAN WE READ A SUBCONTRACTOR'S DATA OUT OF MTD ITSA?
 *
 * The reason this needs more than a curl is that the two ways of failing look alike. A
 * missing Developer Hub subscription and a taxpayer with no CIS data both come back as a
 * 4xx with a terse body, and mistaking the first for the second wastes days. Step [11]
 * therefore reports an explicit verdict with the remediation, and sets the exit code.
 *
 * NOT production code and NOT wired into quibo-app. See README.md — in particular the
 * portal prerequisites, without which steps [7]-[9] cannot pass, and the honesty notice
 * about the fraud-prevention header values.
 *
 * Run:  npm install && npm start        (npm run fresh to discard the cached session)
 * -----------------------------------------------------------------------------
 */

import { createHash } from "node:crypto";
import {
  API_VERSIONS,
  BASE_URL,
  CIS_SOURCE,
  CLIENT_ID,
  OVERRIDE_NINO,
  SEND_FPH,
  TAX_YEAR,
  TEST_USER_SERVICE_NAMES,
  USER_SCOPES,
} from "./lib/config";
import {
  classify,
  hmrcFetch,
  isPass,
  printBody,
  Secret,
  step,
  type Classification,
} from "./lib/hmrc-client";
import { authorizeUser, getAppToken, refreshUserToken } from "./lib/oauth";
import {
  createTestUser,
  loadSession,
  newDeviceId,
  saveSession,
  serviceFingerprint,
  tokensAreStale,
  type CachedSession,
  type TestUser,
} from "./lib/session";
import {
  buildFraudPreventionHeaders,
  countSynthetic,
  fetchValidationFeedback,
  lookupPublicIp,
  printProvenanceTable,
  toHeaderRecord,
  validateFraudPreventionHeaders,
  type FphHeader,
  type FphVerdict,
} from "./lib/fraud-headers";

/** Everything step [11] needs to render the verdict. */
type Results = {
  helloWorld?: boolean;
  appToken?: boolean;
  testUser?: TestUser;
  testUserReused?: boolean;
  userScope?: string;
  businessDetails?: Classification;
  cisDefault?: Classification;
  cisNotFound?: Classification;
  /** Bogus-path call: proves the GATEWAY omits X-CorrelationId, which classify() relies on. */
  gatewayControl?: Classification;
  fph?: FphVerdict | null;
  syntheticCount?: number;
  headerCount?: number;
};

const results: Results = {};

// ── Step 1 — Hello World (no auth) ────────────────────────────────────────────

async function helloWorld(): Promise<void> {
  const res = await hmrcFetch({ path: "/hello/world", version: API_VERSIONS.helloWorld });
  step(1, `GET /hello/world → status ${res.status} ${res.statusText}`);
  step(1, `body: ${res.bodyText}`);
  if (res.status < 200 || res.status >= 300) throw new Error(`Hello World failed with status ${res.status}`);
  results.helloWorld = true;
}

// ── Steps 3/4 — test user and user-restricted token ───────────────────────────

/**
 * Returns a usable session, reusing the cached test user and tokens where possible.
 *
 * A cached test user survives an expired access token — the token refreshes in the
 * background, and only a hard refresh failure forces another browser sign-in.
 */
async function ensureSession(appToken: Secret | undefined): Promise<CachedSession> {
  const cached = await loadSession(3);

  let session: CachedSession;
  if (cached) {
    step(3, `reusing cached test user (nino=${cached.testUser.nino}); no create-test-user call.`);
    results.testUserReused = true;
    session = cached;
  } else {
    if (!appToken) throw new Error("Cannot create a test user without an application token.");
    const testUser = await createTestUser(3, appToken);
    session = {
      version: 2,
      baseUrl: BASE_URL,
      clientIdFingerprint: createHash("sha256").update(CLIENT_ID).digest("hex").slice(0, 12),
      serviceFingerprint: serviceFingerprint(),
      createdAt: new Date().toISOString(),
      deviceId: newDeviceId(),
      testUser,
    };
    await saveSession(session);
  }
  results.testUser = session.testUser;

  // Step [4] — user-restricted token.
  if (session.tokens && !tokensAreStale(session.tokens)) {
    step(4, `reusing cached user token (scope="${session.tokens.scope}"); no browser needed.`);
  } else if (session.tokens) {
    step(4, "cached user token expired — refreshing…");
    // A network blip must degrade to the browser sign-in, not abort the whole run.
    const refreshed = await refreshUserToken(session.tokens.refreshToken).catch(() => null);
    if (refreshed) {
      session.tokens = { ...refreshed, obtainedAt: new Date().toISOString() };
      await saveSession(session);
      step(4, `refreshed (scope="${refreshed.scope}").`);
    } else {
      step(4, "refresh rejected — falling back to a fresh browser authorisation.");
      session.tokens = undefined;
    }
  }

  if (!session.tokens) {
    const { tokens, browser, remotePort } = await authorizeUser(4, session.testUser);
    session.tokens = { ...tokens, obtainedAt: new Date().toISOString() };
    session.browser = browser ?? session.browser;
    session.remotePort = remotePort;
    await saveSession(session);
    if (!browser) step(4, "browser JS was blocked — four fraud-prevention headers fall back to synthetic.");
  }

  results.userScope = session.tokens.scope;
  return session;
}

// ── Step 5 — fraud-prevention headers ─────────────────────────────────────────

async function buildHeaders(session: CachedSession): Promise<FphHeader[]> {
  const { ip, real } = await lookupPublicIp();
  const headers = buildFraudPreventionHeaders({
    deviceId: session.deviceId,
    browser: session.browser,
    publicIp: ip,
    publicIpIsReal: real,
    clientPublicPort: session.remotePort ?? 0,
    userId: session.testUser.userId,
  });
  printProvenanceTable(5, headers);
  results.syntheticCount = countSynthetic(headers);
  results.headerCount = headers.length;
  return headers;
}

// ── Steps 7-9 — the MTD ITSA calls ────────────────────────────────────────────

/** Runs one MTD call, prints the classified outcome, and returns it for the verdict. */
async function mtdCall(
  stepNo: number,
  label: string,
  opts: {
    path: string;
    version: string;
    token: Secret;
    scenario?: string;
    fph: Record<string, string>;
    /** Body print cap. Raised for the CIS call, whose payload IS the evidence. */
    maxBody?: number;
  },
): Promise<Classification> {
  const res = await hmrcFetch({
    path: opts.path,
    version: opts.version,
    token: opts.token,
    govTestScenario: opts.scenario,
    extraHeaders: opts.fph,
  });

  const verdict = classify(res);
  step(
    stepNo,
    `${label} → ${res.status} ${res.statusText}${opts.scenario ? ` [Gov-Test-Scenario: ${opts.scenario}]` : ""}`,
  );
  // Printed on every response: it is the discriminator between a service 404 and a gateway 404.
  step(stepNo, `X-CorrelationId: ${res.correlationId ? "present" : "absent"}`);
  step(stepNo, `${verdict.outcome}${verdict.code ? ` (${verdict.code})` : ""} — ${verdict.explain}`);
  if (res.bodyText.trim()) printBody(stepNo, res.bodyText, opts.maxBody ?? 800);
  return verdict;
}

// ── Step 11 — verdict ─────────────────────────────────────────────────────────

function line(label: string, value: string): void {
  console.log(`[11] ${label.padEnd(26)} ${value}`);
}

function printVerdict(): void {
  console.log("[11] ══ VERDICT ═══════════════════════════════════════════════════════");
  line("Connectivity  [1]", results.helloWorld ? "PASS" : "FAIL");
  line("App token     [2]", results.appToken ? "PASS" : "FAIL");
  line(
    "Test user     [3]",
    results.testUser
      ? `${results.testUserReused ? "reused" : "created"} (nino=${results.testUser.nino})  PASS`
      : "FAIL",
  );
  line("User token    [4]", results.userScope ? `scope="${results.userScope}"  PASS` : "FAIL");
  for (const [label, c] of [
    ["Business Details [7]", results.businessDetails],
    ["CIS default      [8]", results.cisDefault],
  ] as const) {
    line(label, c ? `${c.outcome}  ${isPass(c.outcome) ? "PASS" : "FAIL"}` : "not run  FAIL");
  }

  // The two [9] controls are diagnostics ABOUT the discriminator, not access tests.
  // A sandbox that doesn't support the NOT_FOUND scenario must not invalidate a real 200.
  const noDataControl = results.cisNotFound;
  line(
    "CIS no-data ctrl [9]",
    noDataControl
      ? `${noDataControl.outcome}  ${
          noDataControl.outcome === "PASS_NO_DATA"
            ? "confirms service 404s carry X-CorrelationId"
            : "INCONCLUSIVE (scenario unsupported?)"
        }`
      : "not run  INCONCLUSIVE",
  );
  const discriminatorConfirmed = results.gatewayControl?.outcome === "FAIL_ROUTE";
  line(
    "Gateway ctrl     [9]",
    results.gatewayControl
      ? `${results.gatewayControl.outcome}  ${discriminatorConfirmed ? "confirms gateway 404s omit it" : "INCONCLUSIVE"}`
      : "not run  INCONCLUSIVE",
  );

  const scopeOk = (results.userScope ?? "").includes("read:self-assessment");
  const accessCalls = [results.businessDetails, results.cisDefault];
  const allAccessPass = accessCalls.every((c) => !!c && isPass(c.outcome));
  // If any pass rests on PASS_NO_DATA, it rests on the X-CorrelationId inference — so the
  // gateway control must have confirmed that inference before we call anything "proven".
  const reliesOnDiscriminator = accessCalls.some((c) => c?.outcome === "PASS_NO_DATA");
  const proven = scopeOk && allAccessPass && (!reliesOnDiscriminator || discriminatorConfirmed);

  console.log("[11]");
  if (OVERRIDE_NINO) {
    console.log(`[11] ► NEGATIVE CONTROL RUN (HMRC_OVERRIDE_NINO=${OVERRIDE_NINO}).`);
    console.log("[11]   FAIL_NOT_AUTHORISED_FOR_NINO is the EXPECTED result here, and it still");
    console.log("[11]   proves subscription + token are good. 'NOT PROVEN' below is correct.");
  }
  if (proven) {
    console.log("[11] ► MTD ITSA SANDBOX ACCESS: PROVEN");
  } else {
    console.log("[11] ► MTD ITSA SANDBOX ACCESS: NOT PROVEN");
    // Name the FIRST thing that broke; the rest is usually downstream noise.
    const scopeFailure: Classification | undefined = scopeOk
      ? undefined
      : {
          outcome: "FAIL_SCOPE",
          explain: `Token scope was "${results.userScope ?? "none"}" — expected "${USER_SCOPES}".`,
        };
    const firstFailure =
      scopeFailure ?? accessCalls.find((c): c is Classification => !!c && !isPass(c.outcome));
    if (firstFailure) {
      console.log(`[11] ► CAUSE: ${firstFailure.outcome}${firstFailure.code ? ` (${firstFailure.code})` : ""}`);
      console.log(`[11]   ${firstFailure.explain}`);
      // Both of these can mean "not subscribed" — the gateway may 403, or it may 404 because
      // it has no route for an API this application never subscribed to.
      if (firstFailure.outcome === "FAIL_NOT_SUBSCRIBED" || firstFailure.outcome === "FAIL_ROUTE") {
        console.log("[11]   Fix: Developer Hub → your application → API subscriptions →");
        console.log("[11]        tick CIS Deductions (MTD) 3.0 and Business Details (MTD) 2.0.");
      }
    } else if (reliesOnDiscriminator && !discriminatorConfirmed) {
      console.log("[11] ► CAUSE: every call 404'd and the gateway control did not confirm the");
      console.log("[11]   X-CorrelationId discriminator, so those 404s cannot be read as 'no data'.");
    }
  }

  if (results.fph) {
    console.log(
      `[11] ► FRAUD-PREVENTION HEADER FORMAT: ${results.fph.code}  (${results.syntheticCount}/${results.headerCount} synthetic — NOT production-grade)`,
    );
  }
  console.log("[11] ══════════════════════════════════════════════════════════════════");

  process.exitCode = proven ? 0 : 1;
}

// ── Orchestration ─────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log(`HMRC sandbox smoke test — base=${BASE_URL}, taxYear=${TAX_YEAR}`);
  // The enrolment set decides how every MTD result must be read (a non-MTD user is EXPECTED
  // to be refused), so it belongs at the top of the transcript, not buried in step [3].
  console.log(`  test-user services: ${TEST_USER_SERVICE_NAMES.join(", ")}`);
  console.log(`  CIS source:         ${CIS_SOURCE}\n`);

  try {
    await helloWorld();
  } catch (err) {
    console.error("[1] Hello World ERROR:", err instanceof Error ? err.message : err);
  }

  let appToken: Secret | undefined;
  try {
    appToken = await getAppToken(2);
    results.appToken = true;
  } catch (err) {
    console.error("[2] App token ERROR:", err instanceof Error ? err.message : err);
  }

  let session: CachedSession | undefined;
  try {
    session = await ensureSession(appToken);
  } catch (err) {
    console.error("[3/4] Session ERROR:", err instanceof Error ? err.message : err);
  }

  // Everything below needs a user-restricted token.
  if (session?.tokens) {
    const userToken = new Secret(session.tokens.accessToken, "user_token");

    let fphHeaders: FphHeader[] = [];
    try {
      if (SEND_FPH) {
        fphHeaders = await buildHeaders(session);
      } else {
        step(5, "--no-fph: sending NO fraud-prevention headers (comparison run).");
      }
    } catch (err) {
      console.error("[5] Fraud-prevention header ERROR:", err instanceof Error ? err.message : err);
    }

    if (appToken && fphHeaders.length > 0) {
      try {
        results.fph = await validateFraudPreventionHeaders(6, appToken, fphHeaders);
      } catch (err) {
        console.error("[6] Validator ERROR:", err instanceof Error ? err.message : err);
      }
    }

    const fph = toHeaderRecord(fphHeaders);
    const nino = OVERRIDE_NINO ?? session.testUser.nino;
    if (OVERRIDE_NINO) step(7, `HMRC_OVERRIDE_NINO set — using ${OVERRIDE_NINO} instead of the test user's.`);

    try {
      results.businessDetails = await mtdCall(7, `GET /individuals/business/details/${nino}/list`, {
        path: `/individuals/business/details/${nino}/list`,
        version: API_VERSIONS.businessDetails,
        token: userToken,
        fph,
      });
    } catch (err) {
      console.error("[7] Business Details ERROR:", err instanceof Error ? err.message : err);
    }

    // `source` is the last PATH segment, not a query param. HMRC_CIS_SOURCE selects it:
    // `contractor` isolates what contractors reported via CIS300 — the authoritative
    // substitute for the CIS statements Quibo collects by manual upload today.
    const cisPath = `/individuals/deductions/cis/${nino}/current-position/${TAX_YEAR}/${CIS_SOURCE}`;
    step(8, `CIS source = ${CIS_SOURCE} (set HMRC_CIS_SOURCE to all|contractor|customer)`);
    try {
      results.cisDefault = await mtdCall(8, `GET ${cisPath}`, {
        path: cisPath,
        version: API_VERSIONS.cisDeductions,
        token: userToken,
        fph,
        // Print the payload in full: this response is the spike's primary evidence, and a
        // truncated one cannot be mapped onto the SA103S boxes.
        maxBody: 20_000,
      });
    } catch (err) {
      console.error("[8] CIS Deductions ERROR:", err instanceof Error ? err.message : err);
    }

    // Control: forces a KNOWN service-generated 404, so its headers can be compared with a
    // gateway 404. This is what validates the X-CorrelationId discriminator in classify().
    try {
      results.cisNotFound = await mtdCall(9, `GET ${cisPath}`, {
        path: cisPath,
        version: API_VERSIONS.cisDeductions,
        token: userToken,
        scenario: "NOT_FOUND",
        fph,
      });
    } catch (err) {
      console.error("[9] CIS no-data control ERROR:", err instanceof Error ? err.message : err);
    }

    // Control for the OTHER half of the 404 discriminator. Step [9] shows a service 404
    // DOES carry X-CorrelationId; this shows a gateway 404 does NOT. Without both halves,
    // treating "404 + correlation id" as PASS_NO_DATA is an assumption, not a measurement.
    try {
      results.gatewayControl = await mtdCall(9, `GET (deliberately bogus path) — gateway control`, {
        path: `/individuals/deductions/cis/${nino}/no-such-endpoint/${TAX_YEAR}/all`,
        version: API_VERSIONS.cisDeductions,
        token: userToken,
        fph,
      });
      step(
        9,
        results.gatewayControl.outcome === "FAIL_ROUTE"
          ? "discriminator CONFIRMED: gateway 404s omit X-CorrelationId, service 404s carry it."
          : "discriminator NOT confirmed — a 404 alone cannot be read as 'no data'. Treat PASS_NO_DATA with suspicion.",
      );
    } catch (err) {
      console.error("[9] Gateway control ERROR:", err instanceof Error ? err.message : err);
    }

    if (appToken && fphHeaders.length > 0) {
      try {
        await fetchValidationFeedback(10, appToken, "cis-deductions-mtd");
      } catch (err) {
        console.error("[10] Validation feedback ERROR:", err instanceof Error ? err.message : err);
      }
    }
  } else {
    console.error("[7-10] Skipped — no user-restricted token.");
  }

  console.log();
  printVerdict();
}

void main();
