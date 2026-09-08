/**
 * Load one batch's reviewable line list.
 *
 * Keyed on a BATCH id rather than a lead id, which is the one way this differs from
 * `loadCaseProposals`. That function deliberately takes a lead's NEWEST batch only,
 * because a customer is answering questions about the batch that will become their
 * return. A reviewer needs the opposite: any batch, including a superseded one, since
 * "why does this old batch look wrong" is exactly the question being asked.
 *
 * Every read failure is `unavailable`, never an empty review — the same rule
 * `loadCaseProposals` follows, for the same reason. An empty table rendered after a
 * failed read says "this batch has no transactions", which about a statement someone
 * uploaded is a lie, and a convincing one.
 */

import "server-only";
import {
  assessBatchForGrouping,
  summariseParsedFiles,
} from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { getProposalsForBatch } from "@/lib/bank-statements/proposal-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { candidateLinesForVerdict } from "@/lib/expense-categorise/candidate-lines";
import { groupCandidates } from "@/lib/expense-categorise/merchant";
import type {
  ParsedBankStatement,
  ParsedCardStatement,
  Reconciled,
} from "@/lib/statement-parse/types";
import { buildCategoriseReview } from "./build";
import type { CategoriseReview } from "./types";

export type BatchReview =
  | { kind: "ready"; review: CategoriseReview }
  /**
   * The batch exists but is not yet groupable — a file unparsed, a file that failed
   * to reconcile, or a batch that does not chain. Carries the reason so the screen
   * can say WHICH, rather than a generic "not ready" that leaves an admin guessing
   * whether to re-parse, re-upload or wait.
   */
  | { kind: "awaiting_processing"; reason: string }
  | { kind: "unavailable" };

/** Human wording for a not-ready verdict. Mirrors the categorise route's codes. */
function reasonFor(kind: string, detail?: string): string {
  switch (kind) {
    case "incomplete":
      return "Not every file in this batch has parsed and reconciled yet.";
    case "unchained":
      return detail === "period_unreadable"
        ? "The statement's period dates could not be read, so nothing proves it covers the year."
        : "The statements do not join up — a month is missing, or one is here twice.";
    default:
      return "This batch is not ready to group yet.";
  }
}

export async function loadBatchReview(batchId: string): Promise<BatchReview> {
  const store = getBankStatementStore();

  const batch = await store.getBatch(batchId);
  if (batch === null) return { kind: "unavailable" };

  const parsedRows = await getParsedStatementsForBatch(batchId);
  if (parsedRows === null) return { kind: "unavailable" };

  // The batch's own file list is the authoritative "how many files SHOULD exist" — a
  // file nobody has attempted to parse has no rows at all, and judging completeness
  // from rows alone would quietly ignore it.
  const filePaths = batch.files.map((file) => file.path ?? null);
  const statuses = summariseParsedFiles(filePaths, parsedRows);
  const verdict = assessBatchForGrouping(statuses);
  if (verdict.kind !== "ready") {
    return {
      kind: "awaiting_processing",
      reason: reasonFor(
        verdict.kind,
        "reason" in verdict ? String(verdict.reason) : undefined,
      ),
    };
  }

  // Which file of the batch each reconciled statement came from, so a reviewed line
  // can link back to its source document.
  //
  // BY INDEX, and that is sound rather than lucky: `summariseParsedFiles` documents
  // its result as index-aligned with `filePaths`, and its `no_file` kind exists
  // precisely to preserve that alignment instead of dropping a pathless file and
  // shifting everything after it. Keyed on the statement OBJECT because
  // `reconcileBankBatch` re-sorts by period start — the order changes, the references
  // do not, so identity survives where a position would not.
  //
  // Deliberately not keyed on (account, period): two statements with an unreadable
  // period both key as null, which is the exact case `period_unreadable` exists for.
  //
  // The INDEX is what is carried, not the path it was found at, so the review model
  // stays free of storage paths and a customer-facing surface can address the same
  // document through its own route (see `ReviewLine.sourceFileIndex`). A file the
  // batch lists with no path is skipped rather than mapped to its position: its index
  // would address a document that cannot be opened.
  const indexByStatement = new Map<
    Reconciled<ParsedBankStatement> | Reconciled<ParsedCardStatement>,
    number
  >();
  statuses.forEach((status, index) => {
    if (status.kind === "reconciled" && filePaths[index]) {
      indexByStatement.set(status.statement, index);
    }
  });

  // ONE resolver for every constructor below (both `candidateLinesForVerdict`'s
  // per-family lines, and the money-in lines built directly from the bank chain).
  // Two would let a money-out line and the money-in line beside it point at
  // different files.
  const resolveSourceIndex = (
    statement:
      | Reconciled<ParsedBankStatement>
      | Reconciled<ParsedCardStatement>,
  ) => indexByStatement.get(statement) ?? null;

  const groups = groupCandidates(
    candidateLinesForVerdict(verdict, resolveSourceIndex),
  );

  // Money-in has no analogue on a credit-card statement, so it can only ever come
  // from the BANK chain. A batch with no bank statements at all (card-only) simply
  // contributes none.
  const bankStatements =
    verdict.chains.find((chain) => chain.source === "bank")?.statements ?? [];
  // A card statement's own OUT-OF-SCOPE column: payments/credits, not spend, but
  // (unlike bank money-in before this fix) previously invisible on this screen
  // altogether. A batch with no card statements simply contributes none.
  const cardStatements =
    verdict.chains.find((chain) => chain.source === "credit_card")
      ?.statements ?? [];

  const proposalRows = await getProposalsForBatch(batchId);
  if (proposalRows === null) return { kind: "unavailable" };

  return {
    kind: "ready",
    review: buildCategoriseReview({
      groups,
      proposalRows,
      resolveSourceIndex,
      // The reconciled BANK statements are the source of the money-in lines —
      // `groupCandidates` has already discarded every spend line by this point.
      statements: bankStatements,
      // The reconciled CARD statements are the source of the payment/credit
      // lines — see buildCategoriseReview's own doc for why these must render
      // as `income` lines without ever becoming claimable spend.
      cardStatements,
    }),
  };
}
