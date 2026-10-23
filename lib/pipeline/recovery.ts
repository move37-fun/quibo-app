import "server-only";
import { isCisAiAdmissionEnabled } from "@/config/auto-pipeline";
import { listStalledPipelineBatches } from "@/lib/bank-statements/pipeline-lease";
import { resumeBatch } from "@/lib/bank-statements/pipeline-resume";
import { listStalledCisPipelineDocuments } from "@/lib/cis-documents/pipeline-lease";
import { prepareCisPipelineDispatch } from "@/lib/cis-documents/pipeline-queue";
import { getServiceSupabase } from "@/lib/supabase/server";
import { enqueueStatementWork } from "./queue-dispatch";

/** Reconcile old ambiguous requests first; only then ask the normal state machines to resume. */
export async function recoverExpiredStatementWork(): Promise<{
  held: number;
  enqueued: number;
}> {
  const service = getServiceSupabase();
  if (!service) throw new Error("Statement recovery unavailable");
  const { data, error } = await service.rpc(
    "reconcile_uncertain_statement_requests",
    { p_limit: 1000 },
  );
  if (error || typeof data !== "number")
    throw new Error("Statement recovery unavailable");
  const [bankBatches, cisDocuments] = await Promise.all([
    listStalledPipelineBatches(),
    listStalledCisPipelineDocuments(),
  ]);
  if (!bankBatches || !cisDocuments)
    throw new Error("Statement recovery scan unavailable");
  let enqueued = 0;
  for (const batchId of bankBatches) {
    if ((await resumeBatch(batchId)).kind === "dispatched") enqueued += 1;
  }
  for (const candidate of cisDocuments) {
    const reserved = isCisAiAdmissionEnabled()
      ? await prepareCisPipelineDispatch(candidate.documentId, candidate.hop)
      : { kind: "ready" as const, hop: candidate.hop };
    if (reserved.kind !== "ready") continue;
    if (
      await enqueueStatementWork({
        version: 1,
        kind: "cis_document",
        documentId: candidate.documentId,
        hop: reserved.hop,
      })
    )
      enqueued += 1;
  }
  return { held: data, enqueued };
}
