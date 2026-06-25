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
 * Width of the estimate range, as a fraction either side of the central
 * estimate. 0.1 => we show [central − 10%, central + 10%]. This is a crude
 * band for "we are not certain; here is a sensible range".
 */
export const ESTIMATE_RANGE_SPREAD = 0.1;

/**
 * Per-trade AVERAGE annual expenses as a fraction of total income. Used only
 * when the user doesn't enter their own expenses. Deliberately conservative
 * (lower expenses => lower refund estimate => we under-promise).
 *
 * Accountant-endorsed: ~20% is safe, up to 30% is acceptable, 30%+ is riskier.
 * The per-trade values below sit inside that band.
 */
export const TRADE_EXPENSE_RATES: Record<string, number> = {
  plumber: 0.25,
  electrician: 0.22,
  roofer: 0.3,
  brickie: 0.28,
  groundworker: 0.32,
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
