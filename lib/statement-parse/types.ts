/**
 * Domain types for statement parsing and the reconciliation gate.
 *
 * Three document families, three gates, one shared vocabulary:
 *   - a BANK statement reconciles on its running balance;
 *   - a CIS payment-and-deduction statement has no running balance, so it
 *     reconciles on the two arithmetic identities printed on its face;
 *   - a CREDIT-CARD statement reconciles on its own running balance too, but
 *     the identity is INVERTED relative to the bank one — see the warning on
 *     `ParsedCardTransaction`.
 *
 * Every money field is `Pence` (exact integer) — see money.ts for why nothing
 * here is a pounds-and-pence float.
 *
 * Pure types plus one brand helper. No runtime behaviour beyond the brand.
 */

import type { Pence } from "./money";

/**
 * A place the model could not read, and why.
 *
 * This is the load-bearing half of "flag, never invent". A model instructed to
 * produce a complete transaction list from a cropped photo faces two
 * contradictory instructions — be complete, and do not guess — and completeness
 * wins. Giving it a legitimate way to report a gap is what makes the
 * prohibition followable rather than aspirational.
 */
export interface UnreadableNote {
  /** Where on the document, in the model's own words, e.g. "row 14, money out". */
  where: string;
  /** Why it could not be read, e.g. "digit obscured by a fold". */
  reason: string;
}

/**
 * One transcribed transaction line.
 *
 * Money in and money out are SEPARATE and UNSIGNED, mirroring the two columns
 * printed on a UK statement. Asking a model for one signed figure invites it to
 * guess a sign convention, and this repo already carries that scar — see the
 * warning on `BankTransaction` in lib/bank-feed/types.ts: "PROVIDERS DISAGREE ON
 * THE SIGN… A field-for-field copy of a Plaid payload would flip every expense
 * on a tax return." The sign is derived in exactly one place, by us, downstream.
 *
 * Exactly one of the two is non-null; the validator rejects a line with both or
 * neither.
 */
export interface ParsedBankTransaction {
  /** ISO date (YYYY-MM-DD) as printed. Never inferred — an unprinted year is an UnreadableNote. */
  date: string;
  /** Narrative exactly as printed. */
  description: string;
  /** Money paid IN, unsigned, or null when this line is money out. */
  moneyInPence: Pence | null;
  /** Money paid OUT, unsigned, or null when this line is money in. */
  moneyOutPence: Pence | null;
  /** Printed post-transaction balance when the statement has one; absent on legacy parses. */
  runningBalancePence?: Pence | null;
}

/** One bank statement, transcribed. Nothing here is computed. */
export interface ParsedBankStatement {
  /** Validated GBP on new parses; legacy absence requires independent source proof. */
  statementCurrency?: "GBP";
  /** Account label as printed, e.g. "Current Account". */
  accountLabel: string | null;
  /** Last four digits of the account number, when printed. Never the full number. */
  accountNumberLast4: string | null;
  /** Statement period, ISO dates. Needed to order a batch — see reconcileBankBatch. */
  periodStart: string | null;
  periodEnd: string | null;
  /** Balance brought forward, signed (an overdrawn account opens negative). */
  openingBalancePence: Pence | null;
  /** Balance carried forward, signed. */
  closingBalancePence: Pence | null;
  transactions: ParsedBankTransaction[];
  unreadable: UnreadableNote[];
}

/**
 * One transcribed credit-card statement line.
 *
 * ⚠️ THE MONEY FIELDS ARE DELIBERATELY NOT NAMED `moneyIn` / `moneyOut`, AND
 * RENAMING THEM RE-OPENS A DEFECT THAT RECONCILES PERFECTLY.
 *
 * A bank statement's identity is `opening + moneyIn − moneyOut = closing`. A
 * card's is `previous + purchases − payments = new`. The two are INVERTED: on a
 * card, a purchase increases what is owed. Map a card's two printed columns onto
 * the bank field names and the arithmetic still closes — while recording every
 * material purchase as INCOME and the card bill payment as the EXPENSE. It would
 * earn the `Reconciled` brand, which exists to stop exactly that.
 *
 * Distinct names make the wrong reading a type error instead of a convention
 * somebody has to remember.
 */
export interface ParsedCardTransaction {
  /**
   * The PURCHASE date as printed — Aaron's ruling of 2026-09-04, thread "Two
   * quick ones — monthly pay, and credit cards". NEVER the posting date, and
   * never inferred: a line showing only a posting date goes in `unreadable`.
   */
  date: string;
  /** Narrative exactly as printed. */
  description: string;
  /** A purchase or charge. Increases what is owed. Unsigned, or null. */
  purchasePence: Pence | null;
  /**
   * A payment or refund. Reduces what is owed. Unsigned, or null.
   *
   * NEVER AN EXPENSE. Aaron: "The repayment of the credit card is just settling
   * the credit card liability." `candidateLinesFromCard` emits nothing for these.
   */
  paymentOrCreditPence: Pence | null;
}

/** One credit-card statement, transcribed. Nothing here is computed. */
export interface ParsedCardStatement {
  /** Card label as printed, e.g. "Barclaycard Platinum". */
  cardLabel: string | null;
  /** Statement period, ISO dates. Needed to order a chain — see reconcileCardBatch. */
  periodStart: string | null;
  periodEnd: string | null;
  /** Balance brought forward, as printed. */
  previousBalancePence: Pence | null;
  /** Balance carried forward, as printed. */
  newBalancePence: Pence | null;
  transactions: readonly ParsedCardTransaction[];
  unreadable: readonly UnreadableNote[];
}

/**
 * One CIS payment-and-deduction statement, transcribed.
 *
 * DATA MINIMISATION, deliberate: this carries NO identity fields — no
 * subcontractor UTR, National Insurance number, name or address — even though
 * they are printed on the document. We do not collect tax identifiers. Every
 * field named here is a field sent to a third-party model: a tax identifier is a
 * materially bigger disclosure than a payment figure, for no gain (UK GDPR Art.
 * 5(1)(c)). The prompt instructs the model not to transcribe them.
 *
 * All figures are VAT-EXCLUSIVE, as a CIS statement prints them.
 */
export interface ParsedCisStatement {
  /** The paying contractor's name — not the subcontractor's, so not our customer's PII. */
  contractorName: string | null;
  /** The contractor's PAYE employer reference, when printed. */
  employerRef: string | null;
  /** End of the tax month the payment falls in, ISO date. */
  periodEnd: string | null;
  /** Gross amount paid, excluding VAT. */
  grossPence: Pence | null;
  /** Cost of materials, excluding VAT. "0.00" when the statement shows none. */
  materialsPence: Pence | null;
  /** Printed non-CIS adjustment, signed; absent on older stored parses. */
  nonCisAdjustmentPence?: Pence;
  /** Amount liable to deduction, as printed (NOT derived here). */
  liablePence: Pence | null;
  /** Amount actually deducted, as printed. The authoritative figure — never overwritten. */
  deductedPence: Pence | null;
  /** Deduction rate as printed, in basis points (20% → 2000). */
  deductionRateBasisPoints: number | null;
  /** Printed net paid, exclusive of VAT. Optional for older stored parses. */
  netPaidPence?: Pence | null;
  /** Dated rows on a multi-payment income statement. Optional for older stored parses. */
  paymentRows?: readonly ParsedCisPaymentRow[];
  unreadable: UnreadableNote[];
}

export interface ParsedCisPaymentRow {
  date: string;
  grossPence: Pence;
  /** Printed non-CIS adjustment for this payment, signed. */
  nonCisAdjustmentPence?: Pence;
  deductedPence: Pence;
  netPence: Pence;
}

/* ────────────────────────── the reconciliation brand ────────────────────────── */

declare const reconciledBrand: unique symbol;

/**
 * A statement that PASSED its gate.
 *
 * The agreed rule is that unreconciled figures must never reach the categorise
 * or recompute steps. A brand makes that a COMPILE ERROR rather than a
 * convention someone has to remember: only the `reconcile*` functions in this
 * directory can produce a `Reconciled<T>`, so a downstream signature that asks
 * for one cannot be handed raw parse output.
 *
 * Same default-closed instinct as the fail-closed admin audit routes and the
 * `BANK_FEED_ENABLED` gate — make the unsafe path unrepresentable rather than
 * merely discouraged.
 */
export type Reconciled<T> = T & { readonly [reconciledBrand]: true };

/** Why a bank statement failed its own balance gate. */
export type BankReconCode =
  /** opening + money in − money out ≠ closing. Carries the signed discrepancy. */
  | "balance_mismatch"
  /** The model declared a gap. Fails even if the arithmetic happens to close. */
  | "declared_unreadable"
  /** No opening and/or closing balance printed — "cannot reconcile", not "failed". */
  | "missing_balances";

/** Why a batch of bank statements failed to chain into one continuous run. */
export type BatchReconCode =
  /** Nothing was supplied. Fails closed — an empty batch is not a reconciled year. */
  | "empty_batch"
  /** A member statement did not pass its own gate. */
  | "statement_unreconciled"
  /** A statement lacks the period dates needed to order and chain it. */
  | "missing_period"
  /** Adjacent statements' closing and opening balances do not match. */
  | "chain_break"
  /** Two statements cover overlapping days, so transactions may be double-counted. */
  | "period_overlap";

/** Why a CIS statement failed its deduction gate. */
export type CisReconCode =
  /** liable ≠ gross − materials − signed non-CIS adjustment. */
  | "liable_mismatch"
  /** deducted ≠ liable × rate, beyond the 1p rounding allowance. */
  | "deduction_mismatch"
  /** The printed rate is neither the registered nor the unverified CIS rate. */
  | "implausible_rate"
  /** Materials exceed the gross payment, so the liable amount cannot be right. */
  | "materials_exceed_gross"
  /** Printed net paid does not agree with gross paid less the deduction. */
  | "net_mismatch"
  /** Printed dated rows do not add up to the printed column totals. */
  | "row_total_mismatch"
  /** A dated row's printed net does not agree with its gross and deduction. */
  | "row_net_mismatch"
  /** A dated row's deduction does not match a permissible CIS rate. */
  | "row_deduction_mismatch"
  /** Dated rows span tax years or disagree with a printed period end. */
  | "period_mismatch"
  /** A figure the gate needs was not transcribed. */
  | "missing_figures"
  /** The model declared a gap. */
  | "declared_unreadable";

/** Why a credit-card statement failed its own balance gate. */
export type CardReconCode =
  /** previous + purchases − payments ≠ new. Carries the signed discrepancy. */
  | "balance_mismatch"
  /** The model declared a gap. Fails even if the arithmetic happens to close. */
  | "declared_unreadable"
  /** No previous and/or new balance printed — "cannot reconcile", not "failed". */
  | "missing_balances";

/** Why a chain of credit-card statements failed to join into one continuous run. */
export type CardBatchReconCode =
  /** Nothing was supplied. Fails closed — an empty chain is not a reconciled year.
   *  Named `empty_chain`, NOT `empty_batch`: a batch may legitimately hold zero
   *  card statements (a subbie may send only bank statements), but a non-empty
   *  card chain must still join end to end — the emptiness that fails closed
   *  belongs to the chain, not the batch. Keep this distinct from the bank
   *  family's own `empty_batch`. */
  | "empty_chain"
  /** A member statement did not pass its own gate. */
  | "statement_unreconciled"
  /** A statement lacks the period dates needed to order and chain it. */
  | "missing_period"
  /** One statement's new balance ≠ the next one's previous balance. */
  | "chain_break"
  /** Calendar days are missing between two statements — the missing-month case. */
  | "period_gap"
  /** Two statements cover overlapping days, so purchases may be double-counted. */
  | "period_overlap";

/** One reason a gate failed, with a human-readable detail and, where meaningful, the gap. */
export interface ReconIssue<Code extends string> {
  code: Code;
  /** Diagnostic text safe to show an operator. Never contains file contents. */
  detail: string;
  /**
   * Signed pence discrepancy, where this code carries one; null otherwise.
   *
   * Worth keeping rather than reducing to a boolean: the discrepancy is very
   * often the missing transaction's exact value, which is what lets an operator
   * find it. That is the argument for storing a failed parse instead of
   * discarding it.
   */
  discrepancyPence: Pence | null;
}

/**
 * The result of running a gate: either a branded, trustworthy statement, or the
 * original statement plus every reason it cannot be trusted.
 *
 * A discriminated union, so `status === "reconciled"` narrows to the branded
 * form and there is no way to read a `Reconciled<T>` off a failure.
 */
export type ReconOutcome<T, Code extends string> =
  | { status: "reconciled"; statement: Reconciled<T>; issues: readonly [] }
  | {
      status: "unreconciled";
      statement: T;
      issues: readonly ReconIssue<Code>[];
    };

/** Outcome of chaining a whole batch, carrying the statements in period order. */
export type BatchReconOutcome =
  | {
      status: "reconciled";
      statements: readonly Reconciled<ParsedBankStatement>[];
      issues: readonly [];
    }
  | {
      status: "unreconciled";
      statements: readonly ParsedBankStatement[];
      issues: readonly ReconIssue<BatchReconCode>[];
    };

/** Outcome of chaining a whole card-statement chain, carrying the statements in period order. */
export type CardBatchReconOutcome =
  | {
      status: "reconciled";
      statements: readonly Reconciled<ParsedCardStatement>[];
      issues: readonly [];
    }
  | {
      status: "unreconciled";
      statements: readonly ParsedCardStatement[];
      issues: readonly ReconIssue<CardBatchReconCode>[];
    };

/** Result of validating raw model output. Failure is a message, never a throw. */
export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };
