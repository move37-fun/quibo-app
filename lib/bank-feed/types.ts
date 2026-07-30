/**
 * Bank-feed domain types and the provider seam.
 *
 * The interface exists so the provider is swappable — which was tested for real
 * when TrueLayer declined Quibo's application and Plaid became the primary
 * (docs/bank-feed-aggregator.md). The seam held for the call sites, but NOT for
 * its own method signatures: it had been written around TrueLayer's plain OAuth
 * redirect, and Plaid's Hosted Link does not fit that shape. Hence `beginAuth`
 * (async, because Plaid mints its session server-side) and `completeAuth`
 * (which takes whichever handle the provider actually returns) below.
 *
 * The lesson worth keeping: an interface extracted from ONE implementation
 * encodes that implementation's assumptions, however carefully it is written.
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
 *
 * ⚠ PROVIDERS DISAGREE ON THE SIGN. TrueLayer matches this convention;
 * Plaid is the OPPOSITE (positive = money out). Each provider's mapper is
 * responsible for normalising to the convention above, and plaid-protocol.ts
 * negates on the way in. A field-for-field copy of a Plaid payload would flip
 * every expense on a tax return, which is why this warning is on the type
 * rather than only in the mapper.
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
 * A started consent journey: where to send the customer, plus anything the
 * provider will need handed back at the callback.
 *
 * `sessionRef` exists because Plaid's Hosted Link returns no `code` on the way
 * back — the callback is identified by our own `state` and the session is
 * recovered from the `link_token` minted here. TrueLayer needs nothing, so it
 * leaves this absent. The caller persists it against the connection row
 * (bank_feed_connections.provider_session_ref) and returns it at completeAuth.
 *
 * It is a SESSION handle, not a credential: it cannot read bank data on its own
 * and it expires in minutes. It is still never logged.
 */
export interface AuthSession {
  /** Absolute URL to redirect the customer to. */
  url: string;
  /** Opaque provider session handle to persist until the callback, if any. */
  sessionRef?: string;
}

/**
 * A bank-data provider. Implementations must be Cloudflare Workers–safe:
 * `fetch` only, no Node-only SDK (the constraint that shaped
 * lib/whatsapp/send.ts and lib/stripe/server.ts).
 */
export interface BankFeedProvider {
  /** Stable identifier, "truelayer" | "plaid". Recorded against a connection. */
  readonly id: string;

  /**
   * Start the consent journey: return where to send the customer, plus any
   * session handle to persist until the callback.
   *
   * `state` is our CSRF nonce and MUST come back to the callback — TrueLayer
   * echoes it as an OAuth `state`, Plaid carries it on the completion redirect
   * URI. The caller generates it and verifies it on return.
   *
   * Async because Plaid mints the session with a server-side API call.
   * TrueLayer only builds a URL and resolves immediately.
   */
  beginAuth(params: {
    redirectUri: string;
    state: string;
  }): Promise<AuthSession>;

  /**
   * Turn a returning callback into an access token.
   *
   * The two providers need different inputs, so both are optional here and each
   * implementation throws if its own is missing:
   *   - TrueLayer: `code` (+ the byte-identical `redirectUri`).
   *   - Plaid: `sessionRef` — the link_token, which is read back for the
   *     public_token and then exchanged.
   */
  completeAuth(params: {
    redirectUri: string;
    code?: string;
    sessionRef?: string;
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

  /**
   * Tear the connection down once the single pull is finished.
   *
   * config/bank-feed.ts argues pricing should be per-CONNECTION because "the
   * connection is torn down after the pull". Under TrueLayer that was true by
   * default — nothing was stored and the token simply expired. Plaid instead
   * creates a durable Item that keeps a live consent (and stays billable) until
   * /item/remove is called, so the teardown has to be an explicit step.
   *
   * Called on BOTH the success and failure paths. Implementations must be safe
   * to call with a token that is already spent or invalid, and must never throw
   * in a way that changes the outcome of a pull that already succeeded.
   */
  teardown(accessToken: string): Promise<void>;
}
