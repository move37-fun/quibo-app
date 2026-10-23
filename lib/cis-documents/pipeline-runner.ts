import { AI_PARSE_ENABLED, isAiParseEnabled } from "@/config/ai-parse";
import {
  AUTO_PIPELINE_ENABLED,
  CIS_PIPELINE_STEP_PATH,
  isAutoPipelineEnabled,
  isCisAiAdmissionEnabled,
} from "@/config/auto-pipeline";
import { logAdminAction } from "@/lib/admin/audit";
import { createSignedUrl } from "@/lib/admin/files";
import { resolveLivePromptVersion } from "@/lib/ai-testing/prompts";
import {
  PARSE_MODEL,
  sendCisStatementForParse,
} from "@/lib/anthropic/parse-statement";
import { readEnv } from "@/lib/env";
import { runStatementAiStep } from "@/lib/pipeline/ai-step-deadline";
import { cancelUnusedAiAdmission } from "@/lib/pipeline/ai-transmission-guard";
import { getPipelineBaseUrl } from "@/lib/pipeline/base-url";
import { enqueueStatementWork } from "@/lib/pipeline/queue-dispatch";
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
  nextCisPipelineChainDepth,
  readCisPipelineActivity,
  readCisPipelineDailyCounts,
  withinCisPipelineCaps,
} from "./pipeline-lease";
import {
  blockCisPipelineWork,
  markCisPipelineNext,
  retireCisPipelineWork,
} from "./pipeline-queue";
import {
  selectFirstOutstandingCisFile,
  summarizeCisFiles,
} from "./pipeline-status";

export async function dispatchNextCisHop(
  documentId: string,
  hop: number,
  chainDepth: number,
  origin?: string,
) {
  const base = await getPipelineBaseUrl(origin);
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

type CisPipelineInput = {
  documentId: string;
  hop: number;
  chainDepth?: number;
};
type CisQueueOutcome = "done" | "next" | "review" | "retry";
export function advanceCisPipeline(
  input: CisPipelineInput & { queueMode: true },
): Promise<CisQueueOutcome>;
export function advanceCisPipeline(
  input: CisPipelineInput & { queueMode?: false },
): Promise<undefined>;
export async function advanceCisPipeline(
  input: CisPipelineInput & { queueMode?: boolean },
): Promise<CisQueueOutcome | undefined> {
  const queueMode = input.queueMode === true;
  const outcome = (value: "done" | "next" | "review" | "retry") =>
    queueMode ? value : undefined;
  if (
    !(AUTO_PIPELINE_ENABLED || isAutoPipelineEnabled()) ||
    !(AI_PARSE_ENABLED || isAiParseEnabled()) ||
    !readEnv("ANTHROPIC_API_KEY")
  )
    return outcome("retry");
  const origin = queueMode ? undefined : await getPipelineBaseUrl();
  const controlled = isCisAiAdmissionEnabled();
  const chainDepth = input.chainDepth ?? 0;
  if (!queueMode && chainDepth >= MAX_CIS_PIPELINE_CHAIN_DEPTH)
    return outcome("done");

  const targetResult = await getCisParseTarget(input.documentId);
  if (!targetResult.ok) {
    // ⚠️ Logged, not alerted. Every stop in this function used to raise an ops SMS
    // and had no console line of its own; the alerts went (Sep 2026), so these logs
    // are the only remaining trace and a Worker's console is gone in minutes.
    console.error("[cis-pipeline] parse target unavailable; stopping", {
      documentId: input.documentId,
      reason: targetResult.reason,
    });
    return outcome(targetResult.reason === "read_failed" ? "retry" : "done");
  }
  const target = targetResult.target;
  const rows = await getParsedCisStatementsForDocument(input.documentId);
  const activity = await readCisPipelineActivity(input.documentId);
  const daily = controlled
    ? null
    : await readCisPipelineDailyCounts(target.leadId);
  if (!rows || !activity || (!controlled && !daily)) return outcome("retry");
  if (
    !controlled &&
    daily &&
    !withinCisPipelineCaps({
      stepsForSubmission: activity.rowCount,
      stepsForLeadToday: daily.lead,
      stepsToday: daily.global,
      hop: input.hop,
    })
  ) {
    console.error("[cis-pipeline] cap exceeded; stopping", {
      documentId: input.documentId,
    });
    return outcome("done");
  }
  if (activity.liveClaim) return outcome("done");

  const statuses = summarizeCisFiles(
    target.files.map((file) => ({ name: file.name, path: file.path || null })),
    rows,
    null,
  );
  const fileIndex = selectFirstOutstandingCisFile(statuses, new Set());
  if (fileIndex === null) {
    if (controlled) await retireCisPipelineWork(input.documentId);
    return outcome("done");
  }
  const file = target.files[fileIndex];
  if (!file.path) return outcome("done");

  const claim = await claimCisPipelineFile({
    documentId: input.documentId,
    leadId: target.leadId,
    filePath: file.path,
    fileIndex,
    hop: input.hop,
  });
  if (claim.kind !== "claimed")
    return outcome(claim.kind === "unavailable" ? "retry" : "done");

  try {
    let promptText: string | null = null;
    const stop = async (
      reason: string,
      report?: {
        outcome: "reconciled" | "failed";
        reconCode: string | null;
        detail: string | null;
        parsed: Parameters<typeof recordParsedCisStatement>[0]["parsed"];
        usage: { inputTokens: number; outputTokens: number } | null;
      },
      deferFinish = false,
    ) => {
      if (report) {
        const stored = await recordParsedCisStatement({
          documentId: input.documentId,
          leadId: target.leadId,
          filePath: file.path,
          model: PARSE_MODEL,
          promptText,
          ...report,
        });
        if (!stored) {
          if (!deferFinish)
            await finishCisPipelineStep(
              claim.claim.id,
              "stopped",
              "persistence_failed",
            );
          console.error("[cis-pipeline] persistence failed; stopping", {
            documentId: input.documentId,
          });
          return false;
        }
      }
      if (!deferFinish)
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
      return outcome("done");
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
      return outcome("done");
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    const mime =
      file.type || response.headers.get("content-type")?.split(";")[0] || "";
    const promptVersion = file.batchId
      ? await resolveLivePromptVersion("cis_parse", file.batchId)
      : null;
    if (!promptVersion) {
      await stop("prompt_unavailable", {
        outcome: "failed",
        reconCode: "prompt_unavailable",
        detail: "Pinned AI prompt unavailable",
        parsed: null,
        usage: null,
      });
      return outcome("done");
    }
    promptText = promptVersion.text;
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
      await finishCisPipelineStep(
        claim.claim.id,
        "stopped",
        "audit_unavailable",
      );
      console.error("[cis-pipeline] audit unavailable; stopping", {
        documentId: input.documentId,
      });
      return outcome("retry");
    }
    if (!target.leadId || !file.id) {
      await finishCisPipelineStep(
        claim.claim.id,
        "stopped",
        "file_identity_unavailable",
      );
      return outcome("retry");
    }
    const execution = await runStatementAiStep({
      documentId: file.id,
      leadId: target.leadId,
      family: "cis",
      sha256: file.sha256 ?? null,
      claimId: claim.claim.id,
      hasSavedResult: async () => false,
      work: async (signal) => {
        const sent = await sendCisStatementForParse({
          costContext: {
            leadId: target.leadId as string,
            documentId: file.id,
            batchId: file.batchId,
            ...(controlled ? { admissionId: claim.claim.id } : {}),
          },
          bytes,
          mime,
          apiKey: readEnv("ANTHROPIC_API_KEY") ?? "",
          promptVersion,
          signal,
          document: {
            id: file.id ?? "",
            name: file.name,
            mime,
            sizeBytes: bytes.byteLength,
            sha256: file.sha256 ?? "",
          },
        });
        if (!sent.ok) {
          await stop(
            "transport_failed",
            {
              outcome: "failed",
              reconCode: "transport_failed",
              detail: "The document could not be checked.",
              parsed: null,
              usage: null,
            },
            true,
          );
          return { reason: "transport_failed" };
        }
        const parsed = parseCisStatementResponse(sent.text);
        if (!parsed.ok) {
          await stop(
            "invalid_response",
            {
              outcome: "failed",
              reconCode: "invalid_response",
              detail: "The document could not be checked.",
              parsed: null,
              usage: sent.usage,
            },
            true,
          );
          return { reason: "invalid_response" };
        }
        const reconciled = reconcileCisStatement(parsed.value);
        if (reconciled.status === "unreconciled") {
          const reason = reconciled.issues[0]?.code ?? "unreconciled";
          await stop(
            reason,
            {
              outcome: "failed",
              reconCode: reason,
              detail: reconciled.issues[0]?.detail ?? null,
              parsed: reconciled.statement,
              usage: sent.usage,
            },
            true,
          );
          return { reason };
        }
        const stored = await stop(
          "reconciled",
          {
            outcome: "reconciled",
            reconCode: null,
            detail: null,
            parsed: reconciled.statement,
            usage: sent.usage,
          },
          true,
        );
        return { reason: stored ? "reconciled" : "persistence_failed" };
      },
    });
    if (execution.kind === "needs_review") {
      await finishCisPipelineStep(claim.claim.id, "held", "uncertain_ai");
      if (controlled) await blockCisPipelineWork(input.documentId);
      return outcome("review");
    }
    const reason = execution.value.reason;
    await finishCisPipelineStep(
      claim.claim.id,
      reason === "reconciled" ? "succeeded" : "failed",
      reason,
    );
    if (reason !== "reconciled") {
      if (controlled) await retireCisPipelineWork(input.documentId);
      return outcome("done");
    }
    if (controlled) await markCisPipelineNext(input.documentId, input.hop + 1);
    if (queueMode) {
      const queued = await enqueueStatementWork({
        version: 1,
        kind: "cis_document",
        documentId: input.documentId,
        hop: input.hop + 1,
      });
      return outcome(queued ? "next" : "retry");
    }
    // Workers leave the next file to their sweep. Next dev has no cron, so reset
    // only its chain depth; hop and all submission/daily claim caps still apply.
    const nextChainDepth = nextCisPipelineChainDepth(
      chainDepth,
      process.env.NODE_ENV === "development",
    );
    if (nextChainDepth === null) return outcome("done");
    if (
      !(await dispatchNextCisHop(
        input.documentId,
        input.hop + 1,
        nextChainDepth,
        origin,
      ))
    ) {
      console.error("[cis-pipeline] next hop dispatch failed", {
        documentId: input.documentId,
        hop: input.hop + 1,
      });
      return outcome("retry");
    }
    return outcome("next");
  } finally {
    // A no-send refusal cannot occupy a physical slot until its crash expiry.
    // The SQL cancellation function leaves transmitted requests untouched.
    if (controlled) await cancelUnusedAiAdmission(claim.claim.id);
  }
}

export async function advanceCisQueueStep(input: {
  documentId: string;
  hop: number;
}): Promise<"done" | "next" | "review" | "retry"> {
  return advanceCisPipeline({ ...input, queueMode: true });
}
