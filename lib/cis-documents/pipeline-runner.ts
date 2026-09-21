import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import {
  AUTO_PIPELINE_ENABLED,
  CIS_PIPELINE_STEP_PATH,
} from "@/config/auto-pipeline";
import { logAdminAction } from "@/lib/admin/audit";
import { createSignedUrl } from "@/lib/admin/files";
import {
  PARSE_MODEL,
  sendCisStatementForParse,
} from "@/lib/anthropic/parse-statement";
import { readEnv } from "@/lib/env";
import { notifyOpsPipelineStalled } from "@/lib/ops/notify";
import {
  parseCisStatementResponse,
  reconcileCisStatement,
} from "@/lib/statement-parse/cis-statement";
import { getCisParseTarget } from "./parse-target";
import {
  getParsedCisStatementsForDocument,
  recordParsedCisStatement,
} from "./parsed-store";
import {
  claimCisPipelineFile,
  finishCisPipelineStep,
  MAX_CIS_PIPELINE_CHAIN_DEPTH,
  readCisPipelineActivity,
  readCisPipelineDailyCounts,
  withinCisPipelineCaps,
} from "./pipeline-lease";
import {
  selectFirstOutstandingCisFile,
  summarizeCisFiles,
} from "./pipeline-status";

export async function dispatchNextCisHop(
  documentId: string,
  hop: number,
  chainDepth: number,
) {
  const base = readEnv("BASE_URL")?.replace(/\/+$/, "");
  const token = readEnv("PIPELINE_TOKEN");
  if (!base || !token || !readEnv("ANTHROPIC_API_KEY")) return false;
  try {
    const response = await fetch(`${base}${CIS_PIPELINE_STEP_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ documentId, hop, chainDepth }),
    });
    if (!response.ok) return false;
    const body = (await response.json().catch(() => null)) as {
      scheduled?: unknown;
    } | null;
    return body?.scheduled === true;
  } catch (error) {
    console.error("[cis-pipeline] next hop dispatch threw", {
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

export async function advanceCisPipeline(input: {
  documentId: string;
  hop: number;
  chainDepth?: number;
}): Promise<void> {
  if (
    !AUTO_PIPELINE_ENABLED ||
    !AI_PARSE_ENABLED ||
    !readEnv("ANTHROPIC_API_KEY")
  )
    return;
  const chainDepth = input.chainDepth ?? 0;
  if (chainDepth >= MAX_CIS_PIPELINE_CHAIN_DEPTH) return;

  const targetResult = await getCisParseTarget(input.documentId);
  if (!targetResult.ok) {
    await notifyOpsPipelineStalled({
      batchId: input.documentId,
      leadId: null,
      reason:
        targetResult.reason === "read_failed"
          ? "cis_target_unreadable"
          : "cis_document_missing",
    });
    return;
  }
  const target = targetResult.target;
  const rows = await getParsedCisStatementsForDocument(input.documentId);
  const activity = await readCisPipelineActivity(input.documentId);
  const daily = await readCisPipelineDailyCounts(target.leadId);
  if (!rows || !activity || !daily) return;
  if (
    !withinCisPipelineCaps({
      stepsForSubmission: activity.rowCount,
      stepsForLeadToday: daily.lead,
      stepsToday: daily.global,
      hop: input.hop,
    })
  ) {
    await notifyOpsPipelineStalled({
      batchId: input.documentId,
      leadId: target.leadId,
      reason: "cis_pipeline_cap_exceeded",
    });
    return;
  }
  if (activity.liveClaim) return;

  const statuses = summarizeCisFiles(
    target.files.map((file) => ({ name: file.name, path: file.path || null })),
    rows,
    null,
  );
  const fileIndex = selectFirstOutstandingCisFile(statuses, new Set());
  if (fileIndex === null) return;
  const file = target.files[fileIndex];
  if (!file.path) return;

  const claim = await claimCisPipelineFile({
    documentId: input.documentId,
    leadId: target.leadId,
    filePath: file.path,
    fileIndex,
    hop: input.hop,
  });
  if (claim.kind !== "claimed") return;

  const stop = async (
    reason: string,
    report?: {
      outcome: "reconciled" | "failed";
      reconCode: string | null;
      detail: string | null;
      parsed: Parameters<typeof recordParsedCisStatement>[0]["parsed"];
      usage: { inputTokens: number; outputTokens: number } | null;
    },
  ) => {
    if (report) {
      const stored = await recordParsedCisStatement({
        documentId: input.documentId,
        leadId: target.leadId,
        filePath: file.path,
        model: PARSE_MODEL,
        ...report,
      });
      if (!stored) {
        await finishCisPipelineStep(
          claim.claim.id,
          "stopped",
          "persistence_failed",
        );
        await notifyOpsPipelineStalled({
          batchId: input.documentId,
          leadId: target.leadId,
          reason: "cis_persistence_failed",
        });
        return false;
      }
    }
    await finishCisPipelineStep(
      claim.claim.id,
      reason === "reconciled" ? "succeeded" : "failed",
      reason,
    );
    return true;
  };

  const url = await createSignedUrl("cis-statements", file.path);
  if (!url) {
    await stop("file_unavailable", {
      outcome: "failed",
      reconCode: "file_unavailable",
      detail: "Could not read the stored file.",
      parsed: null,
      usage: null,
    });
    return;
  }
  const response = await fetch(url);
  if (!response.ok) {
    await stop("file_unavailable", {
      outcome: "failed",
      reconCode: "file_unavailable",
      detail: "Could not read the stored file.",
      parsed: null,
      usage: null,
    });
    return;
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const mime =
    file.type || response.headers.get("content-type")?.split(";")[0] || "";
  const audited = await logAdminAction({
    action: "statements_parsed",
    actor: null,
    systemActor: true,
    subjectType: "file",
    subjectId: "cis-statement-file",
    leadId: target.leadId,
    metadata: { bytes: bytes.byteLength, mime, model: PARSE_MODEL },
  });
  if (!audited) {
    await finishCisPipelineStep(claim.claim.id, "stopped", "audit_unavailable");
    await notifyOpsPipelineStalled({
      batchId: input.documentId,
      leadId: target.leadId,
      reason: "cis_audit_unavailable",
    });
    return;
  }
  const sent = await sendCisStatementForParse({
    bytes,
    mime,
    apiKey: readEnv("ANTHROPIC_API_KEY") ?? "",
  });
  if (!sent.ok) {
    await stop("transport_failed", {
      outcome: "failed",
      reconCode: "transport_failed",
      detail: "The document could not be checked.",
      parsed: null,
      usage: null,
    });
    return;
  }
  const parsed = parseCisStatementResponse(sent.text);
  if (!parsed.ok) {
    await stop("invalid_response", {
      outcome: "failed",
      reconCode: "invalid_response",
      detail: "The document could not be checked.",
      parsed: null,
      usage: sent.usage,
    });
    return;
  }
  const reconciled = reconcileCisStatement(parsed.value);
  if (reconciled.status === "unreconciled") {
    await stop(reconciled.issues[0]?.code ?? "unreconciled", {
      outcome: "failed",
      reconCode: reconciled.issues[0]?.code ?? "unreconciled",
      detail: reconciled.issues[0]?.detail ?? null,
      parsed: reconciled.statement,
      usage: sent.usage,
    });
    return;
  }
  const stored = await stop("reconciled", {
    outcome: "reconciled",
    reconCode: null,
    detail: null,
    parsed: reconciled.statement,
    usage: sent.usage,
  });
  if (!stored) return;
  if (
    !(await dispatchNextCisHop(input.documentId, input.hop + 1, chainDepth + 1))
  ) {
    await notifyOpsPipelineStalled({
      batchId: input.documentId,
      leadId: target.leadId,
      reason: "cis_dispatch_failed",
    });
  }
}
