/** Observe each SDK attempt without reading financial content or changing provider retry semantics. */
import "server-only";
import Anthropic, { type Middleware } from "@anthropic-ai/sdk";
import { isUuid } from "@/lib/admin/audit-fields";
import { normalizeAiUsage, quoteAiUsage } from "@/lib/ai-costs/pricing";
import { type AiRequestLedger, getAiRequestLedger } from "@/lib/ai-costs/store";
import type {
  AiCostContext,
  AiPricingProfile,
  AiStage,
  FinishAiRequest,
} from "@/lib/ai-costs/types";

/** Capture cost even when the response will subsequently be refused, truncated or rejected by a parser. */
export async function createTrackedMessage(
  input: {
    apiKey: string;
    context: AiCostContext;
    stage: AiStage;
    params: Anthropic.MessageStreamParams;
  },
  dependencies: { ledger?: AiRequestLedger; fetch?: typeof fetch } = {},
): Promise<Anthropic.Message> {
  if (
    !input.context ||
    !isUuid(input.context.leadId) ||
    [
      input.context.documentId,
      input.context.batchId,
      input.context.testRunId,
    ].some((id) => id !== undefined && !isUuid(id))
  )
    throw new Error("AI cost attribution unavailable");
  const ledger = dependencies.ledger ?? getAiRequestLedger();
  const operationId = crypto.randomUUID();
  let activeId: string | null = null;
  const finished = new Set<string>();
  const unknownProfile: AiPricingProfile = {
    serviceTier: null,
    inferenceGeo: null,
    speed: "standard",
    hasServerToolCharges: false,
  };
  const diagnostic = (id: string) =>
    console.error("[ai-costs] request evidence unavailable", { requestId: id });
  const finish = async (result: FinishAiRequest) => {
    if (finished.has(result.id)) return;
    finished.add(result.id);
    try {
      if (!(await ledger.finish(result))) diagnostic(result.id);
    } catch {
      diagnostic(result.id);
    }
  };
  const failed = (id: string, errorCode: FinishAiRequest["errorCode"]) =>
    finish({
      id,
      state: "failed",
      completedAt: new Date().toISOString(),
      returnedModel: null,
      messageId: null,
      stopReason: null,
      errorCode,
      usage: null,
      profile: unknownProfile,
      quote: { status: "unavailable", reason: "usage_unknown" },
    });
  const middleware: Middleware = async (request, next) => {
    const id = crypto.randomUUID();
    // A plain local Error is non-retryable middleware failure; no provider call has happened.
    try {
      await ledger.begin({
        id,
        operationId,
        attemptNumber: Number(
          request.headers.get("x-stainless-retry-count") ?? 0,
        ),
        context: { ...input.context },
        stage: input.stage,
        requestedModel: input.params.model,
        startedAt: new Date().toISOString(),
      });
    } catch {
      throw new Error("AI cost tracking unavailable");
    }
    activeId = id;
    let response: Response;
    try {
      response = await next(request);
    } catch (error) {
      await failed(id, "connection_error");
      throw error;
    }
    try {
      if (
        !(await ledger.observe({
          id,
          httpStatus: response.status,
          providerRequestId: response.headers.get("request-id"),
        }))
      )
        diagnostic(id);
    } catch {
      diagnostic(id);
    }
    if (!response.ok) await failed(id, "http_error");
    return response;
  };
  // SDK debug logging can carry request bodies; our diagnostics contain identifiers only.
  const client = new Anthropic({
    apiKey: input.apiKey,
    middleware: [middleware],
    logLevel: "off",
    ...(dependencies.fetch ? { fetch: dependencies.fetch } : {}),
  });
  let message: Anthropic.Message;
  try {
    message = await client.messages.stream(input.params).finalMessage();
  } catch (error) {
    if (activeId && !finished.has(activeId))
      await failed(activeId, "stream_interrupted");
    throw error;
  }
  if (activeId) {
    const usage = normalizeAiUsage(message.usage);
    const profile: AiPricingProfile = {
      serviceTier: message.usage?.service_tier ?? null,
      inferenceGeo: message.usage?.inference_geo ?? null,
      speed: (input.params as { speed?: string }).speed ?? "standard",
      hasServerToolCharges: Object.values(
        message.usage?.server_tool_use ?? {},
      ).some((value) => value !== 0),
    };
    await finish({
      id: activeId,
      state: "completed",
      completedAt: new Date().toISOString(),
      returnedModel: message.model,
      messageId: message.id,
      stopReason: message.stop_reason,
      errorCode: null,
      usage,
      profile,
      quote: quoteAiUsage(message.model, usage, profile),
    });
  }
  return message;
}
