/**
 * Plaid bank-feed client — the primary provider (docs/bank-feed-aggregator.md).
 *
 * Uses the client SECRET, so this module must NEVER be imported into client
 * components — only into route handlers / server code (mirrors
 * lib/stripe/server.ts and lib/supabase/server.ts).
 *
 * This file's job is narrow: read credentials from the environment and bind them
 * to a BankFeedProvider. The HTTP calls live in ./plaid-transport and the pure
 * URL/mapping logic in ./plaid-protocol, so both stay usable outside a
 * Cloudflare context — by unit tests, and by the sandbox probe
 * (scripts/plaid-sandbox-probe.mts), which cannot import THIS module because of
 * the `server-only` guard below.
 */

import "server-only";
import { isSandbox } from "@/config/bank-feed";
import { readEnv } from "@/lib/env";
import {
  createHostedLink,
  exchangePublicToken,
  fetchAccounts,
  fetchPublicToken,
  fetchTransactions,
  removeItem,
} from "./plaid-transport";
import type {
  AuthSession,
  BankAccount,
  BankFeedProvider,
  BankTransaction,
  DateWindow,
  TokenSet,
} from "./types";

/** Credentials read from the environment, or null when unconfigured. */
interface PlaidCredentials {
  clientId: string;
  clientSecret: string;
  sandbox: boolean;
}

/**
 * Read Plaid credentials. Returns null when either is absent, so callers treat
 * "no credentials" as "bank feed off" — mirrors getTrueLayerCredentials(),
 * getStripe() and getServiceSupabase() all returning null when unconfigured.
 */
export function getPlaidCredentials(): PlaidCredentials | null {
  const clientId = readEnv("PLAID_CLIENT_ID");
  const clientSecret = readEnv("PLAID_SECRET");
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    sandbox: isSandbox(readEnv("PLAID_ENVIRONMENT")),
  };
}

/**
 * The Plaid implementation of BankFeedProvider.
 *
 * Throws if credentials are missing rather than returning a half-working object:
 * every method needs them, so failing at construction gives a clearer error than
 * six identical failures later. Callers gate on
 * `isBankFeedEnabled(Boolean(getPlaidCredentials()))` first.
 */
export function createPlaidProvider(): BankFeedProvider {
  const creds = getPlaidCredentials();
  if (!creds) {
    throw new Error("Plaid is not configured.");
  }

  return {
    id: "plaid",

    async beginAuth({ redirectUri, state }): Promise<AuthSession> {
      const { url, linkToken } = await createHostedLink({
        sandbox: creds.sandbox,
        clientId: creds.clientId,
        clientSecret: creds.clientSecret,
        // The OAuth nonce doubles as Plaid's client_user_id. Deliberate: Quibo
        // connects a given customer ONCE and tears the Item down, so a stable
        // per-customer id buys nothing operationally, and sending one would hand
        // a third party a durable identifier that correlates a person across
        // connections. A per-session nonce is the smaller disclosure.
        clientUserId: state,
        redirectUri,
        state,
      });
      return { url, sessionRef: linkToken };
    },

    async completeAuth({ sessionRef }): Promise<TokenSet> {
      // Plaid's completion redirect carries no code — the session is recovered
      // from the link_token stored at /start. Without it there is nothing to
      // look up, so fail here rather than send a malformed call to Plaid.
      if (!sessionRef) {
        throw new Error("Plaid callback has no stored link token.");
      }

      const publicToken = await fetchPublicToken({
        sandbox: creds.sandbox,
        clientId: creds.clientId,
        clientSecret: creds.clientSecret,
        linkToken: sessionRef,
      });

      return exchangePublicToken({
        sandbox: creds.sandbox,
        clientId: creds.clientId,
        clientSecret: creds.clientSecret,
        publicToken,
      });
    },

    async listAccounts(accessToken: string): Promise<BankAccount[]> {
      return fetchAccounts(
        creds.sandbox,
        creds.clientId,
        creds.clientSecret,
        accessToken,
      );
    },

    async listTransactions(
      accessToken: string,
      accountId: string,
      window: DateWindow,
    ): Promise<BankTransaction[]> {
      return fetchTransactions(
        creds.sandbox,
        creds.clientId,
        creds.clientSecret,
        accessToken,
        accountId,
        window,
      );
    },

    async teardown(accessToken: string): Promise<void> {
      return removeItem(
        creds.sandbox,
        creds.clientId,
        creds.clientSecret,
        accessToken,
      );
    },
  };
}
