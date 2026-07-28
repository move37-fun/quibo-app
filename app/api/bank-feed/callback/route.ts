/**
 * GET /api/bank-feed/callback?code=…&state=… — finish the consent round-trip.
 *
 * TrueLayer redirects the customer here after they authenticate with their bank. This
 * route does the whole attended pull inline:
 *
 *   claim state (atomic, in SQL) → exchange code → list accounts
 *     → list transactions per account over the lookback window → persist
 *
 * ── WHY INLINE ────────────────────────────────────────────────────────────────
 * A typical customer is ~5 subrequests (1 token + 1 accounts + N transactions), well
 * inside Workers' limits, and the access token must be used while the customer is present
 * — this is the ONE attended moment when >90 days of history is available. Deferring the
 * pull to a background job would mean keeping the token somewhere, which is exactly what
 * this design avoids.
 *
 * ── SECURITY INVARIANTS ───────────────────────────────────────────────────────
 *  - The `state` is verified and consumed by public.claim_bank_feed_state (a single
 *    UPDATE … WHERE consumed_at is null), so a replayed callback loses the race. This is
 *    NOT re-implemented in TypeScript on purpose: a read-then-write here would let two
 *    concurrent callbacks both through.
 *  - The access token lives only in this function's scope. Never persisted, never logged.
 *  - The `code` is never logged either — it is a one-time bearer of bank access.
 *  - Failures redirect to a generic result page with a short machine code; no provider
 *    message or stack trace reaches the customer.
 *
 * 404s while the connect routes are gated off — see getBankFeedProviderForRoutes(): the
 * product flag, or a sandbox environment with the proving override set.
 */

import { NextResponse } from "next/server";
import { getBankFeedProviderForRoutes } from "@/lib/bank-feed/provider";
import { getBankFeedStore } from "@/lib/bank-feed/store";
import { lookbackWindow } from "@/lib/bank-feed/truelayer-protocol";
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

  // The customer declined at the bank, or TrueLayer reported a problem. There is no
  // connection id yet (the state is unclaimed), so there is nothing to mark failed.
  if (params.get("error")) {
    console.warn("[bank-feed] provider returned an error at callback");
    return resultRedirect(baseUrl, "failed");
  }

  if (!code || !state) {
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

  try {
    // The token exchange requires the SAME redirect_uri that was sent to the auth link.
    const tokens = await provider.exchangeCode({ code, redirectUri });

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
  } catch {
    // Deliberately swallow the error object: it can carry provider payloads. The store
    // records a short code; the customer sees a generic failure.
    await store.markFailed(connectionId, "provider_pull_failed");
    console.error("[bank-feed] attended pull failed", { connectionId });
    return resultRedirect(baseUrl, "failed");
  }
}
