/**
 * Bank-feed provider selector — the single place call sites resolve a provider.
 *
 * Mirrors getLeadStore() / getPaymentStore(): callers never branch on which
 * implementation they got. Two implementations now exist — Plaid (primary) and
 * TrueLayer (fallback, kept working after TrueLayer declined the application) —
 * so BANK_FEED_PROVIDER in config/bank-feed.ts is a real switch, and moving
 * between them is a one-line config change.
 */

import "server-only";
import {
  areBankFeedRoutesEnabled,
  BANK_FEED_PROVIDER,
  isBankFeedEnabled,
  isSandbox,
} from "@/config/bank-feed";
import { readEnv } from "@/lib/env";
import { createPlaidProvider, getPlaidCredentials } from "./plaid";
import { createTrueLayerProvider, getTrueLayerCredentials } from "./truelayer";
import type { BankFeedProvider } from "./types";

/**
 * Everything provider-specific, resolved from BANK_FEED_PROVIDER in one place.
 *
 * The sandbox flag is read PER PROVIDER rather than from a single env var: each
 * has its own credentials and its own environment switch, and reading
 * TRUELAYER_ENVIRONMENT while running on Plaid would decide the sandbox gate
 * from a variable nobody had set.
 */
function selected(): {
  hasCredentials: boolean;
  sandbox: boolean;
  create: () => BankFeedProvider;
} {
  if (BANK_FEED_PROVIDER === "plaid") {
    return {
      hasCredentials: Boolean(getPlaidCredentials()),
      sandbox: isSandbox(readEnv("PLAID_ENVIRONMENT")),
      create: createPlaidProvider,
    };
  }
  return {
    hasCredentials: Boolean(getTrueLayerCredentials()),
    sandbox: isSandbox(readEnv("TRUELAYER_ENVIRONMENT")),
    create: createTrueLayerProvider,
  };
}

/**
 * The configured provider, or null when the bank feed is off or unconfigured.
 *
 * Default-closed: returns null unless BANK_FEED_ENABLED is true AND credentials
 * are present. Call sites treat null as "bank feed unavailable" and fall back
 * to the manual statement upload, which remains the shipping intake path.
 */
export function getBankFeedProvider(): BankFeedProvider | null {
  const provider = selected();
  if (!isBankFeedEnabled(provider.hasCredentials)) return null;
  return provider.create();
}

/**
 * The provider for the connect ROUTES, or null when they may not serve.
 *
 * Distinct from getBankFeedProvider() on purpose. That one answers "may we
 * offer bank connections to customers?" and must keep returning null while
 * BANK_FEED_ENABLED is false — the routes are not a way around the product
 * gate. This one answers the narrower "may the plumbing be exercised?", which
 * is additionally satisfied by the sandbox-only proving override (see
 * areBankFeedRoutesEnabled in config/bank-feed.ts).
 *
 * Use this in the /api/bank-feed/* handlers and getBankFeedProvider() anywhere
 * a customer-facing surface decides whether to offer the feed at all.
 */
export function getBankFeedProviderForRoutes(): BankFeedProvider | null {
  const provider = selected();
  const enabled = areBankFeedRoutesEnabled({
    hasCredentials: provider.hasCredentials,
    sandbox: provider.sandbox,
    provingOverride: readEnv("BANK_FEED_SANDBOX_ROUTES_ENABLED") === "true",
  });
  if (!enabled) return null;
  return provider.create();
}
