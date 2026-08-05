/**
 * TrueLayer bank-feed client.
 *
 * Uses the client SECRET, so this module must NEVER be imported into client
 * components — only into route handlers / server code (mirrors
 * lib/stripe/server.ts and lib/supabase/server.ts).
 *
 * This file's job is narrow: read credentials from the environment and bind
 * them to a BankFeedProvider. The HTTP calls live in ./truelayer-transport and
 * the pure URL/mapping logic in ./truelayer-protocol, so both stay usable
 * outside a Cloudflare context — by unit tests, and by the sandbox probe
 * (scripts/truelayer-sandbox-probe.mts), which cannot import THIS module
 * because of the `server-only` guard below.
 */

import "server-only";
import { isSandbox } from "@/config/bank-feed";
import { readEnv } from "@/lib/env";
import { buildAuthUrl } from "./truelayer-protocol";
import {
  exchangeAuthorizationCode,
  fetchAccounts,
  fetchTransactions,
} from "./truelayer-transport";
import type {
  AuthSession,
  BankAccount,
  BankFeedProvider,
  BankTransaction,
  DateWindow,
  TokenSet,
} from "./types";

/** Credentials read from the environment, or null when unconfigured. */
interface TrueLayerCredentials {
  clientId: string;
  clientSecret: string;
  sandbox: boolean;
}

/**
 * Read TrueLayer credentials. Returns null when either is absent, so callers
 * treat "no credentials" as "bank feed off" — mirrors getStripe() returning
 * null and getServiceSupabase() doing the same.
 */
export function getTrueLayerCredentials(): TrueLayerCredentials | null {
  const clientId = readEnv("TRUELAYER_CLIENT_ID");
  const clientSecret = readEnv("TRUELAYER_CLIENT_SECRET");
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    sandbox: isSandbox(readEnv("TRUELAYER_ENVIRONMENT")),
  };
}

/**
 * The TrueLayer implementation of BankFeedProvider.
 *
 * Throws if credentials are missing rather than returning a half-working
 * object: every method needs them, so failing at construction gives a clearer
 * error than four identical failures later. Callers gate on
 * `isBankFeedEnabled(Boolean(getTrueLayerCredentials()))` first.
 *
 * Every method is a thin binding of the stored credentials onto the shared
 * transport, so the probe and the app issue byte-identical requests.
 */
export function createTrueLayerProvider(): BankFeedProvider {
  const creds = getTrueLayerCredentials();
  if (!creds) {
    throw new Error("TrueLayer is not configured.");
  }

  return {
    id: "truelayer",

    // Resolves immediately: TrueLayer's consent link is pure URL construction,
    // with no session to mint server-side and so nothing to hand to the
    // callback beyond the `state` already on the URL.
    async beginAuth({ redirectUri, state }): Promise<AuthSession> {
      return {
        url: buildAuthUrl({
          clientId: creds.clientId,
          redirectUri,
          state,
          sandbox: creds.sandbox,
        }),
      };
    },

    async completeAuth({ code, redirectUri }): Promise<TokenSet> {
      // The callback carries a one-time `code`; without it there is nothing to
      // exchange. Throwing here (rather than passing undefined to the transport)
      // keeps the failure attributable to the provider that needed it.
      if (!code) {
        throw new Error(
          "TrueLayer callback did not carry an authorization code.",
        );
      }
      return exchangeAuthorizationCode({
        sandbox: creds.sandbox,
        clientId: creds.clientId,
        clientSecret: creds.clientSecret,
        code,
        redirectUri,
      });
    },

    async listAccounts(accessToken: string): Promise<BankAccount[]> {
      return fetchAccounts(creds.sandbox, accessToken);
    },

    async listTransactions(
      accessToken: string,
      accountId: string,
      window: DateWindow,
    ): Promise<BankTransaction[]> {
      return fetchTransactions(creds.sandbox, accessToken, accountId, window);
    },

    // Nothing to tear down. `offline_access` is deliberately not requested
    // (truelayer-protocol.ts), so there is no refresh token and no durable
    // grant — the access token expires on its own and the consent lapses with
    // it. Kept as an explicit no-op rather than an optional method so the
    // callback can call teardown unconditionally.
    async teardown(): Promise<void> {},
  };
}
