/**
 * ============================================================================
 *  TAX RATES & RULES — SINGLE SOURCE OF TRUTH
 * ============================================================================
 *
 *  Everything the calculation engine needs lives in this one file: income tax
 *  bands, Class 4 NIC thresholds/rates, the personal allowance, the default
 *  CIS deduction rate, and the per-trade average expense percentages.
 *
 *  Change a number here and the whole app updates. The engine imports from
 *  this file and contains NO hard-coded figures of its own.
 *
 *  ----------------------------------------------------------------------------
 *  STATUS: accountant-signed-off for the 2025/26 tax year (Aaron).
 *  ----------------------------------------------------------------------------
 *  The income-tax bands, Class 4 NIC thresholds/rates and personal allowance
 *  are the confirmed HMRC 2025/26 figures. The per-trade expense averages are
 *  accountant-endorsed. Output is still an ESTIMATE and the UI says so
 *  ("Estimate — confirm before you file.").
 */

/** A marginal tax band. `from` is the lower bound of taxable income it applies
 *  to (inclusive); `to` is the upper bound (exclusive). `to: null` = no cap. */
export interface TaxBand {
  /** Lower bound of taxable income this rate applies from (£, inclusive). */
  from: number;
  /** Upper bound (£, exclusive). `null` means "and above". */
  to: number | null;
  /** Marginal rate as a fraction (0.20 = 20%). */
  rate: number;
}

/** The tax year these figures represent. Display-only. */
export const TAX_YEAR = "2025/26";

/**
 * Tax years the subbie can say they're claiming for, most recent first (a subbie
 * can claim four years back). CAPTURE-ONLY: components/Calculator.tsx stores the
 * choice on the lead but never feeds it to the engine — calculateRefund always
 * uses the signed-off TAX_YEAR rates above. Exported here (not kept local to the
 * client component) so lib/calculator/resume.ts can validate a restored
 * sessionStorage `taxYear` against the same list the UI offers, without
 * importing from a "use client" module or duplicating the year list.
 */
export const TAX_YEAR_OPTIONS = [
  TAX_YEAR,
  "2024/25",
  "2023/24",
  "2022/23",
] as const;

/**
 * Personal allowance — the slice of profit taxed at 0% before income tax bands
 * apply. (Note: in reality this tapers away above £100k of income; the engine
 * treats it as flat because our users are well below that threshold.)
 *
 * 2025/26 confirmed: £12,570 (frozen through to April 2028).
 */
export const PERSONAL_ALLOWANCE = 12_570;

/**
 * Income tax bands, expressed against TAXABLE INCOME (i.e. profit *after* the
 * personal allowance has been removed). `from` therefore starts at 0.
 *
 * 2025/26 confirmed figures (England/Wales/NI):
 *  - basic 20% on the first £37,700 of taxable income
 *  - higher 40% from £37,700 up to £112,570 (= £125,140 gross − £12,570 PA)
 *  - additional 45% above £112,570
 */
export const INCOME_TAX_BANDS: readonly TaxBand[] = [
  { from: 0, to: 37_700, rate: 0.2 }, // Basic rate
  { from: 37_700, to: 112_570, rate: 0.4 }, // Higher rate (£50,270 − £12,570 PA)
  { from: 112_570, to: null, rate: 0.45 }, // Additional rate (£125,140 − £12,570 PA)
] as const;

/**
 * Class 4 National Insurance — charged on PROFIT (not on taxable income).
 * Bands are expressed against profit directly, so the first band starts at the
 * lower profits limit.
 *
 * 2025/26 confirmed: 6% main rate between the £12,570 lower profits limit and
 * the £50,270 upper profits limit, 2% above. Profit below £12,570 is implicitly
 * unNIC'd — `applyBands` only charges the slice above each band's `from`.
 */
export const CLASS4_NIC_BANDS: readonly TaxBand[] = [
  { from: 12_570, to: 50_270, rate: 0.06 }, // Main rate (lower → upper profits limit)
  { from: 50_270, to: null, rate: 0.02 }, // Above upper profits limit
] as const;

/**
 * Default CIS deduction rate. Contractors withhold 20% from a *registered*
 * subcontractor's labour, 30% if the subcontractor is unverified. We default to
 * the registered 20% rate. The user can override with the actual amount
 * deducted, but a user-entered figure is capped at 30% of the labour base in the
 * engine (nothing above the unverified rate is plausible) — see
 * `calculateRefund` in lib/engine/calculator.ts.
 */
export const DEFAULT_CIS_RATE = 0.2;

/**
 * The higher CIS deduction rate, withheld from an UNVERIFIED subcontractor —
 * one the contractor could not match against HMRC's records.
 *
 * Named here because two places need it and both previously carried a bare
 * `0.3`: the engine's plausibility clamp on a user-entered CIS figure
 * (`calculateRefund` in lib/engine/calculator.ts) and the CIS statement
 * reconciliation gate (lib/statement-parse/cis-statement.ts), which rejects a
 * printed rate that is neither this nor DEFAULT_CIS_RATE. A tax figure repeated
 * as a literal in two modules is one edit away from disagreeing with itself, and
 * this file is meant to be the only place such a number lives.
 */
export const CIS_UNVERIFIED_RATE = 0.3;

/**
 * Width of the estimate range, as a fraction either side of the central
 * estimate. 0.1 => we show [central − 10%, central + 10%]. This is a crude
 * band for "we are not certain; here is a sensible range".
 */
export const ESTIMATE_RANGE_SPREAD = 0.1;

/**
 * ILLUSTRATIVE multi-year band. NOT a tax calculation: it multiplies the
 * single-year estimate midpoint to sketch a rough 3–4 year total so a user can
 * judge whether a claim is worth pursuing. Shown beneath the single-year
 * headline, clearly framed as illustrative. Fully config-controlled so it can be
 * re-tuned or switched off here without touching the engine.
 */
export const multiYearBand = {
  enabled: true, // master on/off — flip to false to hide the band entirely
  multiplier: 4, // ×4 — full claimable window (Aaron confirmed 4 years claimable)
  spread: 0.15, // ±15% around the multiplied midpoint (wider than single-year ±10%
  // because the other years are genuinely unknown)
  roundTo: 100, // round band bounds to nearest £100 for a clean "£X,X00" look
} as const;

/**
 * Soft LOW-FIGURE NUDGE — a presentation steer, NOT a tax gate or a hard floor.
 * The single-year estimate is shown free before the customer pays anything, so
 * we never hide or block a low claim; we only add an honest, subordinate note
 * when the figure is low so we don't oversell a marginal claim. Fully tunable.
 */
export const lowFigureNudge = {
  enabled: true, // on/off for the soft nudge
  thresholdGBP: 300, // show the nudge when the single-year estimate is below this
  // which single-year bound triggers it. Widened to the union (not narrowed by
  // `as const`) so Aaron can switch it to any of the three without a type error.
  basis: "midpoint" as "low" | "midpoint" | "high",
} as const;

/**
 * Ceiling on any DEFAULTED expense rate. A policy limit, not a tax rule: 25% is
 * the highest trade-average we're willing to assume on a subbie's behalf when
 * they haven't told us their real expenses. It matches the signed-off pSEO
 * figures in config/trade-rates.ts, which already caps roofer/brickie/
 * groundworker at 0.25 — this constant stops the engine's own table (and any
 * caller-supplied `expenseRate`) from drifting above that agreed figure.
 *
 * Enforced in `calculateRefund` (lib/engine/calculator.ts), which clamps the
 * resolved default rate. It does NOT apply to a user-entered `annualExpenses`
 * figure: those are the subbie's real costs and are theirs to state.
 *
 * Direction of travel: a lower expense rate means higher profit => more tax due
 * => a SMALLER refund estimate. The cap can only ever under-promise.
 */
export const MAX_DEFAULT_EXPENSE_RATE = 0.25;

/**
 * Per-trade AVERAGE annual expenses as a fraction of total income. Used only
 * when the user doesn't enter their own expenses. Deliberately conservative
 * (lower expenses => lower refund estimate => we under-promise).
 *
 * Accountant-endorsed: ~20% is safe, and MAX_DEFAULT_EXPENSE_RATE (25%) is the
 * ceiling we assume on a subbie's behalf — anything above that is riskier and is
 * clamped by the engine. Every value below must stay at or under that ceiling —
 * lib/engine/calculator.test.ts fails the build otherwise.
 */
export const TRADE_EXPENSE_RATES: Record<string, number> = {
  plumber: 0.25,
  electrician: 0.22,
  roofer: 0.25,
  brickie: 0.25,
  groundworker: 0.25,
};

/** Fallback expense rate for any trade missing from the table above. */
export const DEFAULT_EXPENSE_RATE = 0.25;

/**
 * VAT registration threshold (£90,000, current since April 2024). This is a
 * FORM-LAYER gate, NOT used by the calculation engine: a subcontractor paid at
 * or above this is in VAT-registration territory and out of scope for the
 * estimator, so the calculator shows a "speak to us" state instead of a range.
 * Kept here so every statutory figure lives in one file. See the £90k gate in
 * components/Calculator.tsx.
 */
export const VAT_REGISTRATION_THRESHOLD = 90_000;
