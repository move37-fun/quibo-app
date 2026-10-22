import "server-only";
import { getAdminSupabase } from "./data";
import { requireAdmin } from "./session";

export type AiAdmissionBatchStatus = {
  batchId: string;
  state: string;
  reason: string | null;
  nextAttemptAt: string | null;
};

/** Staff-only projection. A failed read is unavailable, never an empty queue. */
export async function loadLeadAiAdmissionStatus(
  leadId: string,
): Promise<AiAdmissionBatchStatus[] | null> {
  await requireAdmin();
  try {
    const db = getAdminSupabase();
    const batches = await db
      .from("document_batches")
      .select("id")
      .eq("lead_id", leadId)
      .eq("intake_kind", "statement");
    if (batches.error || !batches.data) return null;
    const ids = batches.data.map((batch) => batch.id);
    if (!ids.length) return [];
    const [queue, claims] = await Promise.all([
      db
        .from("document_pipeline_queue")
        .select("batch_id,state,reason,next_attempt_at")
        .in("batch_id", ids),
      db
        .from("document_pipeline_steps")
        .select("batch_id")
        .in("batch_id", ids)
        .in("step", ["bank_parse", "bank_categorise"])
        .eq("outcome", "claimed")
        .gt("lease_expires_at", new Date().toISOString()),
    ]);
    if (queue.error || !queue.data || claims.error || !claims.data) return null;
    const active = new Set(claims.data.map((row) => row.batch_id));
    return queue.data.map((row) => ({
      batchId: row.batch_id,
      state:
        row.state === "pending"
          ? active.has(row.batch_id)
            ? "active"
            : "queued"
          : row.state,
      reason: row.reason,
      nextAttemptAt: row.next_attempt_at,
    }));
  } catch {
    return null;
  }
}
