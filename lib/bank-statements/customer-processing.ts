import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { FileParseStatus } from "./parsed-status";

export type RetryRequest = { file_index: number; claimed_at: string | null };
export async function readCustomerProcessing(batchId: string) {
  const svc = getServiceSupabase();
  if (!svc) return null;
  const [retries, steps, queue] = await Promise.all([
    svc
      .from("bank_statement_parse_retries")
      .select("file_index,claimed_at")
      .eq("batch_id", batchId),
    svc
      .from("bank_statement_pipeline_steps")
      .select("step,file_index,outcome,created_at")
      .eq("batch_id", batchId),
    svc
      .from("bank_statement_pipeline_queue")
      .select("state,give_up_at")
      .eq("batch_id", batchId)
      .maybeSingle(),
  ]);
  if (retries.error || steps.error || queue.error) return null;
  const liveSteps = (steps.data ?? []).filter(
    (step) =>
      step.outcome === "claimed" &&
      Date.parse(step.created_at) > Date.now() - 600_000,
  );
  return {
    attemptCount: steps.data?.length ?? 0,
    live: liveSteps.length > 0,
    readingIndices: liveSteps
      .filter((step) => step.step === "parse")
      .map((step) => step.file_index as number),
    retries: (retries.data ?? []) as RetryRequest[],
    sortingActive: liveSteps.some((step) => step.step === "categorise"),
    queueState:
      queue.data?.state === "pending" &&
      Date.parse(queue.data.give_up_at) <= Date.now()
        ? "blocked"
        : (queue.data?.state ?? null),
  };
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
