import "server-only";
import { readCustomerProcessing } from "@/lib/bank-statements/customer-processing";
import { summarizeParsedFiles } from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { getProposalsForBatch } from "@/lib/bank-statements/proposal-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { loadCisArrival } from "@/lib/upload/cis-arrival";
import {
  buildMergedParseProgress,
  isAiReviewComplete,
  type ParseProgressBatch,
} from "@/lib/upload/parse-progress";

/** Read-only, uncached and fail closed. The caller must first prove case ownership. */
export async function loadAiReviewCompletion(leadId: string): Promise<boolean> {
  try {
    const store = getBankStatementStore();
    const [ids, cis] = await Promise.all([
      store.listBatchIdsForLead(leadId),
      loadCisArrival(leadId, ""),
    ]);
    if (!ids?.length || cis?.stateReadFailed) return false;
    const batches: ParseProgressBatch[] = [];
    for (const id of ids) {
      const [batch, parsed, proposals, processing] = await Promise.all([
        store.getBatch(id),
        getParsedStatementsForBatch(id),
        getProposalsForBatch(id),
        readCustomerProcessing(id),
      ]);
      if (!batch || !parsed || !proposals || !processing || processing.live)
        return false;
      batches.push({
        files: batch.files.map((file, index) => ({
          ...file,
          retryRequested: processing.retries.some(
            (retry) => retry.file_index === index && !retry.claimed_at,
          ),
        })),
        statuses: summarizeParsedFiles(
          batch.files.map((file) => file.path ?? null),
          parsed,
        ),
        proposals,
        processingKnown: true,
        processingActive: processing.live,
        sortingActive: processing.sortingActive,
        queueState: processing.queueState,
      });
    }
    return isAiReviewComplete(
      buildMergedParseProgress(batches, true, cis),
      batches,
    );
  } catch {
    console.error("[upload] AI review completion could not be read");
    return false;
  }
}
