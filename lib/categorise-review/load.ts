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
import { groupMoneyOut } from "@/lib/expense-categorise/merchant";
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

  const groups = groupMoneyOut(verdict.statements);

  const proposalRows = await getProposalsForBatch(batchId);
  if (proposalRows === null) return { kind: "unavailable" };

  return {
    kind: "ready",
    review: buildCategoriseReview({
      groups,
      proposalRows,
      // The reconciled statements are the ONLY source of the money-in lines —
      // `groupMoneyOut` has already discarded them by this point.
      statements: verdict.statements,
    }),
  };
}
