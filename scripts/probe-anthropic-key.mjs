/**
 * Prove the deployed ANTHROPIC_API_KEY is NON-EMPTY, without transmitting anything.
 *
 * The go/no-go this settles: quibo-live has never run a parse, so the first real
 * customer's upload is also the first exercise of that secret. If the value is empty,
 * every parse click answers 503 not_configured and the operator is debugging a secret
 * with real signups queued behind them.
 *
 * ── WHY `wrangler secret list` IS NOT THE ANSWER ──────────────────────────────
 * `wrangler secret put` with no TTY reads stdin, so through a non-interactive shell it
 * uploads an EMPTY STRING and still prints "✨ Success! Uploaded secret". Everything
 * downstream then looks configured: the name lists, `wrangler versions view` shows the
 * binding, and only readEnv() — which requires length > 0 — takes its unconfigured
 * branch. A listed NAME is evidence that somebody ran the command, not that the value
 * has any length. See CLAUDE.md's corrections list.
 *
 * Because a secret is write-only once uploaded, no API can read the value back. The
 * ONLY proof is behavioural: ask the deployed Worker.
 *
 * ── WHY THIS IS SAFE TO POINT AT PRODUCTION ───────────────────────────────────
 * Both admin routes check the credential BEFORE they look the batch up (parse route
 * step order: admin gate → AI_PARSE_ENABLED → body → credential → batch). So a batchId
 * that does not exist reaches the credential check and stops one step later, at the
 * batch lookup. Nothing downstream of that runs: no signed URL is minted, no file is
 * fetched, no audit row is written, no bytes reach Anthropic, and no model call is
 * billed. The probe sends a fresh random UUID, so it cannot collide with a real batch.
 *
 * That ordering is pinned by tests in the two routes' own test files ("503
 * not_configured … without reading the batch"). If someone reorders those checks, those
 * tests fail — which is what keeps this probe zero-impact rather than merely
 * zero-impact today.
 *
 * ── WHAT IT CANNOT SETTLE ─────────────────────────────────────────────────────
 * WHETHER THE KEY IS VALID. Non-empty is all the route can see: it checks length, then
 * hands the key to Anthropic. A wrong-but-non-empty key passes this probe and fails
 * later, at the model call, as an auth failure recorded against that file. Proving
 * validity needs a real transmission — a throwaway batch with a synthetic statement,
 * which costs a model call and writes rows to production. This probe deliberately
 * stops short of that; it answers the cheap question that blocks the launch.
 *
 * It also says nothing about the OTHER environment. The secret is per-environment, so a
 * pass against production says nothing about staging, or the reverse. THIS SCRIPT is
 * safe on that count — it builds an absolute URL from --base-url and prints the host it
 * probed. The browser-console alternative is NOT: its path is relative, so it answers
 * about whichever origin the tab is on. That has already produced a false all-clear
 * (18 Aug 2026: a healthy 404 from a staging.quibo.co.uk tab read as production being
 * proven), which is why the snippet now returns `host` alongside the status.
 *
 * KNOWN RESULTS: staging and production both proven non-empty 18 Aug 2026 (404
 * not_found each), production confirmed with host: 'quibo.co.uk' in the result. Re-run
 * after any secret put — that is the only event that can change the answer.
 *
 * ── OUTCOMES ─────────────────────────────────────────────────────────────────
 *   404 {"error":"not_found"}        → PROVEN NON-EMPTY. Past the credential check.
 *   503 {"error":"not_configured"}   → EMPTY or unset. This is the failure being hunted.
 *   403 {"error":"forbidden"}        → not signed in as an admin; the cookie is stale.
 *   404 Not found (plain text)       → a gate is off (ADMIN_DASHBOARD_ENABLED or
 *                                      AI_PARSE_ENABLED); the probe cannot see the key.
 *
 * Anything other than 503 not_configured proves the key has length — reaching the batch
 * lookup at all means readEnv returned a string. 404 not_found is simply the cleanest
 * such response, and is what a healthy environment returns.
 *
 * Prerequisites:
 *   QUIBO_ADMIN_COOKIE — the Cookie header from a browser signed in as an admin on the
 *   target host (devtools → Network → any /admin request → Request Headers → Cookie).
 *   Run with no cookie to get a browser-console snippet that needs no copying at all.
 *
 * Usage:
 *   npm run probe:anthropic-key                          # production
 *   npm run probe:anthropic-key -- --base-url https://…  # another environment
 *   npm run probe:anthropic-key -- --attempts 5 --interval 20
 *
 * Exit 0 prints "ANTHROPIC KEY: NON-EMPTY"; empty, inconclusive, or inconsistent
 * results exit non-zero.
 */

/** Default target: the live site. Overridden with --base-url for staging. */
const DEFAULT_BASE_URL = "https://quibo.co.uk";

/**
 * Each `wrangler secret put` publishes a new Worker version and takes roughly 60–90s
 * to propagate across colos, so probes can flap between the old and new version — an
 * alternating 403/503 has already been misread as a code bug once (CLAUDE.md). Several
 * agreeing attempts are what make a result trustworthy; one is not.
 */
const DEFAULT_ATTEMPTS = 3;
const DEFAULT_INTERVAL_SECONDS = 10;

/** Parse `--flag value` pairs. Unknown flags are an error, not a silent default. */
function parseArgs(argv) {
  const known = new Set(["--base-url", "--attempts", "--interval"]);
  const out = {
    baseUrl: DEFAULT_BASE_URL,
    attempts: DEFAULT_ATTEMPTS,
    interval: DEFAULT_INTERVAL_SECONDS,
  };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (!known.has(flag) || value === undefined) {
      throw new Error(
        `Unrecognised argument "${flag}". Known: ${[...known].join(", ")}`,
      );
    }
    if (flag === "--base-url") out.baseUrl = value.replace(/\/+$/, "");
    if (flag === "--attempts") out.attempts = Number.parseInt(value, 10);
    if (flag === "--interval") out.interval = Number.parseInt(value, 10);
  }
  if (!Number.isInteger(out.attempts) || out.attempts < 1) {
    throw new Error("--attempts must be a positive integer");
  }
  if (!Number.isInteger(out.interval) || out.interval < 0) {
    throw new Error("--interval must be a non-negative integer");
  }
  return out;
}

/**
 * Classify one response into the verdict it proves. Keyed on the BODY as well as the
 * status because the two 404s mean opposite things: the JSON one is the healthy
 * "past the credential check", the plain-text one is "a gate is off, I saw nothing".
 */
function classify(status, body) {
  const trimmed = body.trim();
  if (status === 503 && trimmed.includes("not_configured")) {
    return { verdict: "empty", detail: "503 not_configured" };
  }
  if (status === 404 && trimmed.includes("not_found")) {
    return { verdict: "non-empty", detail: "404 not_found" };
  }
  if (status === 403) {
    return {
      verdict: "unauthenticated",
      detail: `${status} ${trimmed.slice(0, 80)}`,
    };
  }
  if (status === 404) {
    return {
      verdict: "gated",
      detail: `404 ${trimmed.slice(0, 80) || "(empty body)"}`,
    };
  }
  // Any other status still proves length — the route only reaches its later steps
  // once readEnv returned a string — but report it as its own verdict rather than
  // quietly calling it a pass.
  return {
    verdict: "past-credential-check",
    detail: `${status} ${trimmed.slice(0, 120)}`,
  };
}

/** POST the parse route for a batch that does not exist. */
async function probeOnce(baseUrl, cookie) {
  // A fresh UUID per attempt: well-formed (the column is `uuid`, so a malformed id
  // would be a different error path) and vanishingly unlikely to name a real batch.
  const batchId = crypto.randomUUID();
  const res = await fetch(
    `${baseUrl}/api/admin/bank-statements/${batchId}/parse`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie,
      },
      body: JSON.stringify({ index: 0 }),
      redirect: "manual",
    },
  );
  const body = await res.text();
  return classify(res.status, body);
}

/** The zero-setup alternative: one paste into the console of a signed-in admin tab. */
function printConsoleSnippet(baseUrl) {
  console.error(
    [
      "QUIBO_ADMIN_COOKIE is not set, so this script cannot authenticate.",
      "",
      "EASIEST PATH — no cookie copying. Sign in as an admin, open the console on",
      `${baseUrl}/admin, and paste:`,
      "",
      // The ${…} below must survive as LITERAL text: this is a snippet the reader pastes
      // into their own console, where it mints the id. Interpolating it here would bake
      // in a batch id this process invented.
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal snippet to paste
      "  await fetch(`/api/admin/bank-statements/${crypto.randomUUID()}/parse`, {",
      "    method: 'POST',",
      "    headers: { 'content-type': 'application/json' },",
      "    body: JSON.stringify({ index: 0 }),",
      "  }).then(async r => ({ host: location.host, status: r.status, body: await r.text() }))",
      "",
      `  → { host: '${new URL(baseUrl).host}', status: 404, … not_found }      KEY IS NON-EMPTY`,
      `  → { host: '${new URL(baseUrl).host}', status: 503, … not_configured }  KEY IS EMPTY`,
      "",
      // Both sides of this warning must derive from the target. It used to name
      // "a staging tab" literally while interpolating the target host, so probing
      // staging printed "the STAGING secret, which says nothing about
      // staging.quibo.co.uk" — a self-contradiction in the one message whose job is
      // to stop an environment mix-up.
      "⚠️ CHECK THE `host` IN THE RESULT. The fetch path is RELATIVE, so it probes",
      `whichever origin the tab is on. It must read '${new URL(baseUrl).host}': a tab on`,
      "any other host answers about a DIFFERENT environment's secret, and the two are",
      "separate secrets. This has already been misread once: a healthy 404 from a",
      "staging.quibo.co.uk tab was reported as production being proven.",
      "",
      "This writes nothing and transmits nothing — see the header of this script.",
      "",
      "To run the script instead, copy the Cookie header from any /admin request",
      "(devtools → Network → Request Headers) and export it as QUIBO_ADMIN_COOKIE.",
    ].join("\n"),
  );
}

async function main() {
  const { baseUrl, attempts, interval } = parseArgs(process.argv.slice(2));
  const cookie = process.env.QUIBO_ADMIN_COOKIE;

  if (!cookie) {
    printConsoleSnippet(baseUrl);
    process.exitCode = 2;
    return;
  }

  console.log(
    `Probing ${baseUrl} — ${attempts} attempt(s), ${interval}s apart.`,
  );
  console.log(
    "Sending a nonexistent batch id: no signed URL, no transmission, no model call.\n",
  );

  const results = [];
  for (let i = 1; i <= attempts; i += 1) {
    const result = await probeOnce(baseUrl, cookie);
    results.push(result);
    console.log(
      `  attempt ${i}/${attempts}: ${result.verdict} (${result.detail})`,
    );
    if (i < attempts && interval > 0) {
      await new Promise((resolve) => setTimeout(resolve, interval * 1000));
    }
  }

  const verdicts = new Set(results.map((r) => r.verdict));

  // Disagreement is the propagation signature, not a result. Reporting a majority here
  // would be the exact mistake the 60–90s caveat exists to prevent.
  if (verdicts.size > 1) {
    console.error(
      `\nINCONCLUSIVE — attempts disagreed (${[...verdicts].join(", ")}).\n` +
        "A secret put publishes a new version and takes ~60–90s to reach every colo,\n" +
        "so probes flap between versions meanwhile. Wait and re-run; require agreement.",
    );
    process.exitCode = 1;
    return;
  }

  const [verdict] = [...verdicts];

  if (verdict === "empty") {
    console.error(
      "\nANTHROPIC KEY: EMPTY (or unset) — every parse will answer 503 not_configured.\n" +
        "Re-put it from a REAL TERMINAL (a non-interactive shell uploads an empty string\n" +
        "and still reports success):\n\n" +
        "  npx wrangler secret put ANTHROPIC_API_KEY --env production\n\n" +
        "or pipe the value: npx wrangler secret put ANTHROPIC_API_KEY --env production < value.txt\n" +
        "Then wait ~90s and re-run this probe until it agrees.",
    );
    process.exitCode = 1;
    return;
  }

  if (verdict === "unauthenticated") {
    console.error(
      "\nINCONCLUSIVE — 403 forbidden. The cookie is not an admin session on this host\n" +
        "(expired, or from a different environment). Refresh it and re-run.",
    );
    process.exitCode = 1;
    return;
  }

  if (verdict === "gated") {
    console.error(
      "\nINCONCLUSIVE — plain 404. A gate ahead of the credential check is off:\n" +
        "ADMIN_DASHBOARD_ENABLED (admin surface) or AI_PARSE_ENABLED (this route).\n" +
        "The probe never reached the key, so this is not evidence either way.",
    );
    process.exitCode = 1;
    return;
  }

  console.log(
    `\nANTHROPIC KEY: NON-EMPTY — ${attempts}/${attempts} attempts agreed.\n` +
      "readEnv returned a string, so the route got past its credential check.\n" +
      "NOT proof the key is VALID: a wrong-but-non-empty key fails later, at the\n" +
      "model call. See this script's header.",
  );
}

main().catch((err) => {
  console.error(`\nPROBE FAILED: ${err instanceof Error ? err.message : err}`);
  process.exitCode = 1;
});
