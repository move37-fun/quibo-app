/**
 * TrueLayer bank-feed client.
 *
 * Uses the client SECRET, so this module must NEVER be imported into client
 * components — only into route handlers / server code (mirrors
 * lib/stripe/server.ts and lib/supabase/server.ts).
 *
 * fetch only, no SDK, so it runs on the Cloudflare Workers runtime — the same
 * constraint that shaped lib/whatsapp/send.ts and the Stripe client.
 *
 * Pure URL/mapping logic lives in ./truelayer-protocol so it stays testable
 * without a Cloudflare context.
 */

import "server-only";
import { isSandbox } from "@/config/bank-feed";
import { readEnv } from "@/lib/env";
import {
  accountsUrl,
  buildAuthUrl,
  mapAccounts,
  mapTransactions,
  type TrueLayerAccount,
  type TrueLayerEnvelope,
  type TrueLayerTransaction,
  tokenUrl,
  transactionsUrl,
} from "./truelayer-protocol";
import type {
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
 * GET a Data API endpoint with a bearer token and return the parsed envelope.
 *
 * Never logs the token or the response body — both carry customer bank data.
 * The thrown message deliberately contains only the status and TrueLayer's own
 * error code.
 */
async function getJson<T>(
  url: string,
  accessToken: string,
): Promise<TrueLayerEnvelope<T> | null> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(
      `TrueLayer request failed (${res.status}${detail?.error ? `: ${detail.error}` : ""})`,
    );
  }

  return (await res.json().catch(() => null)) as TrueLayerEnvelope<T> | null;
}

/**
 * The TrueLayer implementation of BankFeedProvider.
 *
 * Throws if credentials are missing rather than returning a half-working
 * object: every method needs them, so failing at construction gives a clearer
 * error than four identical failures later. Callers gate on
 * `isBankFeedEnabled(Boolean(getTrueLayerCredentials()))` first.
 */
export function createTrueLayerProvider(): BankFeedProvider {
  const creds = getTrueLayerCredentials();
  if (!creds) {
    throw new Error("TrueLayer is not configured.");
  }

  return {
    id: "truelayer",

    buildAuthUrl({ redirectUri, state }) {
      return buildAuthUrl({
        clientId: creds.clientId,
        redirectUri,
        state,
        sandbox: creds.sandbox,
      });
    },

    async exchangeCode({ code, redirectUri }): Promise<TokenSet> {
      const res = await fetch(tokenUrl(creds.sandbox), {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          redirect_uri: redirectUri,
          code,
        }),
      });

      const json = (await res.json().catch(() => null)) as {
        access_token?: string;
        expires_in?: number;
        refresh_token?: string;
        error?: string;
      } | null;

      if (!res.ok || !json?.access_token) {
        throw new Error(
          `TrueLayer token exchange failed (${res.status}${json?.error ? `: ${json.error}` : ""})`,
        );
      }

      return {
        accessToken: json.access_token,
        expiresInSeconds: json.expires_in ?? 0,
        refreshToken: json.refresh_token,
      };
    },

    async listAccounts(accessToken: string): Promise<BankAccount[]> {
      return mapAccounts(
        await getJson<TrueLayerAccount>(
          accountsUrl(creds.sandbox),
          accessToken,
        ),
      );
    },

    async listTransactions(
      accessToken: string,
      accountId: string,
      window: DateWindow,
    ): Promise<BankTransaction[]> {
      const payload = await getJson<TrueLayerTransaction>(
        transactionsUrl(creds.sandbox, accountId, window),
        accessToken,
      );
      return mapTransactions(payload, accountId);
    },
  };
}
