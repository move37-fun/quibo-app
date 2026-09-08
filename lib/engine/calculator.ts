/**
 * CIS tax-refund calculation engine.
 *
 * Pure, framework-agnostic, dependency-free (other than the rates config).
 * Safe to run on the server (static generation) or the client (live calculator).
 *
 * It contains NO hard-coded tax figures — every number comes from
 * `config/tax-rates.ts`, the single source of truth.
 */

import {
  CIS_UNVERIFIED_RATE,
  CLASS4_NIC_BANDS,
  DEFAULT_CIS_RATE,
  DEFAULT_EXPENSE_RATE,
  DEFAULT_TAX_REGION,
  ESTIMATE_RANGE_SPREAD,
  incomeTaxBandsFor,
  lowFigureNudge,
  MAX_DEFAULT_EXPENSE_RATE,
  multiYearBand,
  PERSONAL_ALLOWANCE,
  type TaxBand,
  type TaxRegion,
  TRADE_EXPENSE_RATES,
} from "@/config/tax-rates";
import type { MultiYearBand, RefundEstimate, RefundInput } from "./types";

const DISCLAIMER = "Estimate — confirm before you file.";

/** Round to whole pounds. We never show pennies on an estimate. */
function roundPounds(value: number): number {
  return Math.round(value);
}

/** Round to the nearest `step` (e.g. nearest £100 for a clean band display). */
function roundToNearest(value: number, step: number): number {
  return Math.round(value / step) * step;
}

/** Clamp a number to be non-negative. */
function atLeastZero(value: number): number {
  return value > 0 ? value : 0;
}

/**
 * Apply a set of marginal bands to an amount.
 *
 * Bands are expressed against the amount passed in: each band charges its rate
 * on the slice of `amount` that falls between `band.from` and `band.to`.
 * Returns the total charge across all bands.
 */
export function applyBands(amount: number, bands: readonly TaxBand[]): number {
  const base = atLeastZero(amount);
  let total = 0;
  for (const band of bands) {
    if (base <= band.from) break; // nothing reaches this band
    const upper = band.to ?? Infinity;
    const slice = Math.min(base, upper) - band.from;
    if (slice > 0) total += slice * band.rate;
  }
  return total;
}

/**
 * Income tax on taxable income (profit AFTER the personal allowance).
 *
 * `region` selects the band table — Scotland's income tax is devolved. It is an
 * OPTIONAL trailing parameter defaulting to rest-of-UK so pre-existing callers keep
 * their previous behaviour, and it goes through `incomeTaxBandsFor` rather than
 * picking a table here, so the sign-off gate can't be bypassed.
 */
export function incomeTaxOn(
  taxableIncome: number,
  region: TaxRegion = DEFAULT_TAX_REGION,
): number {
  return applyBands(taxableIncome, incomeTaxBandsFor(region));
}

/**
 * Class 4 NIC on profit (bands are expressed against profit directly).
 *
 * Deliberately takes NO region: National Insurance is reserved UK-wide, so a
 * Scottish subbie pays the same rates on the same thresholds.
 */
export function class4NicOn(profit: number): number {
  return applyBands(profit, CLASS4_NIC_BANDS);
}

/** The default expense rate for a trade, falling back to the global default. */
export function expenseRateForTrade(trade: string): number {
  return TRADE_EXPENSE_RATES[trade] ?? DEFAULT_EXPENSE_RATE;
}

/**
 * Calculate the estimated CIS refund for a tradesperson.
 *
 *   profit  = total − expenses
 *   taxDue  = incomeTax(profit − personalAllowance) + class4NIC(profit)
 *   refund  = cisDeducted − taxDue
 *
 * Returns a RANGE (low/central/high) — never a single authoritative figure.
 *
 * @throws if `totalPaidBeforeDeductions` is not a finite, non-negative number.
 */
export function calculateRefund(input: RefundInput): RefundEstimate {
  const total = input.totalPaidBeforeDeductions;

  if (!Number.isFinite(total) || total < 0) {
    throw new Error(
      "totalPaidBeforeDeductions must be a finite, non-negative number",
    );
  }

  // --- Resolve optional inputs, tracking whether each was defaulted. ---
  // Materials are part of `total` but CIS is withheld on the LABOUR element
  // only, so the default CIS deduction is taken on (total − materials), not the
  // whole figure. Clamped to total so it can never push the labour base below 0.
  const materials = Math.min(Math.max(0, input.materials ?? 0), total);

  // CIS is withheld on the labour element only, so both the default and the cap
  // are taken against (total − materials).
  const labourBase = total - materials;

  const cisWasDefaulted =
    input.cisDeducted === undefined || input.cisDeducted === null;
  // When CIS is given explicitly it comes off a real statement, which already
  // excludes materials — so we don't re-subtract them in that branch. We clamp a
  // user-entered figure to [0, the unverified rate × the labour base]: registered
  // subbies are withheld DEFAULT_CIS_RATE, unverified CIS_UNVERIFIED_RATE, and
  // nothing above the unverified rate is plausible — an inflated entry would
  // otherwise inflate the refund. The cap reads the rate from tax-rates.ts rather
  // than repeating it as a literal, so it cannot drift from the figure the CIS
  // statement gate checks against.
  const cisDeducted = cisWasDefaulted
    ? labourBase * DEFAULT_CIS_RATE
    : Math.min(
        Math.max(0, input.cisDeducted as number),
        CIS_UNVERIFIED_RATE * labourBase,
      );

  const expensesWereDefaulted =
    input.annualExpenses === undefined || input.annualExpenses === null;
  // The trade expense % is LABOUR-ONLY (travel, phone, tools etc.): it covers
  // labour-side expenses and excludes materials, so the default is taken against
  // the labour base (total − materials), not the full total (Aaron, 2025/26). A
  // user-entered figure is used as-is.
  //
  // When defaulting, an explicit `expenseRate` (supplied by the pSEO calculator
  // from config/trade-rates.ts behind its sign-off gate) overrides the engine's
  // own per-trade table; otherwise we fall back to TRADE_EXPENSE_RATES. Either
  // way the rate is labour-only and applies to the labour base.
  //
  // Both sources are clamped to MAX_DEFAULT_EXPENSE_RATE — the ceiling on what
  // we'll assume on a subbie's behalf. One clamp here rather than one per source:
  // this is the single point where a defaulted rate is resolved, so nothing can
  // reach the maths above the ceiling. Only DEFAULTED rates are capped; the
  // user-entered `annualExpenses` branch below is untouched.
  const defaultRate = Math.min(
    input.expenseRate ?? expenseRateForTrade(input.trade),
    MAX_DEFAULT_EXPENSE_RATE,
  );
  const rawExpenses = expensesWereDefaulted
    ? labourBase * defaultRate
    : Math.max(0, input.annualExpenses as number);
  // Labour-side expenses can't exceed the labour element. Since materials
  // stopped being deducted (see below) there is no longer a second deduction to
  // leave room for, so this cap is now purely a plausibility bound: a labour-only
  // expenses figure above the labour element would over-claim.
  const expenses = Math.min(rawExpenses, labourBase);

  // --- Core maths. ---
  // MATERIALS ARE NOT A COST INPUT (Aaron, 2026-08-13, superseding his earlier
  // 2025/26 treatment). The materials figure on a CIS statement is not evidence
  // that a cost was incurred: in practice a contractor may show materials purely
  // so tax isn't stopped at source on that slice of the payment, and the CIS
  // voucher would not evidence the spend even if it were real — the builders'
  // merchant invoices and payments are the proof. So it must never reduce
  // profit. A subbie's actual materials spend reaches us through the expenses
  // figure instead, which is why the copy now asks for it separately.
  //
  // The input still earns its place, because the figure is load-bearing TWICE:
  //   - `labourBase = total − materials` sets the DEFAULT CIS deduction, since
  //     CIS is withheld on the labour element only; and
  //   - it is the base for the trade-average expense rate, which is labour-only.
  // And `total` stays INCLUSIVE of materials, because the materials element is
  // turnover (Aaron, same ruling, answering question 5).
  //
  // DIRECTION OF THE CHANGE, worth stating: removing this deduction RAISES
  // profit, raises tax due and therefore LOWERS the estimated refund for anyone
  // who enters a materials figure. That is the conservative direction and is not
  // a regression.
  const profit = atLeastZero(total - expenses);
  // Income tax is DEVOLVED: a Scottish taxpayer runs the same profit through a
  // different band table. Class 4 NIC and the personal allowance are reserved
  // UK-wide, so only this one line is region-aware.
  const region = input.region ?? DEFAULT_TAX_REGION;
  // Named rather than inlined into the `incomeTaxOn` call because it is also
  // reported on the breakdown: the result panel shows the allowance as its own
  // row, and deriving it a second time in the JSX would put a tax rule in the
  // view layer where it could drift from this one.
  const taxableIncome = atLeastZero(profit - PERSONAL_ALLOWANCE);
  const incomeTax = incomeTaxOn(taxableIncome, region);
  // NB: Class 4 NIC is charged on `profit`, NOT on `taxableIncome` — its bands
  // carry their own lower profits limit. Passing the post-allowance figure here
  // would deduct the allowance twice and under-state the NIC.
  const class4Nic = class4NicOn(profit);
  const taxDue = incomeTax + class4Nic;
  const refund = cisDeducted - taxDue;

  // --- Build the range around the central estimate. ---
  const centralRefund = atLeastZero(refund);
  const low = atLeastZero(centralRefund * (1 - ESTIMATE_RANGE_SPREAD));
  const high = atLeastZero(centralRefund * (1 + ESTIMATE_RANGE_SPREAD));

  return {
    low: roundPounds(low),
    central: roundPounds(centralRefund),
    high: roundPounds(high),
    breakdown: {
      totalPaidBeforeDeductions: roundPounds(total),
      materials: roundPounds(materials),
      expenses: roundPounds(expenses),
      profit: roundPounds(profit),
      region,
      personalAllowance: roundPounds(PERSONAL_ALLOWANCE),
      taxableIncome: roundPounds(taxableIncome),
      incomeTax: roundPounds(incomeTax),
      class4Nic: roundPounds(class4Nic),
      taxDue: roundPounds(taxDue),
      cisDeducted: roundPounds(cisDeducted),
      refund: roundPounds(refund),
    },
    noRefundDue: refund <= 0,
    expensesWereDefaulted,
    cisWasDefaulted,
    disclaimer: DISCLAIMER,
  };
}

/**
 * Derive the ILLUSTRATIVE multi-year band from an already-computed single-year
 * range. Does NOT recompute tax — it multiplies the single-year MIDPOINT (not low
 * and high separately, which would compound the range too wide) and applies a
 * wider spread. Returns null when disabled, or when the band rounds to £0 (no
 * single-year refund → nothing illustrative to show). See the `multiYearBand`
 * config in config/tax-rates.ts — every tunable value lives there.
 */
export function multiYearBandFor(
  singleYearLow: number,
  singleYearHigh: number,
): MultiYearBand | null {
  if (!multiYearBand.enabled) return null;

  const midpoint = (singleYearLow + singleYearHigh) / 2;
  const multipliedMidpoint = midpoint * multiYearBand.multiplier;
  const low = roundToNearest(
    atLeastZero(multipliedMidpoint * (1 - multiYearBand.spread)),
    multiYearBand.roundTo,
  );
  const high = roundToNearest(
    multipliedMidpoint * (1 + multiYearBand.spread),
    multiYearBand.roundTo,
  );

  if (high <= 0) return null; // no useful band to show

  return { low, high };
}

/**
 * Decide whether the soft low-figure nudge should show, given the already-computed
 * single-year range. A PRESENTATION steer only — never blocks or hides the figure.
 * Picks the bound named by `lowFigureNudge.basis` and compares it to the threshold.
 * See the `lowFigureNudge` config in config/tax-rates.ts — all values live there.
 */
export function shouldShowLowFigureNudge(
  singleYearLow: number,
  singleYearHigh: number,
): boolean {
  if (!lowFigureNudge.enabled) return false;

  const midpoint = (singleYearLow + singleYearHigh) / 2;
  const value =
    lowFigureNudge.basis === "low"
      ? singleYearLow
      : lowFigureNudge.basis === "high"
        ? singleYearHigh
        : midpoint;

  return value < lowFigureNudge.thresholdGBP;
}
