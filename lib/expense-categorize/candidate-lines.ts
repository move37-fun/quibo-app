import type { UsableBankStatement } from "@/lib/bank-statements/running-balance-usable";
/**
 * Normalise a reconciled statement into the spend lines that may be categorised.
 *
 * THIS IS WHERE THE TWO DOCUMENT FAMILIES CONVERGE, AND IT IS DELIBERATELY AFTER
 * BOTH GATES. Before reconciliation the families cannot be mixed: their arithmetic
 * identities are inverted (see `ParsedCardTransaction`). After it, a card purchase
 * and a bank money-out line are the same fact — money the trade spent, on a date,
 * with a narrative — so one grouping and one classification path serves both.
 *
 * Each constructor takes a `Reconciled<T>`, which is what keeps an unreconciled
 * figure out of the expense set: the brand can only come from a `reconcile*`
 * function, so there is no path from a failed gate to a candidate line.
 */

import type { BatchGroupingVerdict } from "@/lib/bank-statements/parsed-status";
import type {
  ParsedCardStatement,
  Reconciled,
} from "@/lib/statement-parse/types";
import type { CandidateLine } from "./types";

export function candidateLinesFromBank(
  statement: UsableBankStatement,
  sourceFileIndex: number | null = null,
): readonly CandidateLine[] {
  const lines: CandidateLine[] = [];
  for (const transaction of statement.transactions) {
    // Money IN is income, not spend. Skipped here rather than in the grouping
    // loop so each family states its own rule about which column is a cost.
    if (transaction.moneyOutPence === null) continue;
    lines.push({
      date: transaction.date,
      description: transaction.description,
      moneyOutPence: transaction.moneyOutPence,
      sourceFileIndex,
    });
  }
  return lines;
}

export function candidateLinesFromCard(
  statement: Reconciled<ParsedCardStatement>,
  sourceFileIndex: number | null = null,
): readonly CandidateLine[] {
  const lines: CandidateLine[] = [];
  for (const transaction of statement.transactions) {
    // ⚠️ AARON'S RULING, ENFORCED BY CONSTRUCTION: a payment or credit produces
    // NO candidate line, so a card bill payment cannot become an expense. There
    // is no rule to remember and no flag to forget.
    if (transaction.purchasePence === null) continue;
    lines.push({
      // The PURCHASE date. Aaron, 2026-09-04: card spend is dated at the card
      // purchase — this deliberately departs from the cash basis's usual "when
      // paid", because a purchase settled the following month still belongs to
      // the tax year it was made in.
      date: transaction.date,
      description: transaction.description,
      moneyOutPence: transaction.purchasePence,
      sourceFileIndex,
    });
  }
  return lines;
}

/**
 * Walk every chain in a `"ready"` verdict and normalise it into candidate lines,
 * dispatching to the right constructor per chain's own family.
 *
 * The one place a caller needs to know both families exist at once: everywhere
 * else, a bank statement and a card statement are handled by their own single-
 * family constructor above. `resolveSourceIndex` is threaded through unchanged
 * to whichever constructor a chain's statements belong to.
 */
export function candidateLinesForVerdict(
  verdict: Extract<BatchGroupingVerdict, { kind: "ready" }>,
  /**
   * Optional: which file of the batch each statement came from, as an INDEX
   * into that batch's file list. Called once per statement and handed
   * straight to whichever constructor (`candidateLinesFromBank` or
   * `candidateLinesFromCard`) that statement's chain belongs to.
   *
   * A RESOLVER RATHER THAN A FIELD ON THE STATEMENT, for both families —
   * neither `ParsedBankStatement` nor `ParsedCardStatement` carries file
   * identity, and both are what gets stored, so the caller that happens to
   * know the ordering (from `summarizeParsedFiles`, which is index-aligned
   * with the batch's own file list) passes it in, and callers that do not
   * are unaffected.
   */
  resolveSourceIndex?: (
    statement: UsableBankStatement | Reconciled<ParsedCardStatement>,
  ) => number | null,
): readonly CandidateLine[] {
  const lines: CandidateLine[] = [];
  for (const chain of verdict.chains) {
    if (chain.source === "bank") {
      for (const statement of chain.statements) {
        lines.push(
          ...candidateLinesFromBank(
            statement,
            resolveSourceIndex?.(statement) ?? null,
          ),
        );
      }
    } else {
      for (const statement of chain.statements) {
        lines.push(
          ...candidateLinesFromCard(
            statement,
            resolveSourceIndex?.(statement) ?? null,
          ),
        );
      }
    }
  }
  return lines;
}
