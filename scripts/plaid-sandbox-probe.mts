/**
 * Prove the Plaid bank-feed connect flow end-to-end against the SANDBOX.
 *
 * Runs the whole attended pull the way the app will: create a Hosted Link →
 * customer connects at Plaid's mock bank → completion redirect carrying our
 * state → read the public token → exchange it → list accounts → read
 * TRANSACTION_LOOKBACK_MONTHS of transactions → remove the Item. It imports the
 * shipping modules (lib/bank-feed/plaid-protocol + -transport), so a pass proves
 * the real request construction and mapping, not a copy of it.
 *
 * It deliberately does NOT go through lib/bank-feed/provider.ts, because that is
 * gated by BANK_FEED_ENABLED, which must stay false until Plaid confirms the
 * data-recipient model in writing (docs/bank-feed-application-pack.md, Step 3).
 * Proving the plumbing is not the same as switching the feature on, and this
 * script must not be able to do the latter.
 *
 * ── THE TWO THINGS THIS PROBE EXISTS TO SETTLE ────────────────────────────────
 * Both are assumptions the Plaid design rests on that only a real run can
 * confirm (see docs/bank-feed-plaid-sandbox-proof.md):
 *
 *   1. Does our `?state=` survive Plaid's completion redirect? The whole CSRF
 *      defence rides on it. If it is stripped, the fallback is a state-in-path
 *      callback route — the probe will say so explicitly rather than hanging.
 *   2. How long does PRODUCT_NOT_READY last? That sets the retry budget in
 *      plaid-transport.ts. The probe times and reports it.
 *
 * Prerequisites:
 *   1. PLAID_CLIENT_ID / PLAID_SECRET in .dev.vars (sandbox keys).
 *   2. http://localhost:3000/api/bank-feed/callback allowed in the Plaid
 *      dashboard (Developers → API → Allowed redirect URIs).
 *   3. `npm run dev` NOT running — this script needs the port itself.
 *
 * Usage: npm run probe:plaid
 * Exit 0 prints "BANK FEED SANDBOX: PROVEN"; any failure exits non-zero.
 */

import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { TRANSACTION_LOOKBACK_MONTHS } from "@/config/bank-feed";
import { isTransactionsNotReady } from "@/lib/bank-feed/errors";
import {
  completionRedirectUri,
  daysRequested,
} from "@/lib/bank-feed/plaid-protocol";
import {
  createHostedLink,
  exchangePublicToken,
  fetchAccounts,
  fetchPublicToken,
  fetchTransactions,
  removeItem,
} from "@/lib/bank-feed/plaid-transport";
import {
  BANK_FEED_CALLBACK_PATH,
  bankFeedRedirectUri,
  lookbackWindow,
} from "@/lib/bank-feed/protocol";

/** Minutes to wait for the human to finish consenting before giving up. */
const CONSENT_TIMEOUT_MINUTES = 5;

/**
 * Load .dev.vars into process.env without overriding anything already set.
 * Same parser as scripts/truelayer-sandbox-probe.mts (kept in sync by hand; it
 * is eight lines and sharing it would cost more than it saves).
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
 * Serve the callback path once and resolve with what actually arrived.
 *
 * Unlike the TrueLayer probe this does NOT reject on a state mismatch: whether
 * Plaid preserves our query param IS the question being answered, so the raw
 * outcome is handed back for the caller to report.
 */
function awaitCallback(
  port: number,
  expectedState: string,
): Promise<{ stateMatched: boolean; received: string | null; query: string }> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", `http://localhost:${port}`);
      if (url.pathname !== BANK_FEED_CALLBACK_PATH) {
        res.writeHead(404).end("Not found");
        return;
      }

      const received = url.searchParams.get("state");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html><meta charset="utf-8"><title>Quibo bank-feed probe</title>` +
          `<body style="font:16px system-ui;padding:3rem">` +
          `<p>Back to the terminal.</p>`,
      );

      server.close();
      resolve({
        stateMatched: received === expectedState,
        received,
        query: url.search,
      });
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

  const clientId = process.env.PLAID_CLIENT_ID;
  const clientSecret = process.env.PLAID_SECRET;
  if (!clientId || !clientSecret) {
    die(
      "PLAID_CLIENT_ID / PLAID_SECRET are not set.\n" +
        "  Get sandbox keys at https://dashboard.plaid.com/developers/keys and put both in .dev.vars\n" +
        "  (see .dev.vars.example and docs/bank-feed-plaid-sandbox-proof.md).",
    );
  }

  // Hard sandbox-only guard. This script prints account and transaction detail,
  // which is fine for the mock bank and never acceptable for a real customer's
  // account — so refuse outright rather than trusting the isSandbox() default.
  // Both spellings are checked because isSandbox() accepts both.
  const environment = process.env.PLAID_ENVIRONMENT;
  if (environment === "production" || environment === "live") {
    die(
      `PLAID_ENVIRONMENT=${environment} — this probe is sandbox-only and prints account detail. Refusing.`,
    );
  }

  const port = Number(process.env.PORT ?? 3000);
  const redirectUri = bankFeedRedirectUri(`http://localhost:${port}`);
  const state = crypto.randomUUID();

  console.log("\nPlaid SANDBOX connect probe");
  console.log(`  client_id      ${clientId}`);
  console.log(`  redirect_uri   ${redirectUri}`);
  console.log(`  days_requested ${daysRequested()}`);
  console.log(
    `  completion     ${completionRedirectUri(redirectUri, state)}\n`,
  );

  console.log("[1/6] Creating a Hosted Link session…");
  const { url, linkToken } = await createHostedLink({
    sandbox: true,
    clientId,
    clientSecret,
    clientUserId: state,
    redirectUri,
    state,
  });

  console.log(
    "\n[2/6] Open this link and connect the sandbox bank " +
      "(username `user_good`, password `pass_good`):\n",
  );
  console.log(`  ${url}\n`);

  const callback = await awaitCallback(port, state);

  // ── Question 1: did our state survive? ──────────────────────────────────────
  if (!callback.stateMatched) {
    die(
      "PLAID STRIPPED OUR `state` FROM THE COMPLETION REDIRECT.\n" +
        `  expected: ${state}\n` +
        `  received: ${callback.received ?? "(absent)"}\n` +
        `  full query: ${callback.query || "(none)"}\n\n` +
        "  This is the documented fallback case: the CSRF nonce cannot ride on\n" +
        "  completion_redirect_uri, so move it into the path — add a\n" +
        "  /api/bank-feed/callback/plaid/[state] route and point\n" +
        "  completionRedirectUri() at it. Nothing else in the design changes.",
    );
  }
  console.log("[3/6] Callback received — `state` survived the redirect ✓");

  const publicToken = await fetchPublicToken({
    sandbox: true,
    clientId,
    clientSecret,
    linkToken,
  });
  const tokens = await exchangePublicToken({
    sandbox: true,
    clientId,
    clientSecret,
    publicToken,
  });
  // Never print the token itself — only that one arrived.
  console.log("[4/6] Public token read and exchanged for an access token ✓");

  const accounts = await fetchAccounts(
    true,
    clientId,
    clientSecret,
    tokens.accessToken,
  );
  if (accounts.length === 0) die("token worked but no accounts were returned");

  const window = lookbackWindow(new Date());
  console.log(
    `[5/6] ${accounts.length} account(s). Reading ${TRANSACTION_LOOKBACK_MONTHS} months ` +
      `(${window.from.toISOString().slice(0, 10)} → ${window.to.toISOString().slice(0, 10)})…\n`,
  );

  let total = 0;
  const startedAt = Date.now();
  try {
    for (const account of accounts) {
      const txs = await fetchTransactions(
        true,
        clientId,
        clientSecret,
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

      // Sanity-check the sign convention on real data rather than only in units:
      // if spend came back positive, the inversion in mapTransactions is wrong
      // and every expense would be booked as income.
      const outflows = txs.filter((t) => t.amount < 0).length;

      console.log(
        `  ${account.displayName} (${account.currency}${account.providerName ? `, ${account.providerName}` : ""})`,
      );
      console.log(
        `    ${txs.length} transactions · ${depth} · ${outflows} negative (money out)`,
      );
    }
  } catch (error) {
    // ── Question 2: how long does PRODUCT_NOT_READY last? ────────────────────
    if (isTransactionsNotReady(error)) {
      die(
        `Plaid was STILL indexing after ${Math.round((Date.now() - startedAt) / 1000)}s.\n` +
          "  The retry budget in lib/bank-feed/plaid-transport.ts is too small for this\n" +
          "  institution. Do NOT simply raise it without thinking: if the wait routinely\n" +
          "  exceeds a request's budget, the inline attended pull is the wrong shape and\n" +
          "  that decision needs re-opening (see the callback route's WHY INLINE block).",
      );
    }
    throw error;
  }

  console.log(
    `\n[6/6] Removing the Item so the consent does not outlive the pull…`,
  );
  await removeItem(true, clientId, clientSecret, tokens.accessToken);

  if (total === 0) {
    die(
      "accounts listed but zero transactions across all of them — " +
        "check the `transactions` product is enabled on the client_id in the Plaid dashboard",
    );
  }

  console.log(
    `\n✓ BANK FEED SANDBOX: PROVEN (${total} transactions, took ${Math.round((Date.now() - startedAt) / 1000)}s)\n`,
  );
}

main().catch((err: unknown) => {
  die(err instanceof Error ? err.message : String(err));
});
