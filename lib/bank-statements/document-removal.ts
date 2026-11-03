import "server-only";
import { candidateLinesForVerdict } from "@/lib/expense-categorize/candidate-lines";
import { groupCandidates } from "@/lib/expense-categorize/merchant";
import { getServiceSupabase } from "@/lib/supabase/server";
import { assessBatchForGrouping, summarizeParsedFiles } from "./parsed-status";
import { getParsedStatementsForBatch } from "./parsed-store";
import { reusableProposalIds } from "./proposal-reuse";
import { getProposalsForBatch } from "./proposal-store";
import { type BatchRow, getBankStatementStore } from "./store";

/** Reuse unchanged categories after the removal transaction copied readings.
 * Failure leaves the replacement eligible for normal categorisation.
 */
export async function reuseDocumentProposals(
  previous: BatchRow,
  replacementId: string,
): Promise<boolean> {
  try {
    const client = getServiceSupabase();
    if (!client) return false;
    const [remaining, oldReadings, readings, proposals] = await Promise.all([
      getBankStatementStore().getBatch(replacementId),
      getParsedStatementsForBatch(previous.id),
      getParsedStatementsForBatch(replacementId),
      getProposalsForBatch(previous.id),
    ]);
    if (
      !remaining ||
      remaining.leadId !== previous.leadId ||
      oldReadings === null ||
      readings === null ||
      proposals === null
    )
      return false;
    const before = assessBatchForGrouping(
      summarizeParsedFiles(
        previous.files.map((file) => file.path),
        oldReadings,
      ),
    );
    const after = assessBatchForGrouping(
      summarizeParsedFiles(
        remaining.files.map((file) => file.path),
        readings,
      ),
    );
    // Reconciliation is local and mandatory even when every reading was reused.
    // Removing a middle statement may break a chain or change usable families.
    if (before.kind !== "ready" || after.kind !== "ready") return true;
    const ids = reusableProposalIds(
      groupCandidates(candidateLinesForVerdict(before)),
      groupCandidates(candidateLinesForVerdict(after)),
      proposals.filter((proposal) => !proposal.bankSourceValidationIds?.length),
    );
    if (ids.length === 0) return true;
    const { data, error } = await client.rpc(
      "reuse_canonical_document_proposals",
      {
        p_replacement_batch_id: replacementId,
        p_proposal_ids: ids,
      },
    );
    return !error && data === true;
  } catch {
    return false;
  }
}
