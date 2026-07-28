/**
 * TrueLayer wire protocol — pure helpers, no network and no secrets.
 *
 * Split out from lib/bank-feed/truelayer.ts (which is `server-only`) so URL
 * construction, the lookback window and response mapping are unit-testable
 * without a Cloudflare context. Same split as lib/whatsapp/webhook-url.ts.
 *
 * Endpoints follow TrueLayer's Data API v1 (`/data/v1/...`), which is the
 * account-data product. Not to be confused with Signup+ (`/signup-plus/...`),
 * which is identity verification and returns no transactions.
 */

import { TRANSACTION_LOOKBACK_MONTHS } from "@/config/bank-feed";
import type { BankAccount, BankTransaction, DateWindow } from "./types";

/**
 * Scopes requested at consent.
 *
 * `accounts` + `transactions` are the two that must be enabled on the client_id
 * in Console, or the data calls 403 regardless of what the auth link asks for.
 * `info` carries the account-holder name, used to sanity-check that the
 * connected account belongs to the customer.
 *
 * `offline_access` is deliberately ABSENT: it exists to obtain a refresh token
 * for unattended access, and Quibo does one attended pull then stops
 * (config/bank-feed.ts). Requesting durable access we never use would be asking
 * the customer to consent to more than we need.
 */
export const TRUELAYER_SCOPES = ["info", "accounts", "transactions"] as const;

/** Auth host — where the customer is sent to pick their bank and consent. */
export function authHost(sandbox: boolean): string {
  return sandbox
    ? "https://auth.truelayer-sandbox.com"
    : "https://auth.truelayer.com";
}

/** API host — where account and transaction data is read from. */
export function apiHost(sandbox: boolean): string {
  return sandbox
    ? "https://api.truelayer-sandbox.com"
    : "https://api.truelayer.com";
}

/**
 * Provider filter for the auth link.
 *
 * Sandbox exposes only TrueLayer's mock bank (`uk-cs-mock`). Live requests both
 * the Open Banking and OAuth UK provider sets, which together cover the
 * high-street banks and the challengers CIS subcontractors actually use.
 */
export function providerFilter(sandbox: boolean): string {
  return sandbox ? "uk-cs-mock" : "uk-ob-all uk-oauth-all";
}

/**
 * Build the consent URL.
 *
 * `state` is echoed back to the redirect URI and MUST be verified by the
 * callback — it is the CSRF defence for the whole flow.
 */
export function buildAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  sandbox: boolean;
}): string {
  const url = new URL(`${authHost(params.sandbox)}/`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("scope", TRUELAYER_SCOPES.join(" "));
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("providers", providerFilter(params.sandbox));
  url.searchParams.set("state", params.state);
  return url.toString();
}

/**
 * Path the customer is redirected back to after consenting.
 *
 * TrueLayer matches `redirect_uri` EXACTLY against the URI registered in
 * Console, and it must be byte-identical between the consent link and the token
 * exchange or the exchange fails. So it is one constant here rather than a
 * string typed twice — the same reason lib/whatsapp/webhook-url.ts exists.
 *
 * The sandbox probe (scripts/truelayer-sandbox-probe.mts) serves this path
 * locally, so the URI registered for local work is also the one the eventual
 * app route will use — no second Console registration.
 */
export const BANK_FEED_CALLBACK_PATH = "/api/bank-feed/callback";

/**
 * Absolute redirect URI for an origin, e.g. "http://localhost:3000" or
 * BASE_URL. Tolerates a trailing slash on `origin`.
 */
export function bankFeedRedirectUri(origin: string): string {
  return new URL(BANK_FEED_CALLBACK_PATH, origin).toString();
}

/** Token endpoint — POSTed as form-encoded, per TrueLayer's docs. */
export function tokenUrl(sandbox: boolean): string {
  return `${authHost(sandbox)}/connect/token`;
}

/** Accounts endpoint. */
export function accountsUrl(sandbox: boolean): string {
  return `${apiHost(sandbox)}/data/v1/accounts`;
}

/**
 * Transactions endpoint for one account over a window.
 *
 * `from`/`to` are sent as ISO 8601 timestamps. TrueLayer also accepts bare
 * `YYYY-MM-DD`; the full timestamp is used because it is unambiguous about the
 * boundary days.
 */
export function transactionsUrl(
  sandbox: boolean,
  accountId: string,
  window: DateWindow,
): string {
  const url = new URL(
    `${apiHost(sandbox)}/data/v1/accounts/${encodeURIComponent(accountId)}/transactions`,
  );
  url.searchParams.set("from", window.from.toISOString());
  url.searchParams.set("to", window.to.toISOString());
  return url.toString();
}

/**
 * The lookback window ending at `now`, spanning TRANSACTION_LOOKBACK_MONTHS.
 *
 * Uses UTC month arithmetic. Note the day-clamping case: going back 24 months
 * from 31 March would overflow into a short month, so the day is clamped to the
 * last valid day of the target month rather than silently rolling forward.
 */
export function lookbackWindow(
  now: Date,
  months: number = TRANSACTION_LOOKBACK_MONTHS,
): DateWindow {
  const from = new Date(now.getTime());
  const targetMonth = from.getUTCMonth() - months;
  const day = from.getUTCDate();

  // Move to the 1st before shifting the month, so an out-of-range day cannot
  // roll the date into the following month, then restore a clamped day.
  from.setUTCDate(1);
  from.setUTCMonth(targetMonth);
  const lastDayOfTargetMonth = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 0),
  ).getUTCDate();
  from.setUTCDate(Math.min(day, lastDayOfTargetMonth));

  return { from, to: new Date(now.getTime()) };
}

/** Shape of one account in TrueLayer's `/data/v1/accounts` response. */
export interface TrueLayerAccount {
  account_id?: string;
  display_name?: string;
  currency?: string;
  provider?: { display_name?: string };
}

/** Shape of one transaction in TrueLayer's transactions response. */
export interface TrueLayerTransaction {
  transaction_id?: string;
  timestamp?: string;
  description?: string;
  amount?: number;
  currency?: string;
  merchant_name?: string;
  transaction_category?: string;
}

/** TrueLayer wraps every Data API payload in `{ results: [...] }`. */
export interface TrueLayerEnvelope<T> {
  results?: T[];
}

/**
 * Map TrueLayer accounts to the domain shape, dropping any entry without an id
 * — an account we cannot address is not usable, and carrying it forward would
 * only fail later with less context.
 */
export function mapAccounts(
  payload: TrueLayerEnvelope<TrueLayerAccount> | null,
): BankAccount[] {
  return (payload?.results ?? [])
    .filter((a): a is TrueLayerAccount & { account_id: string } =>
      Boolean(a.account_id),
    )
    .map((a) => ({
      id: a.account_id,
      displayName: a.display_name ?? "Account",
      currency: a.currency ?? "GBP",
      providerName: a.provider?.display_name,
    }));
}

/**
 * Map TrueLayer transactions to the domain shape.
 *
 * Drops entries missing an id or an amount: a transaction with no amount cannot
 * contribute to an expense total, and including it as 0 would quietly
 * understate or distort the figures a tax return is built from.
 */
export function mapTransactions(
  payload: TrueLayerEnvelope<TrueLayerTransaction> | null,
  accountId: string,
): BankTransaction[] {
  return (payload?.results ?? [])
    .filter(
      (
        t,
      ): t is TrueLayerTransaction & {
        transaction_id: string;
        amount: number;
      } => Boolean(t.transaction_id) && typeof t.amount === "number",
    )
    .map((t) => ({
      id: t.transaction_id,
      accountId,
      timestamp: t.timestamp ?? "",
      description: t.description ?? "",
      amount: t.amount,
      currency: t.currency ?? "GBP",
      merchantName: t.merchant_name,
      providerCategory: t.transaction_category,
    }));
}
