import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";

const TABLE = "cis_pipeline_queue";

/** Reserve one due dispatch; a Queue or HTTP hop can be retried after a lost send. */
export async function prepareCisPipelineDispatch(
  uploadLinkId: string,
  initialHop: number,
): Promise<
  | { kind: "ready"; hop: number }
  | { kind: "waiting" | "blocked" | "unavailable" }
> {
  const service = getServiceSupabase();
  if (!service) return { kind: "unavailable" };
  try {
    const enrolled = await service
      .from(TABLE)
      .upsert(
        { upload_link_id: uploadLinkId, hop: initialHop },
        { onConflict: "upload_link_id", ignoreDuplicates: true },
      );
    if (enrolled.error) return { kind: "unavailable" };
    const { data, error } = await service
      .from(TABLE)
      .select("state,hop,next_attempt_at,give_up_at")
      .eq("upload_link_id", uploadLinkId)
      .single();
    if (error || !data) return { kind: "unavailable" };
    if (data.state === "blocked") return { kind: "blocked" };
    if (data.state !== "paused" && Date.parse(data.give_up_at) <= Date.now()) {
      const stopped = await service
        .from(TABLE)
        .update({ state: "blocked", reason: "dispatch_expired" })
        .eq("upload_link_id", uploadLinkId)
        .eq("state", data.state)
        .eq("next_attempt_at", data.next_attempt_at);
      return { kind: stopped.error ? "unavailable" : "blocked" };
    }
    if (Date.parse(data.next_attempt_at) > Date.now())
      return { kind: "waiting" };
    const now = Date.now();
    const reserved = await service
      .from(TABLE)
      .update({
        next_attempt_at: new Date(now + 60_000).toISOString(),
        ...(data.state === "paused"
          ? {
              state: "pending",
              reason: null,
              give_up_at: new Date(now + 30 * 60_000).toISOString(),
            }
          : {}),
      })
      .eq("upload_link_id", uploadLinkId)
      .eq("next_attempt_at", data.next_attempt_at)
      .eq("state", data.state)
      .select("upload_link_id");
    if (reserved.error) return { kind: "unavailable" };
    return reserved.data?.length
      ? { kind: "ready", hop: Number(data.hop) }
      : { kind: "waiting" };
  } catch {
    return { kind: "unavailable" };
  }
}

export async function listDueCisPipelineWork(
  limit: number,
): Promise<Array<{ documentId: string; hop: number }> | null> {
  const service = getServiceSupabase();
  if (!service) return null;
  const { data, error } = await service
    .from(TABLE)
    .select("upload_link_id,hop")
    .in("state", ["pending", "paused"])
    .lte("next_attempt_at", new Date().toISOString())
    .order("next_attempt_at", { ascending: true })
    .limit(limit);
  if (error) return null;
  return (data ?? []).map((row) => ({
    documentId: String(row.upload_link_id),
    hop: Number(row.hop),
  }));
}

/** Do not let a legacy claim scan bypass a controlled pause or review hold. */
export async function readQueuedCisIds(
  ids: string[],
): Promise<Set<string> | null> {
  if (!ids.length) return new Set();
  const service = getServiceSupabase();
  if (!service) return null;
  const queued = new Set<string>();
  for (let index = 0; index < ids.length; index += 100) {
    const { data, error } = await service
      .from(TABLE)
      .select("upload_link_id")
      .in("upload_link_id", ids.slice(index, index + 100));
    if (error) return null;
    for (const row of data ?? []) queued.add(String(row.upload_link_id));
  }
  return queued;
}

export async function markCisPipelineNext(
  uploadLinkId: string,
  hop: number,
): Promise<void> {
  const service = getServiceSupabase();
  if (!service) return;
  const now = Date.now();
  const { error } = await service
    .from(TABLE)
    .update({
      state: "pending",
      reason: null,
      hop,
      next_attempt_at: new Date(now + 60_000).toISOString(),
      give_up_at: new Date(now + 31 * 60_000).toISOString(),
    })
    .eq("upload_link_id", uploadLinkId);
  if (error)
    console.error("[cis-pipeline] due row update failed", { uploadLinkId });
}

/** Retain the uncertain-send barrier so recovery cannot claim it again. */
export async function blockCisPipelineWork(
  uploadLinkId: string,
): Promise<void> {
  const service = getServiceSupabase();
  if (!service) return;
  const { error } = await service
    .from(TABLE)
    .update({ state: "blocked", reason: "needs_review" })
    .eq("upload_link_id", uploadLinkId);
  if (error)
    console.error("[cis-pipeline] due row block failed", { uploadLinkId });
}

export async function retireCisPipelineWork(
  uploadLinkId: string,
): Promise<void> {
  const service = getServiceSupabase();
  if (!service) return;
  const { error } = await service
    .from(TABLE)
    .delete()
    .eq("upload_link_id", uploadLinkId);
  if (error)
    console.error("[cis-pipeline] due row retirement failed", { uploadLinkId });
}

export async function readCisPipelinePauses(
  uploadLinkIds: string[],
): Promise<Array<{
  uploadLinkId: string;
  reason: string | null;
  retryAt: string | null;
}> | null> {
  if (!uploadLinkIds.length) return [];
  const service = getServiceSupabase();
  if (!service) return null;
  const { data, error } = await service
    .from(TABLE)
    .select("upload_link_id,state,reason,next_attempt_at")
    .in("upload_link_id", uploadLinkIds);
  if (error) return null;
  return (data ?? [])
    .filter((row) => row.state !== "pending")
    .map((row) => ({
      uploadLinkId: String(row.upload_link_id),
      reason: row.reason,
      retryAt: row.state === "paused" ? String(row.next_attempt_at) : null,
    }));
}
