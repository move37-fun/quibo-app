import { getServiceSupabase } from "@/lib/supabase/server";

export const CIS_PIPELINE_LEASE_TTL_MS = 600_000;
export const MAX_CIS_PIPELINE_STEPS_PER_SUBMISSION = 30;
export const MAX_CIS_PIPELINE_STEPS_PER_LEAD_DAY = 90;
export const MAX_CIS_PIPELINE_STEPS_PER_DAY = 600;
export const MAX_CIS_PIPELINE_CHAIN_DEPTH = 10;
export const CIS_PIPELINE_STALL_AFTER_MS = 60_000;
export const MAX_CIS_PIPELINE_RESUMES_PER_SWEEP = 10;

/** Next dev has no cron sweep; start a fresh chain locally at the depth limit. */
export function nextCisPipelineChainDepth(
  chainDepth: number,
  localDevelopment: boolean,
): number | null {
  const next = chainDepth + 1;
  if (next < MAX_CIS_PIPELINE_CHAIN_DEPTH) return next;
  return localDevelopment ? 0 : null;
}

export type CisPipelineClaim = {
  id: string;
  documentId: string;
  leadId: string | null;
  filePath: string;
  fileIndex: number;
};

export type ClaimResult =
  | { kind: "claimed"; claim: CisPipelineClaim }
  | { kind: "busy" | "unavailable" };

export interface CisPipelineActivity {
  rowCount: number;
  liveClaim: { filePath: string; fileIndex: number; expiresAt: string } | null;
  lastActivityAt: string | null;
}

export interface CisPipelineDailyCounts {
  lead: number;
  global: number;
}

export interface CisPipelineResumeCandidate {
  documentId: string;
  hop: number;
}

export async function claimCisPipelineFile(input: {
  documentId: string;
  leadId: string | null;
  filePath: string;
  fileIndex: number;
  hop: number;
}): Promise<ClaimResult> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return { kind: "unavailable" };
    const now = new Date();
    const expires = new Date(now.getTime() + CIS_PIPELINE_LEASE_TTL_MS);
    await expireStaleCisPipelineClaims(input.documentId);
    const { data, error } = await svc
      .from("cis_statement_pipeline_steps")
      .insert({
        document_id: input.documentId,
        lead_id: input.leadId,
        file_path: input.filePath,
        file_index: input.fileIndex,
        hop: input.hop,
        outcome: "claimed",
        claimed_at: now.toISOString(),
        lease_expires_at: expires.toISOString(),
      })
      .select("id, document_id, lead_id, file_path, file_index")
      .maybeSingle();
    if (error || !data) {
      if (error?.code === "23505") return { kind: "busy" };
      console.error("[cis-pipeline] claim failed", { error: error?.message });
      return { kind: "unavailable" };
    }
    return {
      kind: "claimed",
      claim: {
        id: String(data.id),
        documentId: String(data.document_id),
        leadId: data.lead_id ? String(data.lead_id) : null,
        filePath: String(data.file_path),
        fileIndex: Number(data.file_index),
      },
    };
  } catch (error) {
    console.error("[cis-pipeline] claim threw", {
      error: error instanceof Error ? error.message : String(error),
    });
    return { kind: "unavailable" };
  }
}

export async function finishCisPipelineStep(
  id: string,
  outcome: "succeeded" | "failed" | "held" | "stopped",
  reason: string | null,
): Promise<boolean> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return false;
    const { error } = await svc
      .from("cis_statement_pipeline_steps")
      .update({ outcome, reason, finished_at: new Date().toISOString() })
      .eq("id", id)
      .eq("outcome", "claimed");
    if (error) {
      console.error("[cis-pipeline] finish failed", { error: error.message });
      return false;
    }
    return true;
  } catch (error) {
    console.error("[cis-pipeline] finish threw", {
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

export async function expireStaleCisPipelineClaims(
  documentId: string,
): Promise<void> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return;
    const { error } = await svc
      .from("cis_statement_pipeline_steps")
      .update({
        outcome: "expired",
        reason: "lease_expired",
        finished_at: new Date().toISOString(),
      })
      .eq("document_id", documentId)
      .eq("outcome", "claimed")
      .lt("lease_expires_at", new Date().toISOString());
    if (error)
      console.error("[cis-pipeline] expiry failed", { error: error.message });
  } catch (error) {
    console.error("[cis-pipeline] expiry threw", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function readCisPipelineActivity(
  documentId: string,
): Promise<CisPipelineActivity | null> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return null;
    const { data, error } = await svc
      .from("cis_statement_pipeline_steps")
      .select(
        "created_at, finished_at, outcome, file_path, file_index, lease_expires_at",
      )
      .eq("document_id", documentId);
    if (error) {
      console.error("[cis-pipeline] activity read failed", {
        error: error.message,
      });
      return null;
    }
    let lastActivityAt: string | null = null;
    let liveClaim: CisPipelineActivity["liveClaim"] = null;
    const now = Date.now();
    for (const row of data ?? []) {
      const at = row.finished_at ?? row.created_at;
      if (!lastActivityAt || at > lastActivityAt) lastActivityAt = at;
      if (
        row.outcome === "claimed" &&
        new Date(row.lease_expires_at).getTime() > now
      ) {
        liveClaim = {
          filePath: String(row.file_path),
          fileIndex: Number(row.file_index),
          expiresAt: String(row.lease_expires_at),
        };
      }
    }
    return { rowCount: data?.length ?? 0, liveClaim, lastActivityAt };
  } catch (error) {
    console.error("[cis-pipeline] activity read threw", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

export async function readCisPipelineDailyCounts(
  leadId: string | null,
): Promise<CisPipelineDailyCounts | null> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return null;
    const since = new Date();
    since.setUTCHours(0, 0, 0, 0);
    const globalQuery = svc
      .from("cis_statement_pipeline_steps")
      .select("id")
      .gte("created_at", since.toISOString());
    const leadQuery = leadId
      ? svc
          .from("cis_statement_pipeline_steps")
          .select("id")
          .eq("lead_id", leadId)
          .gte("created_at", since.toISOString())
      : null;
    const [global, lead] = await Promise.all([globalQuery, leadQuery]);
    if (global.error || lead?.error) return null;
    return { global: global.data?.length ?? 0, lead: lead?.data?.length ?? 0 };
  } catch (error) {
    console.error("[cis-pipeline] daily cap read threw", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** Find quiet submissions whose previous dispatch may have been lost. */
export async function listStalledCisPipelineDocuments(): Promise<
  CisPipelineResumeCandidate[] | null
> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return null;
    const { data, error } = await svc
      .from("cis_statement_pipeline_steps")
      .select(
        "document_id, hop, outcome, lease_expires_at, created_at, finished_at",
      )
      .order("created_at", { ascending: false })
      .limit(1000);
    if (error) {
      console.error("[cis-pipeline] sweep read failed", {
        error: error.message,
      });
      return null;
    }
    const now = Date.now();
    const byDocument = new Map<
      string,
      { latest: number; hop: number; live: boolean }
    >();
    for (const row of data ?? []) {
      const id = String(row.document_id);
      const at = Date.parse(String(row.finished_at ?? row.created_at));
      const current = byDocument.get(id);
      if (!current || at > current.latest) {
        byDocument.set(id, {
          latest: at,
          hop: Number(row.hop) + 1,
          live:
            row.outcome === "claimed" &&
            Date.parse(String(row.lease_expires_at)) > now,
        });
      }
    }
    return [...byDocument.entries()]
      .filter(
        ([, state]) =>
          !state.live && now - state.latest >= CIS_PIPELINE_STALL_AFTER_MS,
      )
      .slice(0, MAX_CIS_PIPELINE_RESUMES_PER_SWEEP)
      .map(([documentId, state]) => ({ documentId, hop: state.hop }));
  } catch (error) {
    console.error("[cis-pipeline] sweep threw", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

export function withinCisPipelineCaps(input: {
  stepsForSubmission: number;
  stepsForLeadToday: number;
  stepsToday: number;
  hop: number;
}): boolean {
  return (
    input.stepsForSubmission < MAX_CIS_PIPELINE_STEPS_PER_SUBMISSION &&
    input.stepsForLeadToday < MAX_CIS_PIPELINE_STEPS_PER_LEAD_DAY &&
    input.stepsToday < MAX_CIS_PIPELINE_STEPS_PER_DAY &&
    // Hop counts all claims in this submission. Chain depth is checked by the
    // runner separately and resets when the sweep starts a new invocation.
    input.hop < MAX_CIS_PIPELINE_STEPS_PER_SUBMISSION
  );
}
