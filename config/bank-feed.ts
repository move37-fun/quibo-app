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
 *  NB the lookback below is load-bearing for Plaid in a way it was not for
 *  TrueLayer: Plaid fixes history depth at Item creation (`days_requested`) and
 *  will not widen it afterwards, so TRANSACTION_LOOKBACK_MONTHS is decided ONCE
 *  per connection and cannot be corrected later.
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
 * Stays `false` until Plaid confirms, in writing, (a) the data-recipient model
 * for this use case and (b) per-bank transaction-history depth. See
 * docs/bank-feed-application-pack.md, Steps 3 and 6.
 */
export const BANK_FEED_ENABLED = false;

/**
 * The chosen provider. Plaid — Plaid Financial Ltd, FCA-authorised AISP + PISP,
 * FRN 804718. Directly UK-authorised, not EU-passported: post-Brexit an EU AISP
 * licence does not passport into the UK, and the marketing copy promises
 * "FCA-regulated".
 *
 * TrueLayer was the original choice and DECLINED Quibo's application in July
 * 2026 without giving a reason (docs/bank-feed-aggregator.md). Its
 * implementation is kept and still works — it is the fallback, and flipping back
 * is a one-line change here.
 */
export const BANK_FEED_PROVIDER = "plaid" as const;

/**
 * How the provider is named to the CUSTOMER, on app/connect/[token].
 *
 * Derived from BANK_FEED_PROVIDER rather than typed into the page, so switching
 * providers cannot leave the consent screen promising to hand someone to a firm
 * they will not actually be sent to. That screen exists to be accurate about who
 * receives the bank consent, so a stale name there is a compliance problem, not
 * a cosmetic one.
 */
const PROVIDER_DISPLAY_NAMES = {
  plaid: "Plaid",
  truelayer: "TrueLayer",
} as const;

export const BANK_FEED_PROVIDER_NAME: string =
  PROVIDER_DISPLAY_NAMES[BANK_FEED_PROVIDER];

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
 * 168 (7 days) — deliberately SHORTER than the CIS upload link's
 * UPLOAD_TOKEN_TTL_HOURS (config/uploads.ts; 2160h / 90 days since the
 * 2026-08-28 Facebook lead-form widening), because this link grants access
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
 * Whether the environment targets the provider's sandbox rather than real banks.
 *
 * Defaults to sandbox: getting this wrong in the safe direction costs a failed
 * request, getting it wrong the other way points test code at real customer
 * bank data. Only an explicit opt-out counts.
 *
 * BOTH vocabularies are accepted because the two providers disagree: TrueLayer
 * calls it "live", Plaid calls it "production". Matching only one would mean
 * PLAID_ENVIRONMENT="production" silently resolving to SANDBOX — which fails in
 * the safe direction, but presents as "my live credentials are being rejected"
 * and costs an afternoon to find.
 */
export function isSandbox(environment: string | undefined | null): boolean {
  return environment !== "live" && environment !== "production";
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
