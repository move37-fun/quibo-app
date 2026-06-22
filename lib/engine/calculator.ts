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
  PERSONAL_ALLOWANCE,
  TRADE_EXPENSE_RATES,
  type TaxBand,
} from "@/config/tax-rates";
import type { RefundEstimate, RefundInput } from "./types";

const DISCLAIMER = "Estimate — confirm before you file.";

/** Round to whole pounds. We never show pennies on an estimate. */
function roundPounds(value: number): number {
  return Math.round(value);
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
  const cisWasDefaulted =
    input.cisDeducted === undefined || input.cisDeducted === null;
  const cisDeducted = cisWasDefaulted
    ? total * DEFAULT_CIS_RATE
    : Math.max(0, input.cisDeducted as number);

  const expensesWereDefaulted =
    input.annualExpenses === undefined || input.annualExpenses === null;
  const rawExpenses = expensesWereDefaulted
    ? total * expenseRateForTrade(input.trade)
    : Math.max(0, input.annualExpenses as number);
  // Expenses can't exceed income for the purposes of this estimate.
  const expenses = Math.min(rawExpenses, total);

  // --- Core maths. ---
  const profit = atLeastZero(total - expenses);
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
