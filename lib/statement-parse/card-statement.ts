/**
 * The credit-card document family: prompt, validation, and the identity gate.
 *
 * The THIRD family, after bank and CIS. It exists as its own module rather than
 * an option on the bank parser because the arithmetic identity is INVERTED — see
 * the warning on `ParsedCardTransaction`.
 *
 * Aaron's ruling of 2026-09-04 is what makes this family necessary at all:
 * "we need to take them from the transactions on the credit card statement."
 */
import { formatPence, sumPence } from "./money";
import type {
  CardReconCode,
  ParsedCardStatement,
  Reconciled,
  ReconIssue,
  ReconOutcome,
} from "./types";

/**
 * Prove a card statement against the identity printed on its face:
 *
 *   previous balance + purchases and charges − payments and credits = new balance
 *
 * NO SLACK. The 1p allowance on the CIS deduction identity is specific to a rate
 * computation and has no analogue here — this is pure addition over printed
 * figures, exactly like the bank gate.
 *
 * A declared `unreadable` entry fails the gate EVEN IF the sums close. If the
 * model told us it could not read a line and the arithmetic still balances, it
 * absorbed that line somewhere — a silent, self-consistent error, which is worse
 * than an open mismatch.
 */
export function reconcileCardStatement(
  statement: ParsedCardStatement,
): ReconOutcome<ParsedCardStatement, CardReconCode> {
  const issues: ReconIssue<CardReconCode>[] = [];

  if (statement.unreadable.length > 0) {
    issues.push({
      code: "declared_unreadable",
      detail: `the model reported ${statement.unreadable.length} place(s) it could not read, so lines may be missing`,
      discrepancyPence: null,
    });
  }

  const previous = statement.previousBalancePence;
  const next = statement.newBalancePence;

  if (previous === null || next === null) {
    // Distinct from a mismatch on purpose: a photo of a middle page is a
    // user-side problem with a different remedy (ask for the full statement),
    // not a sign the model got anything wrong.
    issues.push({
      code: "missing_balances",
      detail:
        "the statement did not show both a previous and a new balance, so it cannot be reconciled",
      discrepancyPence: null,
    });
  } else {
    const purchases = sumPence(
      statement.transactions.map((line) => line.purchasePence ?? 0),
    );
    const payments = sumPence(
      statement.transactions.map((line) => line.paymentOrCreditPence ?? 0),
    );
    // Purchases ADD to what is owed and payments SUBTRACT — the opposite of the
    // bank identity. Getting this the wrong way round still closes for some
    // inputs, which is why there is a test dedicated to the inverted case.
    const expected = previous + purchases - payments;
    const discrepancy = next - expected;

    if (discrepancy !== 0) {
      issues.push({
        code: "balance_mismatch",
        detail: `the transcribed lines do not account for the balance movement: the printed new balance is ${formatPence(
          next,
        )} but the lines give ${formatPence(expected)}`,
        discrepancyPence: discrepancy,
      });
    }
  }

  if (issues.length > 0) return { status: "unreconciled", statement, issues };

  // The ONE place a Reconciled<ParsedCardStatement> is minted. The brand carries
  // no runtime data, so this cast is the mechanism by which downstream steps can
  // demand a gated statement and be unable to receive an ungated one.
  return {
    status: "reconciled",
    statement: statement as Reconciled<ParsedCardStatement>,
    issues: [],
  };
}
