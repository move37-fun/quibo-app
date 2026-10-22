import "server-only";
import { listParseDocumentsForBatch } from "@/lib/documents/parse-store";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { FileParseStatus } from "./parsed-status";

export type RetryRequest = { file_index: number; claimed_at: string | null };
export async function readCustomerProcessing(batchId: string) {
  const svc = getServiceSupabase();
  if (!svc) return null;
  try {
    const [retries, steps, queue, files] = await Promise.all([
      svc
        .from("document_parse_retries")
        .select("document_id,claimed_at")
        .eq("batch_id", batchId),
      svc
        .from("document_pipeline_steps")
        .select("step,file_index,outcome,lease_expires_at")
        .eq("batch_id", batchId)
        .in("step", ["bank_parse", "bank_categorise"]),
      svc
        .from("document_pipeline_queue")
        .select("state,give_up_at")
        .eq("batch_id", batchId)
        .maybeSingle(),
      listParseDocumentsForBatch(batchId, svc),
    ]);
    if (retries.error || steps.error || queue.error) return null;
    const indexById = new Map(files.map((file) => [file.id, file.fileIndex]));
    const mappedRetries: RetryRequest[] = [];
    for (const retry of retries.data ?? []) {
      const fileIndex = indexById.get(retry.document_id);
      if (fileIndex === undefined) return null;
      mappedRetries.push({
        file_index: fileIndex,
        claimed_at: retry.claimed_at,
      });
    }
    const liveSteps = (steps.data ?? []).filter(
      (step) =>
        step.outcome === "claimed" &&
        Date.parse(step.lease_expires_at) > Date.now(),
    );
    return {
      attemptCount: steps.data?.length ?? 0,
      live: liveSteps.length > 0,
      readingIndices: liveSteps
        .filter((step) => step.step === "bank_parse")
        .map((step) => step.file_index as number),
      retries: mappedRetries,
      sortingActive: liveSteps.some((step) => step.step === "bank_categorise"),
      queueState:
        queue.data?.state === "pending" &&
        Date.parse(queue.data.give_up_at) <= Date.now()
          ? "blocked"
          : (queue.data?.state ?? null),
    };
  } catch (error) {
    console.error(
      "[pipeline] canonical processing state read failed",
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

/** Only an explicit, unclaimed request can make a technical failure runnable. */
export function statusesWithRequestedRetries(
  statuses: readonly FileParseStatus[],
  retries: readonly RetryRequest[],
): FileParseStatus[] {
  return statuses.map((status, index) =>
    status.kind === "failed" &&
    status.reconCode === "invalid_response" &&
    retries.some((r) => r.file_index === index && !r.claimed_at)
      ? { kind: "unparsed" }
      : status,
  );
}
