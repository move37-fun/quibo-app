import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";

const TABLE = "document_pipeline_queue";
/** Enroll only an upload or a token-authorized recovery, never historical files. */
export async function preparePipelineDispatch(
  batchId: string,
): Promise<
  | { kind: "ready" }
  | { kind: "waiting" }
  | { kind: "paused"; retryAt: string }
  | { kind: "blocked" }
  | { kind: "unavailable" }
> {
  const svc = getServiceSupabase();
  if (!svc) return { kind: "unavailable" };
  try {
    const enrolled = await svc
      .from(TABLE)
      .upsert(
        { batch_id: batchId },
        { onConflict: "batch_id", ignoreDuplicates: true },
      );
    if (enrolled.error) return { kind: "unavailable" };
    const { data, error } = await svc
      .from(TABLE)
      .select("state,next_attempt_at,give_up_at")
      .eq("batch_id", batchId)
      .single();
    if (error || !data) return { kind: "unavailable" };
    if (
      data.state === "blocked" ||
      (data.state !== "paused" && Date.parse(data.give_up_at) <= Date.now())
    )
      return { kind: "blocked" };
    if (Date.parse(data.next_attempt_at) > Date.now()) {
      return data.state === "paused"
        ? { kind: "paused", retryAt: data.next_attempt_at }
        : { kind: "waiting" };
    }
    // Compare-and-set prevents simultaneous polls dispatching the same idle batch.
    // Leave give_up_at unchanged: a failed dispatch is not processing progress.
    const reserved = await svc
      .from(TABLE)
      .update({
        next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
        ...(data.state === "paused"
          ? {
              state: "pending",
              reason: null,
              give_up_at: new Date(Date.now() + 30 * 60_000).toISOString(),
            }
          : {}),
      })
      .eq("batch_id", batchId)
      .eq("next_attempt_at", data.next_attempt_at)
      .eq("state", data.state)
      .select("batch_id");
    if (reserved.error) return { kind: "unavailable" };
    return { kind: reserved.data?.length ? "ready" : "waiting" };
  } catch {
    return { kind: "unavailable" };
  }
}

/** Retire completed/terminal batches so they cannot starve later recovery work. */
export async function retirePipelineBatch(batchId: string): Promise<void> {
  const svc = getServiceSupabase();
  if (!svc) return;
  const { error } = await svc.from(TABLE).delete().eq("batch_id", batchId);
  if (error) console.error("[pipeline] queue retirement failed", { batchId });
}

/** Merge durable due work with legacy stalls; paused/blocked work stays out. */
export async function queuedRecoveryCandidates(
  legacy: string[],
): Promise<string[] | null> {
  const svc = getServiceSupabase();
  if (!svc) return null;
  const now = new Date().toISOString();
  const [due, existing] = await Promise.all([
    svc
      .from(TABLE)
      .select("batch_id")
      .neq("state", "blocked")
      .lte("next_attempt_at", now)
      .or(`state.eq.paused,give_up_at.gt.${now}`)
      .order("next_attempt_at", { ascending: true })
      .limit(100),
    legacy.length
      ? svc.from(TABLE).select("batch_id").in("batch_id", legacy)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (due.error || existing.error) return null;
  const known = new Set((existing.data ?? []).map((row) => row.batch_id));
  return [
    ...(due.data ?? []).map((row) => String(row.batch_id)),
    ...legacy.filter((id) => !known.has(id)),
  ];
}

/** Only an authenticated caller's batches are projected to the customer. */
export async function readPipelinePauses(batchIds: string[]): Promise<Array<{
  batchId: string;
  retryAt: string | null;
  reason?: string | null;
}> | null> {
  const svc = getServiceSupabase();
  if (!svc) return null;
  if (!batchIds.length) return [];
  const { data, error } = await svc
    .from(TABLE)
    .select("batch_id,state,reason,next_attempt_at,give_up_at")
    .in("batch_id", batchIds);
  if (error) return null;
  return (data ?? [])
    .filter(
      (row) =>
        row.state !== "pending" || Date.parse(row.give_up_at) <= Date.now(),
    )
    .map((row) => ({
      batchId: String(row.batch_id),
      retryAt: row.state === "paused" ? String(row.next_attempt_at) : null,
      reason: row.reason,
    }));
}
