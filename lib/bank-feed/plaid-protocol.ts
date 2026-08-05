/**
 * Plaid wire protocol — pure helpers, no network and no secrets.
 *
 * Same split as truelayer-protocol.ts: URL construction, request-body shaping
 * and response mapping live here so they are unit-testable without a Cloudflare
 * context, and so the sandbox probe exercises the SHIPPING mapper rather than a
 * copy of it.
 *
 * ── HOW PLAID'S FLOW DIFFERS FROM TRUELAYER'S ──────────────────────────────────
 * TrueLayer is a plain OAuth redirect: build a URL, get a `code` back, exchange
 * it. Plaid is three server-side calls around a hosted page:
 *
 *   /link/token/create  →  hosted_link_url (redirect the customer here)
 *                          + link_token (we persist this; it is the session)
 *   … customer consents on Plaid's page, returns to completion_redirect_uri …
 *   /link/token/get     →  the finished session's public_token
 *   /item/public_token/exchange → access_token
 *
 * The callback carries NO code — only our own `state`, which we thread through
 * completion_redirect_uri. That is why BankFeedProvider has `sessionRef`.
 */

import {
  OAUTH_STATE_TTL_MINUTES,
  TRANSACTION_LOOKBACK_MONTHS,
} from "@/config/bank-feed";
import type { BankAccount, BankTransaction, DateWindow } from "./types";

/**
 * Plaid's hard ceiling on `days_requested`. 730 days is exactly the 24 months
 * TRANSACTION_LOOKBACK_MONTHS asks for, so the requirement fits — but only just,
 * and the two must be reconciled deliberately if the lookback ever grows.
 */
export const PLAID_MAX_DAYS_REQUESTED = 730;

/** Products requested at Item creation. Transactions only — nothing else is used. */
export const PLAID_PRODUCTS = ["transactions"] as const;

/** UK only: Quibo serves UK CIS subcontractors, so no other country is offered. */
export const PLAID_COUNTRY_CODES = ["GB"] as const;

/** API host. Plaid retired the separate `development` environment; these are the two. */
export function apiHost(sandbox: boolean): string {
  return sandbox ? "https://sandbox.plaid.com" : "https://production.plaid.com";
}

/**
 * How much history to ask Plaid to fetch from the bank.
 *
 * ⚠ This is fixed AT ITEM CREATION and cannot be raised later — Plaid requires
 * deleting and recreating the Item to widen it. Since Quibo connects once and
 * tears the Item down, "later" never comes: whatever is requested here is all
 * the history this connection will ever have. So always ask for the maximum the
 * lookback needs, not the minimum that would do today.
 *
 * 30.44 is the mean days-per-month; the result is clamped to Plaid's ceiling.
 */
export function daysRequested(
  months: number = TRANSACTION_LOOKBACK_MONTHS,
): number {
  return Math.min(PLAID_MAX_DAYS_REQUESTED, Math.round(months * 30.44));
}

/**
 * Where Plaid sends the customer when the hosted flow finishes.
 *
 * Our CSRF nonce rides along as a query param, because Plaid's completion
 * redirect — unlike an OAuth callback — echoes nothing of its own back. The
 * callback route reads `state` from here and claims it atomically, exactly as it
 * does for TrueLayer.
 *
 * NB: that query param surviving Plaid's redirect is the one assumption in this
 * module that only the sandbox can confirm (docs/bank-feed-plaid-sandbox-proof.md).
 * If it is stripped, the fallback is a state-in-the-path callback route; nothing
 * else in the design changes.
 */
export function completionRedirectUri(
  redirectUri: string,
  state: string,
): string {
  const url = new URL(redirectUri);
  url.searchParams.set("state", state);
  return url.toString();
}

/**
 * Body for POST /link/token/create.
 *
 * `url_lifetime_seconds` is pinned to the OAuth state's TTL on purpose: if the
 * hosted URL outlived the state that guards it, a customer could finish consent
 * only for the callback to reject an expired state — a confusing dead end, and
 * a Plaid Item created for nothing.
 */
export function linkTokenRequest(params: {
  clientId: string;
  clientSecret: string;
  clientUserId: string;
  redirectUri: string;
  state: string;
}): Record<string, unknown> {
  return {
    client_id: params.clientId,
    secret: params.clientSecret,
    client_name: "Quibo",
    language: "en",
    country_codes: [...PLAID_COUNTRY_CODES],
    products: [...PLAID_PRODUCTS],
    user: { client_user_id: params.clientUserId },
    transactions: { days_requested: daysRequested() },
    hosted_link: {
      completion_redirect_uri: completionRedirectUri(
        params.redirectUri,
        params.state,
      ),
      url_lifetime_seconds: OAUTH_STATE_TTL_MINUTES * 60,
    },
  };
}

/** Plaid takes dates as bare YYYY-MM-DD, not timestamps. */
export function toPlaidDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Body for POST /transactions/get over one account and window. */
export function transactionsRequest(params: {
  clientId: string;
  clientSecret: string;
  accessToken: string;
  accountId: string;
  window: DateWindow;
  count: number;
  offset: number;
}): Record<string, unknown> {
  return {
    client_id: params.clientId,
    secret: params.clientSecret,
    access_token: params.accessToken,
    start_date: toPlaidDate(params.window.from),
    end_date: toPlaidDate(params.window.to),
    options: {
      account_ids: [params.accountId],
      count: params.count,
      offset: params.offset,
    },
  };
}

/** Shape of one account in Plaid's /accounts/get response. */
export interface PlaidAccount {
  account_id?: string;
  name?: string;
  official_name?: string;
  balances?: { iso_currency_code?: string | null };
}

/** Shape of one transaction in Plaid's /transactions/get response. */
export interface PlaidTransaction {
  transaction_id?: string;
  account_id?: string;
  amount?: number;
  iso_currency_code?: string | null;
  unofficial_currency_code?: string | null;
  /** Full ISO timestamp. Frequently null for UK institutions. */
  datetime?: string | null;
  /** Bare YYYY-MM-DD. Always present; the fallback when `datetime` is null. */
  date?: string;
  name?: string;
  merchant_name?: string | null;
  personal_finance_category?: { primary?: string } | null;
  /** True while the bank has only authorised, not settled, the transaction. */
  pending?: boolean;
}

/**
 * Map Plaid accounts to the domain shape, dropping any entry without an id — an
 * account we cannot address is not usable (same rule as the TrueLayer mapper).
 *
 * `institutionName` is passed in because Plaid reports the institution once per
 * Item, not per account.
 */
export function mapAccounts(
  accounts: PlaidAccount[] | null | undefined,
  institutionName?: string,
): BankAccount[] {
  return (accounts ?? [])
    .filter((a): a is PlaidAccount & { account_id: string } =>
      Boolean(a.account_id),
    )
    .map((a) => ({
      id: a.account_id,
      displayName: a.official_name ?? a.name ?? "Account",
      currency: a.balances?.iso_currency_code ?? "GBP",
      providerName: institutionName,
    }));
}

/**
 * Map Plaid transactions to the domain shape.
 *
 * Two corrections happen here, and both change the figures on a tax return:
 *
 *  1. ⚠ THE SIGN IS INVERTED. Plaid reports money OUT as positive; this codebase
 *     (BankTransaction.amount, bank_feed_transactions.amount) reports money out
 *     as negative. A field-for-field copy would turn every expense into income.
 *
 *  2. PENDING TRANSACTIONS ARE DROPPED. A pending entry is provisional — the
 *     amount can change on settlement, and Plaid issues a SEPARATE posted
 *     transaction with a different transaction_id when it does. Keeping both
 *     would double-count the expense, and the (connection_id,
 *     provider_transaction_id) unique index would not catch it because the ids
 *     differ. Since Quibo pulls historical data once, essentially everything in
 *     range is already settled; the ones that are not are the current week's,
 *     which a tax return for a closed year does not need.
 *
 * Entries missing an id or an amount are dropped for the same reason as in the
 * TrueLayer mapper: a transaction with no amount cannot contribute to a total,
 * and treating it as 0 would quietly understate the figures.
 */
export function mapTransactions(
  transactions: PlaidTransaction[] | null | undefined,
  accountId: string,
): BankTransaction[] {
  return (transactions ?? [])
    .filter(
      (t): t is PlaidTransaction & { transaction_id: string; amount: number } =>
        Boolean(t.transaction_id) &&
        typeof t.amount === "number" &&
        t.pending !== true,
    )
    .map((t) => ({
      id: t.transaction_id,
      accountId,
      // `date` is a bare day; make it an explicit UTC instant rather than
      // leaving an ambiguous string to be coerced downstream.
      timestamp: t.datetime ?? (t.date ? `${t.date}T00:00:00Z` : ""),
      description: t.name ?? "",
      amount: -t.amount,
      currency: t.iso_currency_code ?? t.unofficial_currency_code ?? "GBP",
      merchantName: t.merchant_name ?? undefined,
      providerCategory: t.personal_finance_category?.primary,
    }));
}
