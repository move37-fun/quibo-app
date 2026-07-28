/**
 * TrueLayer network layer — the actual HTTP calls, with no environment access.
 *
 * Split out of ./truelayer.ts (which is `server-only` because it reads the
 * client secret from the env) so the exact request construction, error handling
 * and response mapping can be exercised outside a Next/Cloudflare context:
 *   - by unit tests, with a stubbed `fetch`;
 *   - by the sandbox probe (scripts/truelayer-sandbox-probe.mts), so what the
 *     probe proves is the shipping code path and not a copy of it.
 *
 * Credentials arrive as arguments and are never read or cached here. `fetch`
 * only, no SDK — the Cloudflare Workers constraint that shaped
 * lib/whatsapp/send.ts and lib/stripe/server.ts.
 */

import {
  accountsUrl,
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
  BankTransaction,
  DateWindow,
  TokenSet,
} from "./types";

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
 * Exchange a callback authorization code for tokens.
 *
 * `redirectUri` must be byte-identical to the one used to build the consent
 * link (see BANK_FEED_CALLBACK_PATH) — TrueLayer rejects the exchange otherwise.
 */
export async function exchangeAuthorizationCode(params: {
  sandbox: boolean;
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
}): Promise<TokenSet> {
  const res = await fetch(tokenUrl(params.sandbox), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: params.clientId,
      client_secret: params.clientSecret,
      redirect_uri: params.redirectUri,
      code: params.code,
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
}

/** List the accounts the customer consented to share. */
export async function fetchAccounts(
  sandbox: boolean,
  accessToken: string,
): Promise<BankAccount[]> {
  return mapAccounts(
    await getJson<TrueLayerAccount>(accountsUrl(sandbox), accessToken),
  );
}

/** Fetch one account's transactions over `window`. Must be called attended. */
export async function fetchTransactions(
  sandbox: boolean,
  accessToken: string,
  accountId: string,
  window: DateWindow,
): Promise<BankTransaction[]> {
  return mapTransactions(
    await getJson<TrueLayerTransaction>(
      transactionsUrl(sandbox, accountId, window),
      accessToken,
    ),
    accountId,
  );
}
