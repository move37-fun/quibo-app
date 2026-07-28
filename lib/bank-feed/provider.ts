/**
 * Bank-feed provider selector — the single place call sites resolve a provider.
 *
 * Mirrors getLeadStore() / getPaymentStore(): callers never branch on which
 * implementation they got, so swapping TrueLayer for Plaid is a change here and
 * one new file, not a change at every call site.
 */

import "server-only";
import {
  areBankFeedRoutesEnabled,
  isBankFeedEnabled,
  isSandbox,
} from "@/config/bank-feed";
import { readEnv } from "@/lib/env";
import { createTrueLayerProvider, getTrueLayerCredentials } from "./truelayer";
import type { BankFeedProvider } from "./types";

/**
 * The configured provider, or null when the bank feed is off or unconfigured.
 *
 * Default-closed: returns null unless BANK_FEED_ENABLED is true AND credentials
 * are present. Call sites treat null as "bank feed unavailable" and fall back
 * to the manual statement upload, which remains the shipping intake path.
 *
 * Only TrueLayer exists today, so there is deliberately no switch on
 * BANK_FEED_PROVIDER — a branch that can never take its other arm is noise.
 * Add one here when a second implementation lands.
 */
export function getBankFeedProvider(): BankFeedProvider | null {
  if (!isBankFeedEnabled(Boolean(getTrueLayerCredentials()))) return null;
  return createTrueLayerProvider();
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
  const enabled = areBankFeedRoutesEnabled({
    hasCredentials: Boolean(getTrueLayerCredentials()),
    sandbox: isSandbox(readEnv("TRUELAYER_ENVIRONMENT")),
    provingOverride: readEnv("BANK_FEED_SANDBOX_ROUTES_ENABLED") === "true",
  });
  if (!enabled) return null;
  return createTrueLayerProvider();
}
