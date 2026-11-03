import type { UsableBankStatement } from "@/lib/bank-statements/running-balance-usable";
import "server-only";
import { summarizeParsedFiles } from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { getProposalsForBatch } from "@/lib/bank-statements/proposal-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { buildCategorizeReview } from "@/lib/categorize-review/build";
import {
  candidateLinesFromBank,
  candidateLinesFromCard,
} from "@/lib/expense-categorize/candidate-lines";
import { groupCandidates } from "@/lib/expense-categorize/merchant";
import type { CandidateLine } from "@/lib/expense-categorize/types";
import type {
  ParsedCardStatement,
  Reconciled,
} from "@/lib/statement-parse/types";
import {
  type DocumentTransactionReview,
  documentTransactions,
} from "./document-transactions";

/** Read individual reconciled documents for inspection, without opening batch processing gates. */
export async function loadDocumentTransactions(
  batchId: string,
): Promise<DocumentTransactionReview> {
  try {
    const batch = await getBankStatementStore().getBatch(batchId);
    if (!batch) return { kind: "unavailable" };
    const [parsed, proposals] = await Promise.all([
      getParsedStatementsForBatch(batchId),
      getProposalsForBatch(batchId),
    ]);
    if (!parsed || !proposals) return { kind: "unavailable" };
    const statuses = summarizeParsedFiles(
      batch.files.map((file) => file.path ?? null),
      parsed,
    );
    const banks: UsableBankStatement[] = [];
    const cards: Reconciled<ParsedCardStatement>[] = [];
    const indices = new Map<
      UsableBankStatement | Reconciled<ParsedCardStatement>,
      number
    >();
    const candidates: CandidateLine[] = [];
    const pendingFiles: Record<number, string> = {};
    // Batch review omits blocked families. Inspection must still show their recorded
    // transactions: this read-only view never supplies figures to a claim or categoriser.
    statuses.forEach((status, index) => {
      if (
        status.kind !== "reconciled" &&
        status.kind !== "running_balances_verified"
      ) {
        pendingFiles[index] =
          status.kind === "held"
            ? "This document is held and excluded from processing."
            : status.kind === "failed"
              ? "This document did not reconcile, so its transactions are not ready for review."
              : status.kind === "no_file"
                ? "The stored file for this document is unavailable."
                : "This document has not been parsed yet.";
        return;
      }
      indices.set(status.statement, index);
      if (status.source === "bank") {
        banks.push(status.statement);
        candidates.push(...candidateLinesFromBank(status.statement, index));
      } else {
        cards.push(status.statement);
        candidates.push(...candidateLinesFromCard(status.statement, index));
      }
    });
    const result = documentTransactions({
      kind: "ready",
      review: buildCategorizeReview({
        groups: groupCandidates(candidates),
        proposalRows: proposals,
        statements: banks,
        cardStatements: cards,
        resolveSourceIndex: (statement) => indices.get(statement) ?? null,
      }),
    });
    return result.kind === "ready" ? { ...result, pendingFiles } : result;
  } catch {
    // Legacy/malformed stored payloads can throw during reconciliation. Never turn
    // an unreadable transaction review into an empty list or a broken Documents tab.
    return { kind: "unavailable" };
  }
}
