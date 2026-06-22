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
 *  ⚠️ ============================================================================
 *  ⚠️  PLACEHOLDERS — PENDING AARON'S SIGN-OFF
 *  ⚠️ ============================================================================
 *  ⚠️
 *  ⚠️  The values below are TODO defaults. They are *not* authoritative.
 *  ⚠️
 *  ⚠️  - The income-tax bands / NIC thresholds reflect commonly-cited UK
 *  ⚠️    2024/25 figures but MUST be confirmed against HMRC before we publish
 *  ⚠️    any number to a real tradesperson.
 *  ⚠️  - The per-trade AVERAGE EXPENSE percentages are guesses chosen to be
 *  ⚠️    deliberately conservative. Aaron (accountant) must set the real,
 *  ⚠️    accountant-approved figures. Do NOT invent authoritative numbers.
 *  ⚠️  - The estimate spread (range width) is a placeholder rule.
 *  ⚠️
 *  ⚠️  Until sign-off, every number rendered to a user is an ESTIMATE and the
 *  ⚠️  UI must say so ("Estimate — confirm before you file.").
 *  ⚠️ ============================================================================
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

/** The tax year these figures are claimed to represent. Display-only. */
// TODO(aaron): confirm which tax year we are basing estimates on.
export const TAX_YEAR = "2024/25 (PLACEHOLDER — pending sign-off)";

/**
 * Personal allowance — the slice of profit taxed at 0% before income tax bands
 * apply. (Note: in reality this tapers away above £100k of income; the engine
 * treats it as flat because our users are well below that threshold.)
 */
// TODO(aaron): confirm personal allowance figure.
export const PERSONAL_ALLOWANCE = 12_570;

/**
 * Income tax bands, expressed against TAXABLE INCOME (i.e. profit *after* the
 * personal allowance has been removed). `from` therefore starts at 0.
 */
// TODO(aaron): confirm bands and rates.
export const INCOME_TAX_BANDS: readonly TaxBand[] = [
  { from: 0, to: 37_700, rate: 0.2 }, // Basic rate
  { from: 37_700, to: 112_570, rate: 0.4 }, // Higher rate (£50,270 − £12,570 PA)
  { from: 112_570, to: null, rate: 0.45 }, // Additional rate
] as const;

/**
 * Class 4 National Insurance — charged on PROFIT (not on taxable income).
 * Bands are expressed against profit directly, so the first band starts at the
 * lower profits limit.
 */
// TODO(aaron): confirm Class 4 NIC thresholds and rates.
export const CLASS4_NIC_BANDS: readonly TaxBand[] = [
  { from: 12_570, to: 50_270, rate: 0.06 }, // Main rate (lower → upper profits limit)
  { from: 50_270, to: null, rate: 0.02 }, // Above upper profits limit
] as const;

/**
 * Default CIS deduction rate. Contractors typically withhold 20% from a
 * registered subcontractor's labour (30% if unverified). We default to the
 * registered rate; the user can override the actual amount deducted.
 */
// TODO(aaron): confirm default CIS rate and whether to expose the 30% case.
export const DEFAULT_CIS_RATE = 0.2;

/**
 * Width of the estimate range, as a fraction either side of the central
 * estimate. 0.1 => we show [central − 10%, central + 10%]. This is a crude
 * placeholder for "we are not certain; here is a sensible band".
 */
// TODO(aaron): replace with an accountant-defined confidence rule.
export const ESTIMATE_RANGE_SPREAD = 0.1;

/**
 * Per-trade AVERAGE annual expenses as a fraction of total income. Used only
 * when the user doesn't enter their own expenses. Deliberately conservative
 * (lower expenses => lower refund estimate => we under-promise).
 */
// TODO(aaron): set real, accountant-approved per-trade expense averages.
export const TRADE_EXPENSE_RATES: Record<string, number> = {
  plumber: 0.25,
  electrician: 0.22,
  roofer: 0.3,
  brickie: 0.28,
  groundworker: 0.32,
};

/** Fallback expense rate for any trade missing from the table above. */
// TODO(aaron): confirm a sensible default expense rate.
export const DEFAULT_EXPENSE_RATE = 0.25;
