/**
 * Provider-NEUTRAL bank-feed protocol helpers.
 *
 * These three started life in truelayer-protocol.ts, when TrueLayer was the only
 * provider. They are not TrueLayer-specific — the callback path, the redirect
 * URI and the lookback window are Quibo's, and every provider is handed them.
 * They moved here when Plaid landed, because a Plaid module importing from a
 * file named `truelayer-protocol` reads like a dependency that does not exist.
 *
 * Pure: no network, no secrets, no `server-only`, so route handlers, unit tests
 * and both sandbox probes can all import them.
 */

import { TRANSACTION_LOOKBACK_MONTHS } from "@/config/bank-feed";
import type { DateWindow } from "./types";

/**
 * Path the customer is redirected back to after consenting.
 *
 * ONE constant rather than a string typed twice, because providers match the
 * redirect URI EXACTLY — TrueLayer rejects a mismatch of even a trailing slash,
 * and Plaid checks it against the allow-list in the dashboard. Same reasoning as
 * lib/whatsapp/webhook-url.ts.
 *
 * The sandbox probes serve this path locally, so the URI registered for local
 * work is also the one the app route uses — no second registration.
 */
export const BANK_FEED_CALLBACK_PATH = "/api/bank-feed/callback";

/**
 * Absolute redirect URI for an origin, e.g. "http://localhost:3000" or
 * BASE_URL. Tolerates a trailing slash on `origin`.
 */
export function bankFeedRedirectUri(origin: string): string {
  return new URL(BANK_FEED_CALLBACK_PATH, origin).toString();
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
