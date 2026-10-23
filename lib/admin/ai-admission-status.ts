import "server-only";
import { isCisAiAdmissionEnabled } from "@/config/auto-pipeline";
import { getAdminSupabase } from "./data";
import { requireAdmin } from "./session";

export type AiAdmissionBatchStatus = {
  batchId: string;
  family?: "bank_card" | "cis";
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
    const bankStatuses: AiAdmissionBatchStatus[] = [];
    if (ids.length) {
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
      if (queue.error || !queue.data || claims.error || !claims.data)
        return null;
      const active = new Set(claims.data.map((row) => row.batch_id));
      bankStatuses.push(
        ...queue.data.map((row) => ({
          batchId: row.batch_id,
          family: "bank_card" as const,
          state:
            row.state === "pending"
              ? active.has(row.batch_id)
                ? "active"
                : "queued"
              : row.state,
          reason: row.reason,
          nextAttemptAt: row.next_attempt_at,
        })),
      );
    }
    if (!isCisAiAdmissionEnabled()) return bankStatuses;
    const links = await db
      .from("upload_links")
      .select("id")
      .eq("lead_id", leadId);
    if (links.error || !links.data) return null;
    const uploadIds = links.data.map((row) => row.id);
    if (!uploadIds.length) return bankStatuses;
    const [cisQueue, cisClaims] = await Promise.all([
      db
        .from("cis_pipeline_queue")
        .select("upload_link_id,state,reason,next_attempt_at")
        .in("upload_link_id", uploadIds),
      db
        .from("document_pipeline_steps")
        .select("upload_link_id")
        .in("upload_link_id", uploadIds)
        .eq("step", "cis_parse")
        .eq("outcome", "claimed")
        .gt("lease_expires_at", new Date().toISOString()),
    ]);
    if (cisQueue.error || !cisQueue.data || cisClaims.error || !cisClaims.data)
      return null;
    const activeCis = new Set(cisClaims.data.map((row) => row.upload_link_id));
    return [
      ...bankStatuses,
      ...cisQueue.data.map((row) => ({
        batchId: row.upload_link_id,
        family: "cis" as const,
        state:
          row.state === "pending"
            ? activeCis.has(row.upload_link_id)
              ? "active"
              : "queued"
            : row.state,
        reason: row.reason,
        nextAttemptAt: row.next_attempt_at,
      })),
    ];
  } catch {
    return null;
  }
}
