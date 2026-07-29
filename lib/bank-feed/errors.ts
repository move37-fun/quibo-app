/**
 * Bank-feed error types that call sites need to DISTINGUISH, rather than just
 * report.
 *
 * Provider-neutral and dependency-free (no `server-only`), so the callback
 * route, the unit tests and the sandbox probes can all import it.
 *
 * Deliberately tiny: an error only earns a type here when something branches on
 * it. Everything else stays a plain Error, because the callback deliberately
 * swallows error objects (they can carry provider payloads and bank data) and
 * records a short machine code instead.
 */

/**
 * The provider accepted the connection but has not finished fetching history
 * yet, and the bounded wait ran out.
 *
 * Plaid-specific in practice: /transactions/get returns PRODUCT_NOT_READY while
 * an Item is still indexing. It is worth its own type because the operational
 * response differs from a real fault — the connection was fine, so re-minting a
 * link usually succeeds, whereas a generic pull failure wants a human.
 *
 * Carries no provider payload, by design.
 */
export class TransactionsNotReadyError extends Error {
  /**
   * Discriminant checked by isTransactionsNotReady instead of `instanceof`.
   * `instanceof` is unreliable when a module is duplicated across bundles (the
   * route and the probe can load different copies), and a misidentified error
   * here would silently downgrade a real fault to "just retry".
   */
  readonly kind = "transactions_not_ready" as const;

  constructor(attempts: number) {
    super(`Transactions were still not ready after ${attempts} attempts.`);
    this.name = "TransactionsNotReadyError";
  }
}

/** Whether an unknown thrown value is a TransactionsNotReadyError. */
export function isTransactionsNotReady(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { kind?: unknown }).kind === "transactions_not_ready"
  );
}
