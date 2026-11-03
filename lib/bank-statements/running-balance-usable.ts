import { reconcileBankBatch } from "@/lib/statement-parse/bank-statement";
import { isoDateToUtcDays } from "@/lib/statement-parse/protocol";
import { assessRunningBalance } from "@/lib/statement-parse/running-balance";
import type {
  BatchReconCode,
  ParsedBankStatement,
  Reconciled,
  ReconIssue,
} from "@/lib/statement-parse/types";
import type { ParsedStatementRecord } from "./parsed-store";
import {
  type CurrentBankValidation,
  currentBankValidationSchema,
} from "./source-validation-types";

declare const sourceVerifiedBrand: unique symbol;
export type SourceVerifiedRunningBalanceStatement = ParsedBankStatement & {
  readonly [sourceVerifiedBrand]: true;
  readonly bankSourceVerification: {
    validation: CurrentBankValidation;
    order: "forward" | "reverse";
  };
};
export type UsableBankStatement =
  | Reconciled<ParsedBankStatement>
  | SourceVerifiedRunningBalanceStatement;
export function isSourceVerifiedBank(
  statement: UsableBankStatement,
): statement is SourceVerifiedRunningBalanceStatement {
  return "bankSourceVerification" in statement;
}

/** The store only attaches evidence from a fresh canonical snapshot read. */
export function currentSourceValidation(
  row: ParsedStatementRecord,
): CurrentBankValidation | null {
  if (!row.sourceValidationEnabled || row.sourceType !== "bank") return null;
  const parsed = currentBankValidationSchema.safeParse(row.sourceValidation);
  if (!parsed.success) return null;
  const v = parsed.data;
  const s = v.snapshot;
  return s.batchId === row.batchId &&
    s.leadId === row.leadId &&
    s.documentId === row.documentId &&
    s.attemptId === row.attemptId &&
    s.sha256 === row.sourceSha256 &&
    s.testRunId === (row.testRunId ?? null)
    ? v
    : null;
}

export function sourceVerifiedBank(
  row: ParsedStatementRecord,
): SourceVerifiedRunningBalanceStatement | null {
  const validation = currentSourceValidation(row);
  if (validation?.result.kind !== "verified" || !row.parsed) return null;
  const statement = row.parsed as ParsedBankStatement;
  const assessment = assessRunningBalance(statement);
  const e = validation.result.evidence;
  if (
    assessment.kind !== "candidate" ||
    e.rowCount !== statement.transactions.length ||
    e.periodStart !== statement.periodStart ||
    e.periodEnd !== statement.periodEnd ||
    (statement.accountNumberLast4 !== null &&
      e.accountNumberLast4 !== statement.accountNumberLast4)
  )
    return null;
  return {
    ...statement,
    bankSourceVerification: { validation, order: assessment.order },
  } as SourceVerifiedRunningBalanceStatement;
}

function chronological(statement: SourceVerifiedRunningBalanceStatement) {
  return statement.bankSourceVerification.order === "forward"
    ? statement.transactions
    : [...statement.transactions].reverse();
}
function suffix(statement: UsableBankStatement): string | null {
  if (!isSourceVerifiedBank(statement)) return statement.accountNumberLast4;
  const result = statement.bankSourceVerification.validation.result;
  return result.kind === "verified" ? result.evidence.accountNumberLast4 : null;
}
function lastBalance(statement: UsableBankStatement): number | null {
  return isSourceVerifiedBank(statement)
    ? (chronological(statement).at(-1)?.runningBalancePence ?? null)
    : statement.closingBalancePence;
}

/** Preserve the existing full chain; mixed chains check actual boundary movements. */
export function groupUsableBankStatements(
  statements: readonly UsableBankStatement[],
):
  | {
      status: "usable";
      statements: readonly UsableBankStatement[];
      issues: readonly [];
    }
  | { status: "unusable"; issues: readonly ReconIssue<BatchReconCode>[] } {
  if (statements.every((s) => !isSourceVerifiedBank(s))) {
    const full = reconcileBankBatch(statements);
    return full.status === "reconciled"
      ? { status: "usable", statements: full.statements, issues: [] }
      : { status: "unusable", issues: full.issues };
  }
  const issue = (
    code: BatchReconCode,
  ): { status: "unusable"; issues: ReconIssue<BatchReconCode>[] } => ({
    status: "unusable",
    issues: [
      {
        code,
        detail:
          "Bank statement evidence could not establish a consistent account and period boundary",
        discrepancyPence: null,
      },
    ],
  });
  if (statements.some((s) => !s.periodStart || !s.periodEnd))
    return issue("missing_period");
  const ordered = [...statements].sort((a, b) =>
    (a.periodStart ?? "").localeCompare(b.periodStart ?? ""),
  );
  const account = suffix(ordered[0]);
  if (!account || ordered.some((s) => suffix(s) !== account))
    return issue("chain_break");
  for (let i = 1; i < ordered.length; i++) {
    const previous = ordered[i - 1],
      next = ordered[i];
    const gap =
      isoDateToUtcDays(next.periodStart as string) -
      isoDateToUtcDays(previous.periodEnd as string);
    if (gap < 0) return issue("period_overlap");
    if (gap > 1) continue;
    const balance = lastBalance(previous);
    if (balance === null) return issue("chain_break");
    if (isSourceVerifiedBank(next)) {
      const first = chronological(next)[0];
      if (
        BigInt(balance) +
          BigInt(first.moneyInPence ?? 0) -
          BigInt(first.moneyOutPence ?? 0) !==
        BigInt(first.runningBalancePence as number)
      )
        return issue("chain_break");
    } else if (balance !== next.openingBalancePence)
      return issue("chain_break");
  }
  return { status: "usable", statements: ordered, issues: [] };
}
