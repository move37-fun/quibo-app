/**
 * Build the reviewable line list from a batch's reconciled statements and its stored
 * proposal rows. PURE: no database, no network, no clock.
 *
 * ⚠️ IT DELIBERATELY DOES NOT RE-IMPLEMENT THE JOIN. `summarizeProposals` already owns
 * "which stored row wins for this merchant, and is it usable" — including the
 * latest-row-wins rule that makes an admin override work, and the drop-rather-than-
 * coerce rule for rows that cannot form an outcome. A second copy here would drift,
 * and what it would drift about is which category a subbie is asked to confirm. So the
 * proposals come from that function and this file only reshapes them for display.
 *
 * The one thing it adds is the OUT-OF-SCOPE money lines: a bank statement's money-in,
 * and a card statement's payments/credits. `groupCandidates` never sees either —
 * `candidateLinesFromBank` drops money-in before a line is even built, and
 * `candidateLinesFromCard` (correctly, per Aaron's ruling) emits nothing for a
 * payment or credit — so a view built from groups alone would silently lose every
 * credit on a bank statement AND every payment/credit on a card statement, which
 * reads as a parse that missed rows, in a screen whose whole job is showing that
 * nothing was missed. Both land in `incomeLines` under the SAME `{ kind: "income" }`
 * status — this is a visibility fix only, so nothing here changes what is CLAIMED:
 * a card payment or credit still produces no candidate line and never enters
 * `totalOutPence`/`proposedTotalPence`.
 */

import { summarizeProposals } from "@/lib/bank-statements/proposal-status";
import type { ProposalRecord } from "@/lib/bank-statements/proposal-store";
import { normalizeNarrative } from "@/lib/expense-categorize/merchant";
import type { MerchantGroup, Proposal } from "@/lib/expense-categorize/types";
import type { Pence } from "@/lib/statement-parse/money";
import type {
  ParsedBankStatement,
  ParsedCardStatement,
  Reconciled,
} from "@/lib/statement-parse/types";
import type {
  CategorizeReview,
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

/**
 * Whether two conclusions are the SAME DECISION, for the purpose of telling a
 * correction from a revert.
 *
 * Compares the kind, plus the category when proposed — and deliberately NOT
 * `confidence`, `reason` or `matched`. A human override always stores
 * `confidence: "high"` and its own reason prose, so including either would make every
 * revert look like a correction, which is the bug this exists to fix. What a reviewer
 * means by "put it back" is the CATEGORY, not the sentence explaining it.
 */
function sameConclusion(a: LineStatus, b: LineStatus | null): boolean {
  if (b === null) return false;
  if (a.kind !== b.kind) return false;
  if (a.kind === "proposed" && b.kind === "proposed") {
    return a.category === b.category;
  }
  return true;
}

export function buildCategorizeReview(input: {
  groups: readonly MerchantGroup[];
  proposalRows: readonly ProposalRecord[];
  /**
   * The reconciled statements from the BATCH'S BANK CHAIN ONLY — the source of
   * the money-in lines. `load.ts` extracts just `verdict.chains`' bank member
   * before calling this, and a card-only batch passes an empty array here.
   */
  statements: readonly Reconciled<ParsedBankStatement>[];
  /**
   * The reconciled statements from the BATCH'S CARD CHAIN, if any — the source of
   * the payment/credit lines. A card statement's `paymentOrCreditPence` (a bill
   * payment OR a merchant refund/credit) reaches NO other surface: it is not
   * spend, so `candidateLinesFromCard` correctly emits nothing for it, and unlike
   * a bank statement's money-in there was previously nowhere at all it showed up.
   * Rendered here as an out-of-scope `income` line for the SAME reason bank
   * money-in is — a same-statement refund (e.g. a purchase paid back in full) is
   * otherwise invisible, which is exactly the column the accountant's ruling
   * concerns. A bank-only batch passes an empty array here.
   */
  cardStatements?: readonly Reconciled<ParsedCardStatement>[];
  /**
   * Which file of the batch each statement came from, as an index into that batch's
   * file list, so a line can link back to its source document.
   *
   * Optional and unused by the tests, which pass no statements. Pass the SAME resolver
   * given to `candidateLinesForVerdict`: the spend lines are stamped there and the
   * money-in/payment-or-credit lines here, and two different resolvers would have a
   * line and its neighbour pointing at different files. Widened to accept EITHER
   * statement type since this builder now resolves both bank and card statements.
   */
  resolveSourceIndex?: (
    statement:
      | Reconciled<ParsedBankStatement>
      | Reconciled<ParsedCardStatement>,
  ) => number | null;
}): CategorizeReview {
  const {
    groups,
    proposalRows,
    statements,
    cardStatements,
    resolveSourceIndex,
  } = input;

  const summary = summarizeProposals(groups, proposalRows);
  const byKey = new Map<string, Proposal>(
    summary.proposals.map((p) => [p.group.merchantKey, p]),
  );

  // Newest row per merchant, for the "edited by a human" marker. Same
  // latest-wins ordering summarizeProposals applies, for the same reason.
  const newest = new Map<string, ProposalRecord>();
  for (const row of [...proposalRows].sort(
    (a, b) =>
      a.proposedAt.localeCompare(b.proposedAt) || (a.seq ?? 0) - (b.seq ?? 0),
  )) {
    newest.set(row.merchantKey, row);
  }

  // The MODEL's own conclusion, run through summarizeProposals a second time over just
  // its rows rather than reading `outcome`/`category` off the record directly. That
  // reuse is the point: `outcomeFor` drops a row whose stored category no longer exists
  // in this build (`capital_item`, deleted with the cash-basis decision) or whose
  // confidence band is unrecognised, so reading raw would offer a revert to a category
  // the rest of the pipeline would then silently discard.
  //
  // `proposedBy === null` IS the model — the column's documented resting state. Where
  // the model has been re-run, this is its LATEST opinion, not its first; that is the
  // one worth reverting to, and it is also what the customer would be asked today.
  const modelRows = proposalRows.filter((row) => row.proposedBy === null);
  const latestModelRows = new Map<string, ProposalRecord>();
  for (const row of [...modelRows].sort(
    (a, b) =>
      a.proposedAt.localeCompare(b.proposedAt) || (a.seq ?? 0) - (b.seq ?? 0),
  ))
    latestModelRows.set(row.merchantKey, row);
  const modelByKey = new Map<string, Proposal>(
    summarizeProposals(groups, modelRows).proposals.map((p) => [
      p.group.merchantKey,
      p,
    ]),
  );

  const reviewGroups: ReviewGroup[] = groups.map((group) => {
    const proposal = byKey.get(group.merchantKey);
    const status: LineStatus = proposal
      ? statusOf(proposal)
      : { kind: "not_categorised" };

    const modelProposal = modelByKey.get(group.merchantKey);
    const modelStatus = modelProposal ? statusOf(modelProposal) : null;
    const by = newest.get(group.merchantKey)?.proposedBy ?? null;

    return {
      merchantKey: group.merchantKey,
      exampleDescription: group.exampleDescription,
      totalPence: group.totalPence,
      status,
      modelStatus,
      modelProposalId: latestModelRows.get(group.merchantKey)?.id ?? null,
      provenance:
        by === null
          ? { kind: "model" }
          : sameConclusion(status, modelStatus)
            ? { kind: "restored", by }
            : { kind: "corrected", by },
      lines: group.lines.map((line) => ({
        date: line.date,
        description: line.description,
        amountPence: line.moneyOutPence,
        direction: "out" as const,
        merchantKey: group.merchantKey,
        status,
        // Stamped by `candidateLinesFromBank`/`candidateLinesFromCard` when the
        // caller passed a resolver; `?? null` because the field is optional
        // there and absent for every other caller.
        sourceFileIndex: line.sourceFileIndex ?? null,
      })),
    };
  });

  // Money in, in printed order across the batch. Grouped by nothing: a credit is not
  // spend, has no category, and must never be totalled with the money-out figures.
  const incomeLines: ReviewLine[] = [];
  for (const statement of statements) {
    // Income lines never pass through `candidateLinesFromBank`/`groupCandidates` —
    // the former drops money in before a line is built — so this is the one place
    // the resolver has to be called directly rather than read off an
    // already-stamped CandidateLine.
    const sourceFileIndex = resolveSourceIndex?.(statement) ?? null;
    for (const transaction of statement.transactions) {
      if (transaction.moneyInPence === null) continue;
      incomeLines.push({
        date: transaction.date,
        description: transaction.description,
        amountPence: transaction.moneyInPence,
        direction: "in",
        sourceFileIndex,
        // Null rather than the normalised key: nothing groups income, and giving it a
        // key would invite a join that must never happen.
        merchantKey: null,
        status: { kind: "income" },
      });
    }
  }
  // A card statement's payments/credits, under the SAME `income` status — the
  // visibility fix. `candidateLinesFromCard` never sees these (correctly, per
  // Aaron's ruling: a bill payment or merchant credit is never an expense), so
  // without this loop they reached no surface at all — not even as an
  // out-of-scope line a human reviewer could see, unlike a bank credit. This
  // does NOT change what is claimed: nothing here feeds `groupCandidates`,
  // `totalOutPence` or `proposedTotalPence`.
  for (const statement of cardStatements ?? []) {
    const sourceFileIndex = resolveSourceIndex?.(statement) ?? null;
    for (const transaction of statement.transactions) {
      if (transaction.paymentOrCreditPence === null) continue;
      incomeLines.push({
        date: transaction.date,
        description: transaction.description,
        amountPence: transaction.paymentOrCreditPence,
        direction: "in",
        sourceFileIndex,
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
export { normalizeNarrative };
