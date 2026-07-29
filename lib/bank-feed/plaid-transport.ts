/**
 * Plaid network layer — the actual HTTP calls, with no environment access.
 *
 * Split out of ./plaid.ts (which is `server-only` because it reads the secret
 * from the env) so request construction, error handling and the not-ready retry
 * can be exercised outside a Next/Cloudflare context — by unit tests with a
 * stubbed `fetch`, and by scripts/plaid-sandbox-probe.mts, so what the probe
 * proves is the shipping code path and not a copy of it.
 *
 * Credentials arrive as arguments and are never read or cached here. `fetch`
 * only, no SDK: the official `plaid` npm package is a Node client and would not
 * survive the Workers runtime — the same constraint that shaped
 * lib/whatsapp/send.ts and lib/stripe/server.ts.
 */

import { TransactionsNotReadyError } from "./errors";
import {
  apiHost,
  linkTokenRequest,
  mapAccounts,
  mapTransactions,
  type PlaidAccount,
  type PlaidTransaction,
  transactionsRequest,
} from "./plaid-protocol";
import type {
  BankAccount,
  BankTransaction,
  DateWindow,
  TokenSet,
} from "./types";

/**
 * How many times to re-ask for transactions while Plaid is still indexing, and
 * how long to wait between attempts.
 *
 * Plaid's documented way to learn that history is ready is the HISTORICAL_UPDATE
 * webhook. Quibo deliberately does NOT use it: acting on a webhook means holding
 * the access token until it arrives, and the schema forbids storing a bank
 * credential at rest (see the header of the create_bank_feed migration). So the
 * attended callback waits instead, bounded.
 *
 * ~30s of waiting total. That is wall-clock spent awaiting a subrequest, which
 * does not consume Worker CPU time, but it is still the customer sitting on a
 * redirect — so it is deliberately finite. Exhausting it is not a fault: it
 * raises TransactionsNotReadyError, the callback records `transactions_not_ready`,
 * and ops can re-mint a link rather than debug a phantom failure.
 */
export const NOT_READY_MAX_ATTEMPTS = 6;
export const NOT_READY_DELAY_MS = 5_000;

/** Plaid's error code for "the Item exists but history is still being fetched". */
const PRODUCT_NOT_READY = "PRODUCT_NOT_READY";

/** Plaid caps a single /transactions/get page at 500. */
const TRANSACTIONS_PAGE_SIZE = 500;

/** Shape of Plaid's error envelope. Only the code is ever surfaced. */
interface PlaidErrorBody {
  error_code?: string;
  error_type?: string;
}

/**
 * POST a JSON body to a Plaid endpoint and return the parsed response.
 *
 * Never logs or embeds the request body (it carries the secret and the access
 * token) or the response body (it carries bank data). The thrown message
 * deliberately contains only the HTTP status and Plaid's own error code —
 * the same rule as truelayer-transport.ts.
 */
async function postJson<T>(
  sandbox: boolean,
  path: string,
  body: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(`${apiHost(sandbox)}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const json = (await res.json().catch(() => null)) as
    | (T & PlaidErrorBody)
    | null;

  if (!res.ok) {
    const code = json?.error_code;
    const error = new Error(
      `Plaid request failed (${res.status}${code ? `: ${code}` : ""})`,
    );
    // Attach the code so callers can branch (the not-ready retry) without
    // parsing a message string.
    (error as Error & { plaidErrorCode?: string }).plaidErrorCode = code;
    throw error;
  }

  if (!json) throw new Error("Plaid returned an unreadable response.");
  return json;
}

/** Plaid's error code for a thrown error, when it carried one. */
function plaidErrorCode(error: unknown): string | undefined {
  return (error as { plaidErrorCode?: string } | null)?.plaidErrorCode;
}

/**
 * Create a Hosted Link session.
 *
 * Returns both halves: the URL to redirect the customer to, and the link_token,
 * which is the ONLY way to recover the session at the callback (Plaid sends no
 * code back). The caller must persist the token before redirecting.
 */
export async function createHostedLink(params: {
  sandbox: boolean;
  clientId: string;
  clientSecret: string;
  clientUserId: string;
  redirectUri: string;
  state: string;
}): Promise<{ url: string; linkToken: string }> {
  const json = await postJson<{
    hosted_link_url?: string;
    link_token?: string;
  }>(params.sandbox, "/link/token/create", linkTokenRequest(params));

  if (!json.hosted_link_url || !json.link_token) {
    throw new Error("Plaid did not return a hosted link.");
  }
  return { url: json.hosted_link_url, linkToken: json.link_token };
}

/**
 * Read the public_token out of a finished Hosted Link session.
 *
 * This is the documented alternative to receiving it on a webhook, and it is
 * what makes the attended, inline flow possible: session data stays readable for
 * six hours after the session ends, far longer than the seconds we need.
 *
 * Takes the FIRST item_add_result. Quibo consents to one Item per connection, so
 * a second would mean the customer linked twice in one session; pulling only the
 * first is the conservative read (and matches the one-connection-per-link model
 * the store enforces).
 */
export async function fetchPublicToken(params: {
  sandbox: boolean;
  clientId: string;
  clientSecret: string;
  linkToken: string;
}): Promise<string> {
  const json = await postJson<{
    link_sessions?: Array<{
      results?: { item_add_results?: Array<{ public_token?: string }> };
    }>;
  }>(params.sandbox, "/link/token/get", {
    client_id: params.clientId,
    secret: params.clientSecret,
    link_token: params.linkToken,
  });

  const publicToken = json.link_sessions
    ?.flatMap((s) => s.results?.item_add_results ?? [])
    .find((r) => r.public_token)?.public_token;

  if (!publicToken) {
    // The customer abandoned the hosted flow, or it failed on Plaid's side.
    throw new Error("Plaid session did not complete.");
  }
  return publicToken;
}

/** Exchange a public_token for the access token used by every data call. */
export async function exchangePublicToken(params: {
  sandbox: boolean;
  clientId: string;
  clientSecret: string;
  publicToken: string;
}): Promise<TokenSet> {
  const json = await postJson<{ access_token?: string }>(
    params.sandbox,
    "/item/public_token/exchange",
    {
      client_id: params.clientId,
      secret: params.clientSecret,
      public_token: params.publicToken,
    },
  );

  if (!json.access_token) throw new Error("Plaid token exchange failed.");
  return {
    accessToken: json.access_token,
    // Plaid access tokens do not expire on a timer — the Item's consent governs
    // access instead. 0 means "no expiry reported", which is honest; the token
    // is discarded at the end of the request either way.
    expiresInSeconds: 0,
  };
}

/** List the accounts on the Item, with the institution name when Plaid reports it. */
export async function fetchAccounts(
  sandbox: boolean,
  clientId: string,
  clientSecret: string,
  accessToken: string,
): Promise<BankAccount[]> {
  const json = await postJson<{
    accounts?: PlaidAccount[];
    item?: { institution_name?: string | null };
  }>(sandbox, "/accounts/get", {
    client_id: clientId,
    secret: clientSecret,
    access_token: accessToken,
  });

  return mapAccounts(json.accounts, json.item?.institution_name ?? undefined);
}

/** Sleep helper for the not-ready backoff. */
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fetch one account's transactions over `window`, paging until Plaid reports no
 * more, and waiting out PRODUCT_NOT_READY.
 *
 * Pagination is by `offset` against `total_transactions`. Every page is read —
 * deliberately NOT capped, for the same reason the callback pulls every account:
 * silently dropping transactions would understate the expenses a tax return is
 * built on. A pull too large to complete should fail loudly.
 */
export async function fetchTransactions(
  sandbox: boolean,
  clientId: string,
  clientSecret: string,
  accessToken: string,
  accountId: string,
  window: DateWindow,
  options: { maxAttempts?: number; delayMs?: number } = {},
): Promise<BankTransaction[]> {
  const maxAttempts = options.maxAttempts ?? NOT_READY_MAX_ATTEMPTS;
  const delayMs = options.delayMs ?? NOT_READY_DELAY_MS;

  const collected: BankTransaction[] = [];
  let offset = 0;
  let total = Number.POSITIVE_INFINITY;
  // Attempts are counted across the whole pull, not per page: an Item that goes
  // not-ready midway through paging is the same condition as one that starts
  // that way, and resetting the budget per page would make the wait unbounded.
  let attempts = 0;

  while (offset < total) {
    let json: {
      transactions?: PlaidTransaction[];
      total_transactions?: number;
    };

    try {
      json = await postJson(
        sandbox,
        "/transactions/get",
        transactionsRequest({
          clientId,
          clientSecret,
          accessToken,
          accountId,
          window,
          count: TRANSACTIONS_PAGE_SIZE,
          offset,
        }),
      );
    } catch (error) {
      if (plaidErrorCode(error) !== PRODUCT_NOT_READY) throw error;

      attempts += 1;
      if (attempts >= maxAttempts)
        throw new TransactionsNotReadyError(attempts);
      await sleep(delayMs);
      continue; // Same offset — nothing was read.
    }

    collected.push(...mapTransactions(json.transactions, accountId));

    const pageSize = json.transactions?.length ?? 0;
    total = json.total_transactions ?? collected.length;
    // Guard against a provider that reports a total it never serves: without
    // this an empty page with offset < total would spin forever.
    if (pageSize === 0) break;
    offset += pageSize;
  }

  return collected;
}

/**
 * Remove the Item, ending the consent.
 *
 * Called on both the success and failure paths. Unlike TrueLayer — where the
 * token simply expired and nothing persisted — a Plaid Item stays live and
 * billable until this is called, so skipping it would leave a standing
 * permission to read someone's bank account that Quibo does not use.
 */
export async function removeItem(
  sandbox: boolean,
  clientId: string,
  clientSecret: string,
  accessToken: string,
): Promise<void> {
  await postJson(sandbox, "/item/remove", {
    client_id: clientId,
    secret: clientSecret,
    access_token: accessToken,
  });
}
