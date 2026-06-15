/**
 * Entitlement types (payment-prep).
 *
 * Minimal types for a GoodLinks-style model: one-time purchase vs subscription,
 * feature set/version, and a summary of what the user has. No purchase flows or
 * backend yet; extend when we add payments.
 */

/** How the user obtained access: App/Play one-time purchase vs in-app subscription. */
export type PurchaseType = "one_time" | "subscription";

/**
 * Feature set or version: which "year" or batch of features is unlocked.
 * Used for "buy once → app + first year for life" and "subscription → that year for life".
 */
export type FeatureSetVersion = number;

/**
 * Summary of the user's current entitlement (optional; for display or future logic).
 * Keep minimal; extend when we implement payments and server-side checks.
 */
export interface Entitlement {
  /** How they purchased (one-time or subscription). */
  purchaseType: PurchaseType;
  /** Feature set/version they have access to (e.g. year N). */
  featureSetVersion: FeatureSetVersion;
  /** If subscription: whether it's currently active. Lapsed subscribers keep old features. */
  isSubscriptionActive?: boolean;
}
