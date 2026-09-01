/**
 * Build the reviewable line list from a batch's reconciled statements and its stored
 * proposal rows. PURE: no database, no network, no clock.
 *
 * ⚠️ IT DELIBERATELY DOES NOT RE-IMPLEMENT THE JOIN. `summariseProposals` already owns
 * "which stored row wins for this merchant, and is it usable" — including the
 * latest-row-wins rule that makes an admin override work, and the drop-rather-than-
 * coerce rule for rows that cannot form an outcome. A second copy here would drift,
 * and what it would drift about is which category a subbie is asked to confirm. So the
 * proposals come from that function and this file only reshapes them for display.
 *
 * The one thing it adds is the MONEY-IN lines. `groupMoneyOut` skips them by design, so
 * a view built from groups alone silently loses every credit on the statement — which
 * reads as a parse that missed rows, in a screen whose whole job is showing that
 * nothing was missed.
 */

import { summariseProposals } from "@/lib/bank-statements/proposal-status";
import type { ProposalRecord } from "@/lib/bank-statements/proposal-store";
import { normaliseNarrative } from "@/lib/expense-categorise/merchant";
import type { MerchantGroup, Proposal } from "@/lib/expense-categorise/types";
import type { Pence } from "@/lib/statement-parse/money";
import type {
  ParsedBankStatement,
  Reconciled,
} from "@/lib/statement-parse/types";
import type {
  CategoriseReview,
  LineStatus,
  ReviewGroup,
  ReviewLine,
} from "./types";

const sum = (values: readonly Pence[]): Pence =>
  values.reduce((total, value) => total + value, 0);

/** A proposal's outcome, reshaped into the display union. */
function statusOf(proposal: Proposal): LineStatus {
  const outcome = proposal.outcome;
  switch (outcome.kind) {
    case "proposed":
      return {
        kind: "proposed",
        category: outcome.category,
        confidence: outcome.confidence,
        reason: outcome.reason,
      };
    case "personal":
      return {
        kind: "personal",
        confidence: outcome.confidence,
        reason: outcome.reason,
      };
    case "unplaceable":
      return { kind: "unplaceable", reason: outcome.reason };
    case "never_allowable":
      return { kind: "never_allowable", matched: outcome.matched };
    default: {
      // Exhaustiveness: a new outcome kind must be given a display state here
      // rather than silently rendering as uncategorised, which would read as
      // "nobody looked at this" when in fact something was concluded.
      const never: never = outcome;
      return never;
    }
  }
}

export function buildCategoriseReview(input: {
  groups: readonly MerchantGroup[];
  proposalRows: readonly ProposalRecord[];
  /** Every reconciled statement in the batch — the source of the money-in lines. */
  statements: readonly Reconciled<ParsedBankStatement>[];
}): CategoriseReview {
  const { groups, proposalRows, statements } = input;

  const summary = summariseProposals(groups, proposalRows);
  const byKey = new Map<string, Proposal>(
    summary.proposals.map((p) => [p.group.merchantKey, p]),
  );

  // Newest row per merchant, for the "edited by a human" marker. Same
  // latest-wins ordering summariseProposals applies, for the same reason.
  const newest = new Map<string, ProposalRecord>();
  for (const row of [...proposalRows].sort((a, b) =>
    a.proposedAt.localeCompare(b.proposedAt),
  )) {
    newest.set(row.merchantKey, row);
  }

  const reviewGroups: ReviewGroup[] = groups.map((group) => {
    const proposal = byKey.get(group.merchantKey);
    const status: LineStatus = proposal
      ? statusOf(proposal)
      : { kind: "not_categorised" };

    return {
      merchantKey: group.merchantKey,
      exampleDescription: group.exampleDescription,
      totalPence: group.totalPence,
      status,
      overriddenBy: newest.get(group.merchantKey)?.proposedBy ?? null,
      lines: group.lines.map((line) => ({
        date: line.date,
        description: line.description,
        amountPence: line.moneyOutPence,
        direction: "out" as const,
        merchantKey: group.merchantKey,
        status,
      })),
    };
  });

  // Money in, in printed order across the batch. Grouped by nothing: a credit is not
  // spend, has no category, and must never be totalled with the money-out figures.
  const incomeLines: ReviewLine[] = [];
  for (const statement of statements) {
    for (const transaction of statement.transactions) {
      if (transaction.moneyInPence === null) continue;
      incomeLines.push({
        date: transaction.date,
        description: transaction.description,
        amountPence: transaction.moneyInPence,
        direction: "in",
        // Null rather than the normalised key: nothing groups income, and giving it a
        // key would invite a join that must never happen.
        merchantKey: null,
        status: { kind: "income" },
      });
    }
  }

  const lines = reviewGroups.flatMap((group) => group.lines);

  return {
    groups: reviewGroups,
    incomeLines,
    lines,
    totalOutPence: sum(reviewGroups.map((g) => g.totalPence)),
    proposedTotalPence: sum(
      reviewGroups
        .filter((g) => g.status.kind === "proposed")
        .map((g) => g.totalPence),
    ),
    attempted: summary.attempted,
  };
}

/**
 * The merchant key a raw narrative would group under.
 *
 * Re-exported so a caller validating an override against a batch uses the SAME
 * derivation the grouping used, rather than trusting a key from a request body.
 */
export { normaliseNarrative };
