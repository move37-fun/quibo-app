/**
 * GET /api/bank-feed/callback?state=…[&code=…] — finish the consent round-trip.
 *
 * The provider redirects the customer here after they authenticate with their bank.
 * This route does the whole attended pull inline:
 *
 *   claim state (atomic, in SQL) → complete auth → list accounts
 *     → list transactions per account over the lookback window → persist → teardown
 *
 * PROVIDER-NEUTRAL: `state` always comes back, `code` only from TrueLayer. Plaid's
 * Hosted Link returns neither a code nor anything else of its own, so the session is
 * recovered from the handle stored at /start (claimed.providerSessionRef).
 *
 * ── WHY INLINE ────────────────────────────────────────────────────────────────
 * A typical customer is a handful of subrequests, well inside Workers' limits, and the
 * access token must be used while the customer is present — this is the ONE attended
 * moment when >90 days of history is available. Deferring the pull to a background job
 * would mean keeping the token somewhere, which is exactly what this design avoids.
 *
 * That constraint is why Plaid's PRODUCT_NOT_READY is handled by a BOUNDED WAIT here
 * rather than by its documented HISTORICAL_UPDATE webhook: acting on a webhook means
 * storing the access token, which the schema forbids outright. If that wait ever stops
 * being enough, re-open this decision — do not quietly lengthen the timeout.
 *
 * ── SECURITY INVARIANTS ───────────────────────────────────────────────────────
 *  - The `state` is verified and consumed by public.claim_bank_feed_state (a single
 *    UPDATE … WHERE consumed_at is null), so a replayed callback loses the race. This is
 *    NOT re-implemented in TypeScript on purpose: a read-then-write here would let two
 *    concurrent callbacks both through.
 *  - The access token lives only in this function's scope. Never persisted, never logged.
 *  - The `code` / session handle is never logged either — each is a one-time bearer
 *    of bank access.
 *  - Failures redirect to a generic result page with a short machine code; no provider
 *    message or stack trace reaches the customer.
 *
 * 404s while the connect routes are gated off — see getBankFeedProviderForRoutes(): the
 * product flag, or a sandbox environment with the proving override set.
 */

import { NextResponse } from "next/server";
import { isTransactionsNotReady } from "@/lib/bank-feed/errors";
import { lookbackWindow } from "@/lib/bank-feed/protocol";
import { getBankFeedProviderForRoutes } from "@/lib/bank-feed/provider";
import { getBankFeedStore } from "@/lib/bank-feed/store";
import type { BankTransaction } from "@/lib/bank-feed/types";
import { readEnv } from "@/lib/env";
import { callbackUrl } from "../start/route";

export const dynamic = "force-dynamic";

/** Where the customer lands afterwards. `status` drives the copy; no details leak. */
function resultRedirect(
  baseUrl: string | undefined,
  status: "connected" | "failed",
): NextResponse {
  const base = baseUrl?.replace(/\/+$/, "") ?? "";
  return NextResponse.redirect(`${base}/connect/result?status=${status}`, {
    status: 302,
  });
}

export async function GET(request: Request) {
  const provider = getBankFeedProviderForRoutes();
  if (!provider) return new NextResponse(null, { status: 404 });

  const baseUrl = readEnv("BASE_URL");
  const params = new URL(request.url).searchParams;
  const code = params.get("code") ?? "";
  const state = params.get("state") ?? "";
  const store = getBankFeedStore();

  // The customer declined at the bank, or the provider reported a problem. There is no
  // connection id yet (the state is unclaimed), so there is nothing to mark failed.
  if (params.get("error")) {
    console.warn("[bank-feed] provider returned an error at callback");
    return resultRedirect(baseUrl, "failed");
  }

  // `state` is required from every provider — it is the CSRF defence. `code` is NOT:
  // TrueLayer returns one, Plaid's Hosted Link returns none (the session is recovered
  // from the stored link_token instead). So each provider's completeAuth validates its
  // own input rather than this route guessing which one is in play.
  if (!state) {
    return resultRedirect(baseUrl, "failed");
  }

  // Claim FIRST. This both authenticates the callback and burns the nonce, so a replay
  // cannot reach the token exchange.
  const claimed = await store.claimState(state);
  if (!claimed.ok || !claimed.connectionId) {
    console.warn("[bank-feed] callback presented an unusable state");
    return resultRedirect(baseUrl, "failed");
  }
  const connectionId = claimed.connectionId;

  const redirectUri = callbackUrl(baseUrl);
  if (!redirectUri) {
    await store.markFailed(connectionId, "base_url_missing");
    return resultRedirect(baseUrl, "failed");
  }

  // Held outside the try so the finally can tear the connection down on every path.
  let accessToken: string | undefined;

  try {
    // The token exchange requires the SAME redirect_uri that was sent to the auth link.
    // `sessionRef` is the handle stored at /start — Plaid needs it, TrueLayer ignores it.
    const tokens = await provider.completeAuth({
      code,
      redirectUri,
      sessionRef: claimed.providerSessionRef,
    });
    accessToken = tokens.accessToken;

    const accounts = await provider.listAccounts(tokens.accessToken);
    const window = lookbackWindow(new Date());

    // Sequential, not Promise.all: bounds concurrent subrequests and keeps the provider's
    // rate limits happy. Every account is pulled — deliberately NOT capped, because
    // silently dropping an account would understate the expenses a tax return is built
    // on. A pull that is too large should fail loudly instead.
    const transactions: BankTransaction[] = [];
    for (const account of accounts) {
      const forAccount = await provider.listTransactions(
        tokens.accessToken,
        account.id,
        window,
      );
      transactions.push(...forAccount);
    }

    const recorded = await store.recordTransactions(
      connectionId,
      accounts.length,
      transactions,
    );
    if (!recorded.ok) {
      await store.markFailed(connectionId, "persist_failed");
      return resultRedirect(baseUrl, "failed");
    }

    // Counts only. Never the token, the code, or any transaction detail.
    console.info("[bank-feed] attended pull complete", {
      connectionId,
      accounts: accounts.length,
      transactions: transactions.length,
    });
    return resultRedirect(baseUrl, "connected");
  } catch (error) {
    // Deliberately swallow the error OBJECT: it can carry provider payloads. Only the
    // error's own type is inspected, and only a short machine code is stored.
    //
    // "not ready" is separated from a real fault because the operational response
    // differs: the provider was still indexing, so re-minting a link usually works,
    // whereas provider_pull_failed wants a human to look.
    const errorCode = isTransactionsNotReady(error)
      ? "transactions_not_ready"
      : "provider_pull_failed";
    await store.markFailed(connectionId, errorCode);
    console.error("[bank-feed] attended pull failed", {
      connectionId,
      errorCode,
    });
    return resultRedirect(baseUrl, "failed");
  } finally {
    // Tear the connection down on BOTH paths. Plaid's Item keeps a live consent (and
    // stays billable) until /item/remove; TrueLayer's teardown is a no-op. Failure here
    // must NOT change the outcome of a pull that already succeeded — the transactions
    // are persisted and the customer is done — so it is logged and swallowed.
    if (accessToken) {
      try {
        await provider.teardown(accessToken);
      } catch {
        console.warn(
          "[bank-feed] teardown failed; connection may persist at the provider",
          {
            connectionId,
          },
        );
      }
    }
  }
}
