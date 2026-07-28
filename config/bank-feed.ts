/**
 * ============================================================================
 *  BANK FEED (UK OPEN BANKING) — GO-LIVE GATE
 * ============================================================================
 *
 *  Single source of truth for the Open Banking bank-feed config. Mirrors the
 *  gate pattern of config/billing.ts (BILLING_ENABLED) and config/admin.ts
 *  (ADMIN_DASHBOARD_ENABLED): a code-only flag flipped in ONE line to go live,
 *  never stored or read from Supabase.
 *
 *  Provider decision, rationale and the application pack live in
 *  docs/bank-feed-aggregator.md and docs/bank-feed-application-pack.md.
 *
 *  ----------------------------------------------------------------------------
 *  THE ACCESS PATTERN THAT SHAPES EVERYTHING HERE:
 *
 *  Quibo needs a SINGLE ATTENDED PULL, not a continuous feed. Under UK Open
 *  Banking, reading more than 90 days of history requires an *attended* call —
 *  the customer present and SCA-authenticated. Unattended background refresh is
 *  capped at the last 90 days. Quibo reads up to 24 months ONCE, at connect
 *  time, then stops.
 *
 *  Consequences, deliberate:
 *   - No 90-day consent-renewal machinery. No background refresh. No token
 *     refresh scheduling. If you find yourself adding any of those, the design
 *     has drifted — re-read this block first.
 *   - Pricing is negotiated per successful CONNECTION, not per connected
 *     account per month, because the connection is torn down after the pull.
 *  ----------------------------------------------------------------------------
 */

/**
 * Global go-live gate. While `false`, no auth link is built and no bank data is
 * fetched — the one-line flip to `true` (with TrueLayer credentials wired) is
 * the deliberate go-live change. Mirrors BILLING_ENABLED in config/billing.ts.
 *
 * Stays `false` until TrueLayer confirms, in writing, (a) the data-recipient
 * model for this use case and (b) per-bank transaction-history depth. See
 * docs/bank-feed-application-pack.md, Steps 3 and 6.
 */
export const BANK_FEED_ENABLED = false;

/**
 * The chosen provider. TrueLayer — FCA-authorised AISP, FRN 901096. Chosen over
 * EU-licensed providers because an EU AISP licence does not passport into the
 * UK post-Brexit, and the marketing copy promises "FCA-regulated".
 *
 * Plaid is the documented fallback; swapping means implementing
 * BankFeedProvider again, not rewriting call sites.
 */
export const BANK_FEED_PROVIDER = "truelayer" as const;

/**
 * How far back to read, in months.
 *
 * 24 because a claim filed in e.g. January 2027 for tax year 2025/26 needs
 * transactions back to April 2025 — roughly 21 months. Individual banks return
 * less than this; the actual per-bank depth is a written question to the
 * provider, not an assumption (application pack, Step 6).
 */
export const TRANSACTION_LOOKBACK_MONTHS = 24;

/**
 * How long a minted connect link stays usable, in hours.
 *
 * 168 (7 days) — deliberately SHORTER than the CIS upload link's 336
 * (UPLOAD_TOKEN_TTL_HOURS in config/uploads.ts), because this link grants access
 * to a bank account rather than to an upload form. Still long enough to survive
 * a slow WhatsApp reply cycle, which is why it is days and not hours.
 */
export const CONNECT_LINK_TTL_HOURS = 168;

/**
 * How long the OAuth `state` nonce stays valid, in minutes.
 *
 * Minted at /start, verified and consumed at /callback — so it only has to
 * outlive one trip through the bank's consent screen. 15 minutes is generous for
 * that and short enough that a leaked callback URL is quickly worthless.
 *
 * NOT the same thing as CONNECT_LINK_TTL_HOURS. Reusing the link token as the
 * OAuth state would leave a replayable callback open for days — see the
 * migration's header comment.
 */
export const OAUTH_STATE_TTL_MINUTES = 15;

/**
 * Whether the environment targets TrueLayer's sandbox rather than live.
 *
 * Defaults to sandbox: getting this wrong in the safe direction costs a failed
 * request, getting it wrong the other way points test code at real customer
 * bank data. Only an explicit "live" opts out.
 */
export function isSandbox(environment: string | undefined | null): boolean {
  return environment !== "live";
}

/**
 * Authoritative gate for starting a bank-feed connection. Default-closed:
 * `true` ONLY when the feature flag is on AND credentials are configured.
 *
 * Callers pass the credential presence rather than reading env here, so this
 * module stays pure and testable (config/tax-rates.ts style).
 */
export function isBankFeedEnabled(hasCredentials: boolean): boolean {
  return BANK_FEED_ENABLED && hasCredentials;
}

/**
 * Whether the connect ROUTES (/api/bank-feed/link, /start, /callback) may serve.
 *
 * Separate from isBankFeedEnabled because the two answer different questions.
 * `isBankFeedEnabled` is the PRODUCT gate: may we offer bank connections to
 * customers? This one is narrower: may the plumbing be exercised at all?
 *
 * Without this the flow is unprovable. Every route gates on the product flag,
 * which must stay false until TrueLayer confirms the data-recipient model in
 * writing — so the routes 404 in every environment, including the sandbox they
 * were built against, and nobody can tell working code from broken code.
 *
 * Two independent ways in, both default-closed:
 *   1. the product gate is on (the deliberate one-line code flip), or
 *   2. this is a SANDBOX environment AND the proving override is set.
 *
 * The `sandbox &&` term is the safety property, not a convenience: the override
 * can never reach real customer bank data, because pointing the app at live
 * TrueLayer still requires the code flip. An override left switched on in
 * production is inert.
 *
 * Pure, like everything else here — callers pass the environment in.
 */
export function areBankFeedRoutesEnabled(params: {
  hasCredentials: boolean;
  sandbox: boolean;
  provingOverride: boolean;
}): boolean {
  if (!params.hasCredentials) return false;
  return (
    isBankFeedEnabled(params.hasCredentials) ||
    (params.sandbox && params.provingOverride)
  );
}
