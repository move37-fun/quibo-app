import { findParseDocumentByPath } from "@/lib/documents/parse-store";
import { getServiceSupabase } from "@/lib/supabase/server";

const TABLE = "document_pipeline_steps";

export const CIS_PIPELINE_LEASE_TTL_MS = 840_000;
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
  | { kind: "busy" | "blocked" | "unavailable" };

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
    const file = await findParseDocumentByPath(
      "cis-statements",
      input.filePath,
      svc,
    );
    if (
      file?.documentType !== "cis" ||
      (input.leadId && file.leadId !== input.leadId)
    )
      return { kind: "unavailable" };
    const { data, error } = await svc.rpc("claim_canonical_cis_pipeline_file", {
      p_upload_link_id: input.documentId,
      p_document_id: file.id,
      p_file_index: input.fileIndex,
      p_hop: input.hop,
    });
    if (error || !data) {
      if (error?.code === "23505") return { kind: "busy" };
      console.error("[cis-pipeline] claim failed", { error: error?.message });
      return { kind: "unavailable" };
    }
    if (data.kind === "busy" || data.kind === "blocked")
      return { kind: data.kind };
    if (data.kind !== "claimed" || !data.id || data.documentId !== file.id)
      return { kind: "unavailable" };
    return {
      kind: "claimed",
      claim: {
        id: String(data.id),
        documentId: String(data.documentId),
        leadId: data.leadId ? String(data.leadId) : null,
        filePath: String(data.filePath),
        fileIndex: Number(data.fileIndex),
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
      .from(TABLE)
      .update({
        outcome,
        detail: reason,
        finished_at: new Date().toISOString(),
      })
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
      .from(TABLE)
      .update({
        outcome: "expired",
        detail: "lease_expired",
        finished_at: new Date().toISOString(),
      })
      .eq("upload_link_id", documentId)
      .eq("step", "cis_parse")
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
      .from(TABLE)
      .select(
        "created_at, finished_at, outcome, file_path, file_index, lease_expires_at",
      )
      .eq("upload_link_id", documentId)
      .eq("step", "cis_parse");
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
      .from(TABLE)
      .select("id")
      .eq("step", "cis_parse")
      .gte("created_at", since.toISOString());
    const leadQuery = leadId
      ? svc
          .from(TABLE)
          .select("id")
          .eq("step", "cis_parse")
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
      .from(TABLE)
      .select(
        "upload_link_id, hop, outcome, lease_expires_at, created_at, finished_at",
      )
      .eq("step", "cis_parse")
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
      const id = String(row.upload_link_id);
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
