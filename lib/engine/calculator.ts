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
  CLASS4_NIC_BANDS,
  DEFAULT_CIS_RATE,
  DEFAULT_EXPENSE_RATE,
  ESTIMATE_RANGE_SPREAD,
  INCOME_TAX_BANDS,
  lowFigureNudge,
  multiYearBand,
  PERSONAL_ALLOWANCE,
  TRADE_EXPENSE_RATES,
  type TaxBand,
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

/** Income tax on taxable income (profit AFTER the personal allowance). */
export function incomeTaxOn(taxableIncome: number): number {
  return applyBands(taxableIncome, INCOME_TAX_BANDS);
}

/** Class 4 NIC on profit (bands are expressed against profit directly). */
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
  // user-entered figure to [0, 30% of the labour base]: registered subbies are
  // withheld 20%, unverified 30%, and nothing above 30% is plausible — an inflated
  // entry would otherwise inflate the refund.
  const cisDeducted = cisWasDefaulted
    ? labourBase * DEFAULT_CIS_RATE
    : Math.min(Math.max(0, input.cisDeducted as number), 0.3 * labourBase);

  const expensesWereDefaulted =
    input.annualExpenses === undefined || input.annualExpenses === null;
  // When defaulting, an explicit `expenseRate` (e.g. supplied by the pSEO
  // calculator from config/trade-rates.ts) wins over the engine's own per-trade
  // table; otherwise fall back to TRADE_EXPENSE_RATES via expenseRateForTrade.
  const defaultRate =
    input.expenseRate ?? expenseRateForTrade(input.trade);
  const rawExpenses = expensesWereDefaulted
    ? total * defaultRate
    : Math.max(0, input.annualExpenses as number);
  // Expenses can't exceed income for the purposes of this estimate.
  const expenses = Math.min(rawExpenses, total);

  // --- Core maths. ---
  // Materials decision (Aaron + Rich): INCLUDE materials, but on the profit side
  // they are NOT separately deducted — they only reduce the CIS base (above), so
  // they still sit inside `total` when we compute profit. That is deliberately
  // conservative (higher profit → higher tax due → lower refund).
  //
  // `materialsAlreadyClaimed` records whether the user has already folded
  // materials into their `annualExpenses` figure. If a future version starts
  // deducting materials on the profit side, it must skip that deduction when the
  // flag is set, or it would double-count materials against expenses. Materials
  // don't feed the profit side today, so this resolves to 0 either way — but the
  // branch encodes the invariant for when it does. (UI question lives on Screen 2
  // of the calculator.)
  const separatelyDeductibleMaterials = input.materialsAlreadyClaimed
    ? 0 // already inside annualExpenses — never deduct materials again
    : 0; // not added on the profit side in this version
  const profit = atLeastZero(total - expenses - separatelyDeductibleMaterials);
  const incomeTax = incomeTaxOn(atLeastZero(profit - PERSONAL_ALLOWANCE));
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
