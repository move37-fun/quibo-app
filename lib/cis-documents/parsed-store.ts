/** Canonical append-only parse evidence for CIS files on a repeatable upload link. */
import { aiEvidenceFor } from "@/lib/ai/evidence";
import {
  findParseDocumentByPath,
  listDocumentParseAttempts,
  listParseDocumentsForUploadLink,
  recordDocumentParseAttempt,
} from "@/lib/documents/parse-store";
import type { ParsedCisStatement } from "@/lib/statement-parse/types";

export interface ParsedCisStatementRow {
  /** Upload-link ID; one link may have several CIS receipt batches. */
  documentId: string;
  leadId: string | null;
  filePath: string;
  outcome: "reconciled" | "failed";
  reconCode: string | null;
  detail: string | null;
  parsed: ParsedCisStatement | null;
  model: string;
  usage: { inputTokens: number; outputTokens: number } | null;
  promptText?: string | null;
  testRunId?: string;
}
export interface ParsedCisStatementRecord extends ParsedCisStatementRow {
  parsedAt: string;
}

/** Never throws after transmission; false tells the caller evidence was not saved. */
export async function recordParsedCisStatement(
  row: ParsedCisStatementRow,
): Promise<boolean> {
  try {
    const file = await findParseDocumentByPath("cis-statements", row.filePath);
    if (file?.documentType !== "cis") return false;
    const evidence = aiEvidenceFor("cis_parse", row.promptText);
    await recordDocumentParseAttempt({
      documentId: file.id,
      documentType: "cis",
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
    });
    return true;
  } catch (err) {
    console.error(
      "[cis-parse] canonical parse insert failed",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}

/** Empty array means a successful read of a link with no parsed files. */
export async function getParsedCisStatementsForDocument(
  documentId: string,
): Promise<ParsedCisStatementRecord[] | null> {
  try {
    const files = await listParseDocumentsForUploadLink(documentId);
    const groups = await Promise.all(
      files.map((file) => listDocumentParseAttempts({ documentId: file.id })),
    );
    return groups
      .flatMap((group, index) => {
        const file = files[index];
        if (!file) return [];
        if (group.some((attempt) => attempt.documentType !== "cis")) {
          throw new Error("Parse attempt document type mismatch");
        }
        return group.map((attempt) => ({
          documentId,
          leadId: attempt.leadId,
          filePath: file.storagePath,
          outcome: attempt.outcome,
          reconCode: attempt.reconCode,
          detail: attempt.detail,
          parsed: attempt.parsed as ParsedCisStatement | null,
          model: attempt.model,
          usage: attempt.usage,
          parsedAt: attempt.parsedAt,
        }));
      })
      .sort((a, b) => a.parsedAt.localeCompare(b.parsedAt));
  } catch (err) {
    console.error(
      "[cis-parse] canonical parse read failed",
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}
