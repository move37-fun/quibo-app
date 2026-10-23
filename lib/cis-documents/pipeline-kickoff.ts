import {
  AUTO_PIPELINE_ENABLED,
  CIS_PIPELINE_STEP_PATH,
  isCisAiAdmissionEnabled,
  isDurableStatementQueueEnabled,
} from "@/config/auto-pipeline";
import { readEnv } from "@/lib/env";
import { getPipelineBaseUrl } from "@/lib/pipeline/base-url";
import { enqueueStatementWork } from "@/lib/pipeline/queue-dispatch";
import { prepareCisPipelineDispatch } from "./pipeline-queue";

export async function kickOffCisStatementPipeline(
  documentId: string,
): Promise<void> {
  if (!AUTO_PIPELINE_ENABLED) return;
  const reserved = isCisAiAdmissionEnabled()
    ? await prepareCisPipelineDispatch(documentId, 0)
    : { kind: "ready" as const, hop: 0 };
  if (reserved.kind !== "ready") return;
  if (isDurableStatementQueueEnabled()) {
    const queued = await enqueueStatementWork({
      version: 1,
      kind: "cis_document",
      documentId,
      hop: reserved.hop,
    });
    if (!queued)
      console.error("[cis-pipeline] queue kickoff failed", { documentId });
    return;
  }
  const base = await getPipelineBaseUrl();
  const token = readEnv("PIPELINE_TOKEN");
  const apiKey = readEnv("ANTHROPIC_API_KEY");
  if (!base || !token || !apiKey) return;
  try {
    const response = await fetch(`${base}${CIS_PIPELINE_STEP_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ documentId, hop: reserved.hop, chainDepth: 0 }),
    });
    if (!response.ok) {
      console.error("[cis-pipeline] kickoff refused", {
        status: response.status,
      });
      return;
    }
    const body = (await response.json().catch(() => null)) as {
      scheduled?: unknown;
    } | null;
    if (body?.scheduled !== true)
      console.error("[cis-pipeline] kickoff not scheduled");
  } catch (error) {
    console.error("[cis-pipeline] kickoff threw", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
