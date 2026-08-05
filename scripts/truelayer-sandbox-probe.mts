/**
 * Prove the TrueLayer bank-feed connect flow end-to-end against the SANDBOX.
 *
 * Runs the whole attended pull the way the app will: build the consent link →
 * customer signs in at the mock bank → callback with a code → token exchange →
 * list accounts → read TRANSACTION_LOOKBACK_MONTHS of transactions. It imports
 * the shipping modules (lib/bank-feed/truelayer-protocol + -transport), so a
 * pass proves the real request construction and mapping, not a copy of it.
 *
 * It deliberately does NOT go through lib/bank-feed/provider.ts, because that
 * is gated by BANK_FEED_ENABLED, which must stay false until TrueLayer confirms
 * the data-recipient model in writing (docs/bank-feed-application-pack.md,
 * Step 3). Proving the plumbing is not the same as switching the feature on,
 * and this script must not be able to do the latter.
 *
 * Prerequisites (see docs/bank-feed-sandbox-proof.md):
 *   1. TRUELAYER_CLIENT_ID / TRUELAYER_CLIENT_SECRET in .dev.vars (sandbox app).
 *   2. http://localhost:3000/api/bank-feed/callback registered as a redirect
 *      URI in console.truelayer.com.
 *   3. `npm run dev` NOT running — this script needs the port itself.
 *
 * Usage: npm run probe:truelayer
 * Exit 0 prints "BANK FEED SANDBOX: PROVEN"; any failure exits non-zero.
 */

import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { TRANSACTION_LOOKBACK_MONTHS } from "@/config/bank-feed";
import {
  BANK_FEED_CALLBACK_PATH,
  bankFeedRedirectUri,
  lookbackWindow,
} from "@/lib/bank-feed/protocol";
import { buildAuthUrl } from "@/lib/bank-feed/truelayer-protocol";
import {
  exchangeAuthorizationCode,
  fetchAccounts,
  fetchTransactions,
} from "@/lib/bank-feed/truelayer-transport";

/** Minutes to wait for the human to finish consenting before giving up. */
const CONSENT_TIMEOUT_MINUTES = 5;

/**
 * Load .dev.vars into process.env without overriding anything already set.
 * Same parser as scripts/backfill-whatsapp.mjs (kept in sync by hand; it is
 * eight lines and importing across the .mjs/.mts boundary would cost more).
 */
function loadDevVars(): void {
  const path = ".dev.vars";
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let val = m[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(m[1] in process.env)) process.env[m[1]] = val;
  }
}

/** Fail with a message aimed at whoever has to fix it, not a stack trace. */
function die(message: string): never {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

/**
 * Serve the callback path once and resolve with its query parameters.
 *
 * Resolves rather than throws on an error callback (TrueLayer redirects back
 * with `?error=` when the customer cancels) so the caller can report which of
 * the two happened.
 */
function awaitCallback(
  port: number,
  expectedState: string,
): Promise<{ code?: string; error?: string }> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", `http://localhost:${port}`);
      if (url.pathname !== BANK_FEED_CALLBACK_PATH) {
        res.writeHead(404).end("Not found");
        return;
      }

      const state = url.searchParams.get("state");
      const code = url.searchParams.get("code") ?? undefined;
      const error = url.searchParams.get("error") ?? undefined;

      // The CSRF check the real callback route must also perform. Verified here
      // so the probe exercises it rather than documenting it.
      if (state !== expectedState) {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end("State mismatch — rejected.");
        server.close();
        reject(new Error("state mismatch on callback (possible CSRF)"));
        return;
      }

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html><meta charset="utf-8"><title>Quibo bank-feed probe</title>` +
          `<body style="font:16px system-ui;padding:3rem">` +
          `<p>${code ? "Consent received — back to the terminal." : `Consent failed: ${error ?? "unknown"}`}</p>`,
      );

      server.close();
      resolve({ code, error });
    });

    server.on("error", (err: NodeJS.ErrnoException) => {
      reject(
        err.code === "EADDRINUSE"
          ? new Error(
              `port ${port} is already in use — stop \`npm run dev\` (or set PORT) and retry`,
            )
          : err,
      );
    });

    server.listen(port);

    setTimeout(() => {
      server.close();
      reject(
        new Error(`no callback within ${CONSENT_TIMEOUT_MINUTES} minutes`),
      );
    }, CONSENT_TIMEOUT_MINUTES * 60_000).unref();
  });
}

async function main(): Promise<void> {
  loadDevVars();

  const clientId = process.env.TRUELAYER_CLIENT_ID;
  const clientSecret = process.env.TRUELAYER_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    die(
      "TRUELAYER_CLIENT_ID / TRUELAYER_CLIENT_SECRET are not set.\n" +
        "  Create a sandbox app at https://console.truelayer.com and put both in .dev.vars\n" +
        "  (see .dev.vars.example and docs/bank-feed-sandbox-proof.md).",
    );
  }

  // Hard sandbox-only guard. This script prints account and transaction detail,
  // which is fine for the mock bank and never acceptable for a real customer's
  // account — so refuse outright rather than trusting the isSandbox() default.
  if (process.env.TRUELAYER_ENVIRONMENT === "live") {
    die(
      "TRUELAYER_ENVIRONMENT=live — this probe is sandbox-only and prints account detail. Refusing.",
    );
  }

  const port = Number(process.env.PORT ?? 3000);
  const redirectUri = bankFeedRedirectUri(`http://localhost:${port}`);
  const state = crypto.randomUUID();
  const authUrl = buildAuthUrl({ clientId, redirectUri, state, sandbox: true });

  console.log("\nTrueLayer SANDBOX connect probe");
  console.log(`  client_id    ${clientId}`);
  console.log(`  redirect_uri ${redirectUri}`);
  console.log(
    "\n[1/4] Open this link and sign in to the Mock Bank " +
      "(username `john`, password `doe` — full list at docs.truelayer.com/docs/mock-users):\n",
  );
  console.log(`  ${authUrl}\n`);

  const { code, error } = await awaitCallback(port, state);
  if (!code) die(`consent did not complete (${error ?? "no code returned"})`);
  console.log("[2/4] Callback received, state verified. Exchanging code…");

  const tokens = await exchangeAuthorizationCode({
    sandbox: true,
    clientId,
    clientSecret,
    code,
    redirectUri,
  });
  // Never print the token itself — only that one arrived and how long it lasts.
  console.log(
    `[3/4] Access token received (expires in ${tokens.expiresInSeconds}s; ` +
      `refresh token ${tokens.refreshToken ? "PRESENT — offline_access was granted unexpectedly" : "absent, as intended"}).`,
  );

  const accounts = await fetchAccounts(true, tokens.accessToken);
  if (accounts.length === 0) die("token worked but no accounts were returned");

  const window = lookbackWindow(new Date());
  console.log(
    `[4/4] ${accounts.length} account(s). Reading ${TRANSACTION_LOOKBACK_MONTHS} months ` +
      `(${window.from.toISOString().slice(0, 10)} → ${window.to.toISOString().slice(0, 10)})…\n`,
  );

  let total = 0;
  for (const account of accounts) {
    const txs = await fetchTransactions(
      true,
      tokens.accessToken,
      account.id,
      window,
    );
    total += txs.length;

    // The earliest timestamp actually returned is the answer to "how much
    // history does this bank really give us" — the open question in
    // docs/bank-feed-application-pack.md, Step 6. Record it per account.
    const timestamps = txs
      .map((t) => t.timestamp)
      .filter(Boolean)
      .sort();
    const depth = timestamps.length
      ? `${timestamps[0].slice(0, 10)} → ${timestamps[timestamps.length - 1].slice(0, 10)}`
      : "no transactions in window";

    console.log(
      `  ${account.displayName} (${account.currency}${account.providerName ? `, ${account.providerName}` : ""})`,
    );
    console.log(`    ${txs.length} transactions · ${depth}`);
  }

  if (total === 0) {
    die(
      "accounts listed but zero transactions across all of them — " +
        "check the `transactions` scope is enabled on the client_id in Console",
    );
  }

  console.log(`\n✓ BANK FEED SANDBOX: PROVEN (${total} transactions)\n`);
}

main().catch((err: unknown) => {
  die(err instanceof Error ? err.message : String(err));
});
