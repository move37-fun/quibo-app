/**
 * Bank-feed domain types and the provider seam.
 *
 * The interface exists so the provider is swappable. TrueLayer has not yet
 * confirmed the data-recipient model or per-bank history depth
 * (docs/bank-feed-application-pack.md, Steps 3 and 6); if either answer
 * disappoints, moving to Plaid must cost one new implementation of
 * `BankFeedProvider`, not a rewrite of every call site.
 *
 * Same seam pattern as LeadStore (lib/leads/store.ts), PaymentStore
 * (lib/billing/store.ts) and Tracker (lib/analytics/track.ts).
 */

/** A bank account as returned by the provider, normalised across providers. */
export interface BankAccount {
  /** Provider-scoped account id — the handle for fetching transactions. */
  id: string;
  /** Human label, e.g. "Current Account". */
  displayName: string;
  /** ISO 4217, e.g. "GBP". */
  currency: string;
  /** The bank the account is held with, when the provider reports it. */
  providerName?: string;
}

/**
 * One transaction, normalised.
 *
 * `amount` is SIGNED and in MAJOR units (pounds, not pence): negative is money
 * out, positive money in. Note this differs from the billing code, which uses
 * minor units because that is Stripe's convention — the two are not
 * interchangeable, so do not copy amounts between them without converting.
 */
export interface BankTransaction {
  id: string;
  accountId: string;
  /** ISO 8601 timestamp as reported by the bank. */
  timestamp: string;
  description: string;
  amount: number;
  currency: string;
  merchantName?: string;
  /** The provider's own guess at a category. Advisory only — Quibo re-categorises. */
  providerCategory?: string;
}

/** An OAuth token set from the provider's token endpoint. */
export interface TokenSet {
  accessToken: string;
  /** Seconds until `accessToken` expires, as reported by the provider. */
  expiresInSeconds: number;
  /**
   * Present only when `offline_access` was granted.
   *
   * Deliberately NOT used: Quibo does a single attended pull and then stops
   * (see config/bank-feed.ts). Kept on the type because providers return it and
   * silently dropping a credential from the shape is worse than naming it.
   */
  refreshToken?: string;
}

/** Inclusive date window for a transaction pull. */
export interface DateWindow {
  from: Date;
  to: Date;
}

/**
 * A bank-data provider. Implementations must be Cloudflare Workers–safe:
 * `fetch` only, no Node-only SDK (the constraint that shaped
 * lib/whatsapp/send.ts and lib/stripe/server.ts).
 */
export interface BankFeedProvider {
  /** Stable identifier, e.g. "truelayer". Recorded against a connection. */
  readonly id: string;

  /**
   * Build the URL to send the customer to in order to authenticate with their
   * bank and consent. `state` is echoed back to the callback — the caller
   * generates it and must verify it to prevent CSRF.
   */
  buildAuthUrl(params: { redirectUri: string; state: string }): string;

  /** Exchange the callback's authorization code for tokens. */
  exchangeCode(params: {
    code: string;
    redirectUri: string;
  }): Promise<TokenSet>;

  /** List the accounts the customer consented to share. */
  listAccounts(accessToken: string): Promise<BankAccount[]>;

  /**
   * Fetch transactions for one account over `window`.
   *
   * Must be called ATTENDED (immediately after consent, customer present),
   * because a window wider than 90 days is only served on an attended call.
   */
  listTransactions(
    accessToken: string,
    accountId: string,
    window: DateWindow,
  ): Promise<BankTransaction[]>;
}
