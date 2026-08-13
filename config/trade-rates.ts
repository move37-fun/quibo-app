/**
 * ============================================================================
 *  pSEO TRADE-AVERAGE EXPENSE % — SIGN-OFF GATE
 * ============================================================================
 *
 *  This file is the SINGLE, code-only source for the trade-average expense %
 *  consumed by the programmatic-SEO trade/town pages (the calculator widget and
 *  the worked example). It is deliberately SEPARATE from `config/tax-rates.ts`
 *  (whose figures are already signed off) so the pSEO pages can ship "dark":
 *  live until the figures here are accountant-confirmed, but showing NO £ refund
 *  figure until then.
 *
 *  ⚠️ NEVER store or read this percentage from Supabase. Supabase holds editorial
 *  content + geography only. The regulated number stays in code, behind this gate.
 *
 *  ----------------------------------------------------------------------------
 *  GOING LIVE (one-line flip + fill the map):
 *    1. Flip `RATES_SIGNED_OFF` to `true`.
 *    2. Replace each `UNSIGNED_PLACEHOLDER` in `avgExpensePct` with Aaron's
 *       signed-off fraction (e.g. mirror TRADE_EXPENSE_RATES in tax-rates.ts).
 *  Until step 1, the pSEO calculator + worked example render an inert state
 *  ("Estimate available soon …") and never a number.
 *  ----------------------------------------------------------------------------
 */

/**
 * Global gate. While `false`, the pSEO calculator widget and worked example
 * render inert — no live £ figure anywhere on a trade/town page. Flipping this
 * to `true` (with the map filled below) is the one-line go-live change.
 */
export const RATES_SIGNED_OFF = true;

/**
 * Sentinel for an un-signed-off rate. Deliberately 0.0 (never a plausible-looking
 * real figure) so a leaked value can't masquerade as a credible expense %. While
 * the gate is closed these are never read for display; the name makes intent
 * obvious at the call site and in code review.
 */
export const UNSIGNED_PLACEHOLDER = 0.0;

/**
 * Per-trade average annual expenses as a fraction of total income, used ONLY as
 * the default when a user leaves the expenses field blank on a pSEO page. Keys
 * match `config/trades.ts` `id` (and `TRADE_EXPENSE_RATES` in tax-rates.ts).
 *
 * These are the agreed per-trade averages on a LABOUR-ONLY basis (total minus
 * materials) — materials are deducted separately, so this % excludes material
 * cost. The `RATES_SIGNED_OFF` gate above them is now OPEN (signed off 30 Jun 2026), so
 * these ARE displayed on the pSEO pages — the "GOING LIVE" note describes a flip that has
 * already happened. Flipping it back to `false` is still the one-line rollback.
 */
export const avgExpensePct: Record<string, number> = {
  // labour-only %, materials handled separately
  plumber: 0.25,
  electrician: 0.22,
  roofer: 0.25,
  brickie: 0.25,
  groundworker: 0.25,
  other: 0.25,
};

/**
 * The signed-off trade-average expense % for a trade, or `undefined` if the
 * trade is missing / still a placeholder. Returns `undefined` while the gate is
 * closed so callers never get a number to display before sign-off.
 *
 * Once `RATES_SIGNED_OFF` is true, a value still equal to UNSIGNED_PLACEHOLDER is
 * treated as "not filled in" and returns `undefined`, so a forgotten map entry
 * falls back to the (already signed-off) engine default rather than showing 0%.
 */
export function avgExpensePctFor(tradeId: string): number | undefined {
  if (!RATES_SIGNED_OFF) return undefined;
  const pct = avgExpensePct[tradeId];
  if (pct === undefined || pct === UNSIGNED_PLACEHOLDER) return undefined;
  return pct;
}
