/** Canonical, append-only parse evidence for bank and card documents. */
import { isBankSourceValidationEnabled } from "@/config/bank-source-validation";
import { aiEvidenceFor } from "@/lib/ai/evidence";
import {
  findParseDocumentByPath,
  listDocumentParseAttempts,
  listParseDocumentsForBatch,
  recordDocumentParseAttempt,
} from "@/lib/documents/parse-store";
import { bankSourceRowsDigest } from "@/lib/statement-parse/bank-source-digest";
import type {
  ParsedBankStatement,
  ParsedCardStatement,
} from "@/lib/statement-parse/types";
import { listHeldFileDecisions } from "./file-decision-store";
import { getCurrentBankValidations } from "./source-validation-store";
import type { CurrentBankValidation } from "./source-validation-types";

export type StatementSourceType = "bank" | "credit_card";
export interface ParsedStatementRow {
  batchId: string;
  leadId: string | null;
  filePath: string;
  outcome: "reconciled" | "failed";
  reconCode: string | null;
  sourceType: StatementSourceType;
  /** Operator diagnostic, never the raw model response. */
  detail: string | null;
  parsed: ParsedBankStatement | ParsedCardStatement | null;
  model: string;
  usage: { inputTokens: number; outputTokens: number } | null;
  /** Exact rendered instruction sent; null means no model call occurred. */
  promptText?: string | null;
  testRunId?: string;
  bankParseExecutionId?: string;
}

export interface ParsedStatementRecord
  extends Omit<ParsedStatementRow, "outcome"> {
  outcome: ParsedStatementRow["outcome"] | "held";
  parsedAt: string;
  documentId?: string;
  attemptId?: string;
  sourceSha256?: string | null;
  schemaSha256?: string | null;
  parseRuleVersion?: string | null;
  sourceValidationEnabled?: boolean;
  sourceValidation?: CurrentBankValidation;
}

/** Never throws after a model call: the caller must report persistence failure separately. */
export async function recordParsedStatement(
  row: ParsedStatementRow,
): Promise<boolean> {
  try {
    const file = await findParseDocumentByPath("bank-statements", row.filePath);
    if (!file || file.documentType !== row.sourceType) return false;
    const evidence = aiEvidenceFor(
      row.sourceType === "bank" ? "bank_parse" : "card_parse",
      row.promptText,
    );
    await recordDocumentParseAttempt({
      documentId: file.id,
      documentType: row.sourceType,
      leadId: file.leadId,
      outcome: row.outcome,
      reconCode: row.reconCode,
      detail: row.detail,
      parsed: row.parsed,
      model: row.model,
      usage: row.usage,
      promptSha256: evidence.promptSha256,
      schemaSha256: evidence.schemaSha256,
      ruleVersion: evidence.ruleVersion,
      testRunId: row.testRunId,
      ...(row.bankParseExecutionId
        ? { bankParseExecutionId: row.bankParseExecutionId }
        : {}),
    });
    return true;
  } catch (err) {
    console.error(
      "[parse] canonical parse insert failed",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}

/** Includes all attempts oldest first; a later retry never destroys prior evidence. */
export async function getParsedStatementsForBatch(
  batchId: string,
  testRunId?: string,
): Promise<ParsedStatementRecord[] | null> {
  try {
    const files = await listParseDocumentsForBatch(batchId);
    const sourceValidationEnabled = isBankSourceValidationEnabled();
    const validations = sourceValidationEnabled
      ? await getCurrentBankValidations(batchId, testRunId)
      : [];
    if (validations === null) return null;
    const attemptGroups = await Promise.all(
      files.map((file) =>
        listDocumentParseAttempts({ documentId: file.id, testRunId }),
      ),
    );
    for (const validation of validations) {
      if (validation.result.kind !== "verified") continue;
      const fileIndex = files.findIndex(
        (file) =>
          file.id === validation.snapshot.documentId &&
          file.sha256 === validation.snapshot.sha256,
      );
      const attempt = attemptGroups[fileIndex]?.find(
        (row) => row.id === validation.snapshot.attemptId,
      );
      if (
        attempt?.parsed &&
        (await bankSourceRowsDigest(
          (attempt.parsed as ParsedBankStatement).transactions,
        )) !== validation.result.evidence.orderedRowsDigest
      )
        return null;
    }
    const holds = await listHeldFileDecisions(batchId);
    if (holds === null) return null;
    const attempts: ParsedStatementRecord[] = attemptGroups.flatMap(
      (group, index) => {
        const file = files[index];
        if (
          !file ||
          (file.documentType !== "bank" && file.documentType !== "credit_card")
        )
          return [];
        if (
          group.some((attempt) => attempt.documentType !== file.documentType)
        ) {
          throw new Error("Parse attempt document type mismatch");
        }
        return group.map((attempt) => ({
          batchId,
          leadId: attempt.leadId,
          filePath: file.storagePath,
          outcome: attempt.outcome,
          reconCode: attempt.reconCode,
          sourceType: file.documentType as StatementSourceType,
          detail: attempt.detail,
          parsed: attempt.parsed as
            | ParsedBankStatement
            | ParsedCardStatement
            | null,
          model: attempt.model,
          usage: attempt.usage,
          parsedAt: attempt.parsedAt,
          documentId: file.id,
          attemptId: attempt.id,
          sourceSha256: file.sha256,
          schemaSha256: attempt.schemaSha256,
          parseRuleVersion: attempt.ruleVersion,
          testRunId,
          ...(sourceValidationEnabled && file.documentType === "bank"
            ? {
                sourceValidationEnabled: true,
                sourceValidation: validations.find(
                  (v) =>
                    v.snapshot.documentId === file.id &&
                    v.snapshot.attemptId === attempt.id &&
                    v.snapshot.sha256 === file.sha256,
                ),
              }
            : {}),
        }));
      },
    );
    return [
      ...attempts,
      ...holds.map((hold) => ({
        batchId: hold.batchId,
        leadId: hold.leadId,
        filePath: hold.filePath,
        outcome: "held" as const,
        reconCode: null,
        sourceType: hold.sourceType,
        detail: null,
        parsed: null,
        model: "customer_hold",
        usage: null,
        parsedAt: hold.decidedAt,
      })),
    ].sort((a, b) => a.parsedAt.localeCompare(b.parsedAt));
  } catch (err) {
    console.error(
      "[parse] canonical parse read failed",
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}
