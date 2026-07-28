/**
 * Bank-feed provider selector — the single place call sites resolve a provider.
 *
 * Mirrors getLeadStore() / getPaymentStore(): callers never branch on which
 * implementation they got, so swapping TrueLayer for Plaid is a change here and
 * one new file, not a change at every call site.
 */

import "server-only";
import { isBankFeedEnabled } from "@/config/bank-feed";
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
