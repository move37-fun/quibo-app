import { expenseCategoryById } from "@/config/expense-categories";
import type { BatchReview } from "@/lib/categorize-review/load";
import type { LineStatus, ReviewLine } from "@/lib/categorize-review/types";

export interface DocumentTransaction {
  sourceFileIndex: number | null;
  name: string;
  merchant: string;
  category: string;
  reasoning: string;
}

export type DocumentTransactionReview =
  | {
      kind: "ready";
      rows: DocumentTransaction[];
      pendingFiles?: Record<number, string>;
    }
  | { kind: "awaiting_processing"; reason: string }
  | { kind: "unavailable" };

function decision(
  status: LineStatus | null,
): Pick<DocumentTransaction, "category" | "reasoning"> {
  if (!status)
    return {
      category: "Not recorded",
      reasoning: "No original AI decision is recorded.",
    };
  switch (status.kind) {
    case "proposed":
      return {
        category:
          expenseCategoryById(status.category)?.label ?? status.category,
        reasoning: status.reason,
      };
    case "personal":
      return { category: "Personal spending", reasoning: status.reason };
    case "unplaceable":
      return { category: "Uncategorised", reasoning: status.reason };
    case "never_allowable":
      return {
        category: "Never allowable",
        reasoning: `Automatically excluded by rule: ${status.matched}.`,
      };
    case "not_categorised":
      return {
        category: "Not categorised",
        reasoning: "No AI categorisation is recorded for this merchant.",
      };
    case "income":
      return {
        category: "Not an expense",
        reasoning:
          "Money received or a card payment/credit; excluded from expense categorisation.",
      };
  }
}

function displayLine(
  line: ReviewLine,
  status: LineStatus | null,
): DocumentTransaction {
  return {
    sourceFileIndex: line.sourceFileIndex,
    name: line.description,
    merchant: line.merchantKey ?? "Not identified",
    ...decision(status),
  };
}

/** Send only display fields, preserving the original AI proposal rather than staff overrides. */
export function documentTransactions(
  result: BatchReview,
): DocumentTransactionReview {
  if (result.kind !== "ready") return result;
  return {
    kind: "ready",
    rows: [
      ...result.review.groups.flatMap((group) =>
        group.lines.map((line) =>
          displayLine(
            line,
            group.modelStatus ??
              (group.provenance.kind === "model" ? group.status : null),
          ),
        ),
      ),
      ...result.review.incomeLines.map((line) =>
        displayLine(line, line.status),
      ),
    ],
  };
}
