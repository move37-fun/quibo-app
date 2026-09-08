import type { TaxRegion } from "@/config/tax-rates";

/** Inputs to the refund calculation. Framework-agnostic plain data. */
export interface RefundInput {
  /** Total paid to the subcontractor before any CIS deduction (£). Required. */
  totalPaidBeforeDeductions: number;
  /** CIS tax actually withheld (£). Optional — defaults to DEFAULT_CIS_RATE × (total − materials). */
  cisDeducted?: number;
  /**
   * Materials cost included in `totalPaidBeforeDeductions` (£). Optional, default 0.
   * CIS is withheld on the LABOUR element only, so materials reduce the base the
   * default CIS deduction is calculated from. Ignored when `cisDeducted` is given
   * explicitly (a real statement figure already excludes materials).
   */
  materials?: number;
  /** Annual allowable expenses (£). Optional — defaults to the trade average. */
  annualExpenses?: number;
  /**
   * Override the trade-average expense RATE (fraction of total, e.g. 0.22) used
   * when `annualExpenses` is not given. Optional — when omitted the engine uses
   * `TRADE_EXPENSE_RATES[trade]` from tax-rates.ts as before. Lets a caller (the
   * pSEO calculator) source the default rate from `config/trade-rates.ts` behind
   * its sign-off gate without storing a second rate table in the engine. Ignored
   * when `annualExpenses` is provided. Still counts as a defaulted expense, so
   * `expensesWereDefaulted` stays true.
   *
   * Clamped to `MAX_DEFAULT_EXPENSE_RATE` — a caller cannot default a subbie to a
   * higher expense rate than the agreed ceiling, whatever it passes here.
   */
  expenseRate?: number;
  /**
   * Which income tax regime applies (`"scotland"` uses the devolved bands).
   * Optional — omitted means DEFAULT_TAX_REGION, i.e. rest-of-UK, so every call
   * site that predates the region question is unchanged.
   *
   * Affects INCOME TAX only. Class 4 NIC and the personal allowance are reserved
   * UK-wide and are computed identically whatever this says.
   */
  region?: TaxRegion;
  /** Trade id (e.g. "plumber"). Selects the default expense rate. */
  trade: string;
}

/** A single refund figure with the breakdown that produced it. */
export interface RefundBreakdown {
  /** Income on which everything is based (£). */
  totalPaidBeforeDeductions: number;
  /** Materials within the total (£). CIS is charged on (total − materials). */
  materials: number;
  /** Labour-side expenses used (entered or trade-average default); excludes materials (£). */
  expenses: number;
  /** total − labour-side expenses − materials (£). Never negative. */
  profit: number;
  /**
   * The income tax regime these figures were computed against. Echoed back (rather
   * than left implicit) so a stored or logged breakdown says which band table
   * produced `incomeTax` — otherwise an rUK and a Scottish result are
   * indistinguishable after the fact.
   */
  region: TaxRegion;
  /**
   * The personal allowance applied before income tax (£). Reserved UK-wide, so it
   * is the same figure whatever `region` says.
   *
   * Echoed back so a surface can SHOW the allowance instead of re-deriving it.
   * The result panel labelled `profit` "Taxable profit" and showed no allowance,
   * which read as though none had been given (James, 8 Sep 2026) — it had, inside
   * `incomeTax`. Exposing it here keeps the £12,570 in config/tax-rates.ts and out
   * of the JSX, so the two cannot drift.
   */
  personalAllowance: number;
  /**
   * Profit after the personal allowance — the figure income tax is actually
   * charged on (£). Never negative.
   *
   * ⚠️ NOT the base for Class 4 NIC: those bands are expressed against `profit`
   * directly and start at their own lower profits limit. The two happen to
   * coincide at 2025/26 rates because that limit equals the personal allowance;
   * they are separate figures and must not be collapsed into one.
   */
  taxableIncome: number;
  /** Income tax due on (profit − personal allowance) (£). */
  incomeTax: number;
  /** Class 4 NIC due on profit (£). */
  class4Nic: number;
  /** incomeTax + class4Nic (£). */
  taxDue: number;
  /** CIS tax withheld, used as the credit against taxDue (£). */
  cisDeducted: number;
  /** cisDeducted − taxDue. Can be negative (i.e. you owe, no refund). */
  refund: number;
}

/** The headline result: a RANGE, plus the central breakdown and metadata. */
export interface RefundEstimate {
  /** Conservative (low) end of the estimated refund (£, never negative). */
  low: number;
  /** Central estimate (£, never negative). */
  central: number;
  /** Optimistic (high) end of the estimated refund (£, never negative). */
  high: number;
  /** Full breakdown behind the central figure. */
  breakdown: RefundBreakdown;
  /** True if the maths says no refund is due (taxDue ≥ cisDeducted). */
  noRefundDue: boolean;
  /** Whether the expenses figure was the trade-average default or user-entered. */
  expensesWereDefaulted: boolean;
  /** Whether the CIS figure was defaulted from the standard rate. */
  cisWasDefaulted: boolean;
  /** Always present — the figures are estimates, not advice. */
  disclaimer: string;
}

/** Illustrative multi-year band (NOT a calculation — see multiYearBand config). */
export interface MultiYearBand {
  /** Lower bound of the illustrative multi-year total (£, never negative). */
  low: number;
  /** Upper bound of the illustrative multi-year total (£). */
  high: number;
}
