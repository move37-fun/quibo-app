/**
 * GET /api/bank-feed/start?token=<link_token> — begin a consent round-trip.
 *
 * Reached from the button on app/connect/[token]. Validates the connect link, mints a
 * SHORT-LIVED OAuth state against it, asks the provider to start a consent session, and
 * 302s the customer off to authenticate with their bank.
 *
 * The state is minted HERE, not when the link was created, because it only has to survive
 * one trip through the bank's consent screen (OAUTH_STATE_TTL_MINUTES). Reusing the
 * days-long link token as the OAuth state would leave a replayable callback open for days.
 *
 * 404s while the connect routes are gated off — see getBankFeedProviderForRoutes(): the
 * product flag, or a sandbox environment with the proving override set.
 */

import { NextResponse } from "next/server";
import { getBankFeedProviderForRoutes } from "@/lib/bank-feed/provider";
import { getBankFeedStore } from "@/lib/bank-feed/store";
import type { AuthSession } from "@/lib/bank-feed/types";
import { readEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

/** Absolute callback URL. Must match byte-for-byte at token exchange, so it is built once. */
export function callbackUrl(baseUrl: string | undefined): string | null {
  const base = baseUrl?.replace(/\/+$/, "");
  return base ? `${base}/api/bank-feed/callback` : null;
}

export async function GET(request: Request) {
  const provider = getBankFeedProviderForRoutes();
  if (!provider) return new NextResponse(null, { status: 404 });

  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (!token) {
    return NextResponse.json(
      { ok: false, error: "Missing token." },
      { status: 400 },
    );
  }

  const redirectUri = callbackUrl(readEnv("BASE_URL"));
  if (!redirectUri) {
    // Both providers match the redirect URI EXACTLY against a pre-registered value, so a
    // relative or missing one would be rejected there — fail here with a clear reason.
    console.error(
      "[bank-feed] BASE_URL is not configured; cannot build a redirect URI",
    );
    return NextResponse.json(
      { ok: false, error: "Bank connections aren't configured." },
      { status: 500 },
    );
  }

  const store = getBankFeedStore();
  const started = await store.startConnection(token);
  if (!started.ok || !started.state) {
    return NextResponse.json(
      { ok: false, error: started.error },
      { status: 400 },
    );
  }

  // The state must exist BEFORE the provider session is built: Plaid carries our
  // state on its completion redirect URI, so it has to be minted first.
  let session: AuthSession;
  try {
    session = await provider.beginAuth({ redirectUri, state: started.state });
  } catch {
    // Swallow the error object — it can carry provider payloads. The customer gets a
    // generic failure; the connection stays pending and ops can re-mint a link.
    console.error("[bank-feed] could not start a provider session");
    return NextResponse.json(
      { ok: false, error: "Could not start the connection." },
      { status: 502 },
    );
  }

  // Persist the provider's session handle BEFORE redirecting. If the customer came
  // back faster than this write, the callback would find no handle and could not
  // finish — so a failed write aborts rather than sending them into a dead end.
  if (session.sessionRef) {
    const attached = await store.attachProviderSession(
      started.state,
      session.sessionRef,
    );
    if (!attached) {
      return NextResponse.json(
        { ok: false, error: "Could not start the connection." },
        { status: 500 },
      );
    }
  }

  // 302 rather than a JSON payload: the browser must land on the bank's own consent
  // screen, and the state should not be readable from a response body.
  return NextResponse.redirect(session.url, { status: 302 });
}
