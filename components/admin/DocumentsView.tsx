import Link from "next/link";
import { CategorizeButton } from "@/components/admin/CategorizeButton";
import type { DocumentBatch } from "@/components/admin/DocumentsTable";
import { isBankCardAiAdmissionEnabled } from "@/config/auto-pipeline";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { EXPENSE_CATEGORIZE_ENABLED } from "@/config/expense-categorize";
import type { AiAdmissionBatchStatus } from "@/lib/admin/ai-admission-status";
import { loadDocumentTransactions } from "@/lib/admin/document-transactions-load";
import type { DocumentTableRow } from "@/lib/admin/documents";
import {
  type BankFile,
  categorizeDisabledReason,
} from "@/lib/admin/lead-detail";
import type { ParseFileView } from "@/lib/admin/parse-view";

/** Preserve the transaction inspector introduced on develop for both shared views. */
export async function loadDocumentBatches(
  rows: readonly DocumentTableRow[],
  admissionStatuses: readonly AiAdmissionBatchStatus[] = [],
): Promise<DocumentBatch[]> {
  return Promise.all(
    documentRowsToBatches(rows, admissionStatuses).map(async (batch) => ({
      ...batch,
      transactions:
        batch.kind === "statement"
          ? await loadDocumentTransactions(batch.id)
          : undefined,
    })),
  );
}

/** Group display metadata while preserving the exact indices used by existing parse routes. */
export function documentRowsToBatches(
  rows: readonly DocumentTableRow[],
  admissionStatuses: readonly AiAdmissionBatchStatus[] = [],
): DocumentBatch[] {
  const groups = new Map<string, DocumentTableRow[]>();
  for (const row of rows) {
    const key = `${row.documentType === "cis" ? "cis" : "statement"}:${row.processingGroupId}`;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    const first = group[0];
    const count = Math.max(...group.map((row) => row.fileIndex)) + 1;
    const files: BankFile[] = Array.from({ length: count }, () => ({}));
    const parseFiles: ParseFileView[] = Array.from({ length: count }, () => ({
      name: "Unavailable file",
      path: null,
      status: "no_file",
      reconCode: null,
      detail: null,
    }));
    for (const row of group) {
      files[row.fileIndex] = {
        documentId: row.id,
        processingHold: row.processingHold,
        name: row.name,
        path: row.storagePath,
        type: row.mimeType ?? undefined,
        size: row.sizeBytes ?? undefined,
        sourceType: row.documentType === "cis" ? undefined : row.documentType,
        uploadedAt: row.uploadedAt,
        period: row.period ?? undefined,
      };
      parseFiles[row.fileIndex] = row.parse;
    }
    const kind = first.documentType === "cis" ? "cis" : "statement";
    return {
      id: first.processingGroupId,
      kind,
      canonical: true,
      receivedAt: first.uploadedAt,
      leadId: first.leadId,
      leadName: first.leadName ?? undefined,
      account: first.account ?? undefined,
      files,
      parse: {
        files: parseFiles,
        readFailed: group.some((row) => row.parseReadFailed),
      },
      categorization: first.categorization,
      actions:
        kind === "cis" ? null : (
          <div className="flex flex-wrap gap-3">
            {EXPENSE_CATEGORIZE_ENABLED &&
            EXPENSE_TAXONOMY_SIGNED_OFF &&
            first.bankParse ? (
              <CategorizeButton
                batchId={first.processingGroupId}
                controlled={isBankCardAiAdmissionEnabled()}
                reviewNeeded={admissionStatuses.some(
                  (status) =>
                    status.batchId === first.processingGroupId &&
                    status.reason === "category_needs_review",
                )}
                disabledReason={categorizeDisabledReason(
                  first.bankParse,
                  first.taxYear,
                )}
                alreadyCategorized={first.bankParse.alreadyCategorized}
              />
            ) : null}
            <Link
              className="text-sm underline underline-offset-4"
              href={`/admin/bank-statements/${first.processingGroupId}`}
            >
              Review every transaction →
            </Link>
          </div>
        ),
    };
  });
}
