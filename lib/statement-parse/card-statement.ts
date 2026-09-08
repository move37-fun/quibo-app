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
import { isoDateToUtcDays } from "./protocol";
import type {
  CardBatchReconCode,
  CardBatchReconOutcome,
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

/**
 * Prove a CHAIN of card statements joins into one continuous run.
 *
 * Mirrors `reconcileBankBatch` (lib/statement-parse/bank-statement.ts) exactly:
 * gate every member first, order by period, then walk adjacent pairs checking
 * the balance join and the calendar join. The two checks are complementary,
 * not redundant — the same argument as the bank batch gate:
 *   - the BALANCE join catches a missing month that had transactions;
 *   - the CALENDAR join catches a missing month whose transactions happened to
 *     net to zero, where the balances would still line up regardless.
 *
 * ⚠️ ONE CARD, ONE CHAIN. This function must never be handed statements from two
 * different cards, and never a mix of families: joining one card's new balance to
 * another card's previous balance is meaningless arithmetic that can coincidentally
 * pass. Callers group before calling — see `assessBatchForGrouping`.
 */
export function reconcileCardBatch(
  statements: readonly ParsedCardStatement[],
): CardBatchReconOutcome {
  const issues: ReconIssue<CardBatchReconCode>[] = [];

  if (statements.length === 0) {
    return {
      status: "unreconciled",
      statements,
      issues: [
        {
          // `empty_chain`, deliberately not `empty_batch` — a batch may legitimately
          // hold zero card statements (a subbie may send only bank statements), but
          // a non-empty chain must still join end to end. See the comment on
          // `CardBatchReconCode` in types.ts.
          code: "empty_chain",
          detail: "there were no statements to reconcile",
          discrepancyPence: null,
        },
      ],
    };
  }

  // A chain cannot be more trustworthy than its members, so every statement
  // clears its own gate first.
  const reconciled: Reconciled<ParsedCardStatement>[] = [];
  for (const [index, statement] of statements.entries()) {
    const outcome = reconcileCardStatement(statement);
    if (outcome.status === "unreconciled") {
      issues.push({
        code: "statement_unreconciled",
        detail: `statement ${index + 1} did not reconcile (${outcome.issues
          .map((issue) => issue.code)
          .join(", ")})`,
        discrepancyPence: null,
      });
      continue;
    }
    reconciled.push(outcome.statement);
  }

  if (issues.length > 0) return { status: "unreconciled", statements, issues };

  // Period dates are what order the run; without them there is no chain to walk.
  const dated: {
    statement: Reconciled<ParsedCardStatement>;
    start: number;
    end: number;
    previous: number;
    next: number;
  }[] = [];

  for (const statement of reconciled) {
    if (statement.periodStart === null || statement.periodEnd === null) {
      issues.push({
        code: "missing_period",
        detail:
          "a statement did not show its period dates, so the chain cannot be put in order",
        discrepancyPence: null,
      });
      continue;
    }
    // Unreachable in practice: every statement here cleared the member gate,
    // which fails `missing_balances` when either balance is absent. Narrowed
    // rather than asserted so the chain walk below cannot skip a pair silently.
    if (
      statement.previousBalancePence === null ||
      statement.newBalancePence === null
    ) {
      issues.push({
        code: "statement_unreconciled",
        detail: "a statement reached the chain check without both balances",
        discrepancyPence: null,
      });
      continue;
    }

    dated.push({
      statement,
      start: isoDateToUtcDays(statement.periodStart),
      end: isoDateToUtcDays(statement.periodEnd),
      previous: statement.previousBalancePence,
      next: statement.newBalancePence,
    });
  }

  if (issues.length > 0) return { status: "unreconciled", statements, issues };

  dated.sort((a, b) => a.start - b.start);

  for (let index = 0; index < dated.length - 1; index += 1) {
    const current = dated[index];
    const next = dated[index + 1];

    if (current.next !== next.previous) {
      issues.push({
        code: "chain_break",
        detail: `statement ${index + 1}'s new balance is not statement ${
          index + 2
        }'s previous balance — a statement is missing between them, or one was misread`,
        discrepancyPence: next.previous - current.next,
      });
    }

    // 1 day apart is the normal join (a period ends the 5th, the next starts the
    // 6th). 0 is tolerated because some card issuers print the new period as
    // starting on the previous closing date. Anything else is a real gap or overlap.
    const gapDays = next.start - current.end;
    if (gapDays > 1) {
      issues.push({
        code: "period_gap",
        detail: `${gapDays - 1} day(s) between statement ${index + 1} and ${
          index + 2
        } are not covered by any statement`,
        discrepancyPence: null,
      });
    } else if (gapDays < 0) {
      issues.push({
        code: "period_overlap",
        detail: `statement ${index + 2} starts before statement ${
          index + 1
        } ends, so some purchases may be counted twice`,
        discrepancyPence: null,
      });
    }
  }

  if (issues.length > 0) return { status: "unreconciled", statements, issues };

  return {
    status: "reconciled",
    statements: dated.map((entry) => entry.statement),
    issues: [],
  };
}
