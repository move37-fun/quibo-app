import "server-only";
import type { BeginAiRequest } from "@/lib/ai-costs/types";
import { getServiceSupabase } from "@/lib/supabase/server";
import { alertStaffForAiHold } from "./ai-admission-alert";
import type { DocumentFamily } from "./processing-hold";

export type GuardedBeginInput = BeginAiRequest & { sha256: string | null };
export type GuardedBeginResult = "begun" | "already_done" | "needs_review";

export type AiAdmissionOutcome =
  | "waiting_capacity"
  | "budget_hold"
  | "provider_hold"
  | "needs_review"
  | "unavailable";

export class AiAdmissionError extends Error {
  constructor(readonly outcome: AiAdmissionOutcome) {
    super(`AI admission ${outcome}`);
  }
}

export async function prepareAiAdmission(
  input: BeginAiRequest & { maxTokens: number },
) {
  const service = getServiceSupabase();
  if (!service) throw new AiAdmissionError("unavailable");
  const { data, error } = await service.rpc("prepare_statement_ai_admission", {
    p_id: input.id,
    p_lead_id: input.context.leadId,
    p_batch_id: input.context.batchId ?? null,
    p_document_id: input.context.documentId ?? null,
    p_stage: input.stage,
    p_model: input.requestedModel,
    p_max_tokens: input.maxTokens,
  });
  if (data?.kind === "budget_hold" || data?.kind === "provider_hold")
    await alertStaffForAiHold(data.kind);
  if (error || !data || data.kind !== "prepared")
    throw new AiAdmissionError(
      ["waiting_capacity", "budget_hold", "provider_hold"].includes(data?.kind)
        ? data.kind
        : "unavailable",
    );
}

/** Release only an unused reservation; a transmitted request is never released here. */
export async function cancelUnusedAiAdmission(id: string) {
  try {
    const service = getServiceSupabase();
    if (!service) return;
    const { error } = await service.rpc("cancel_statement_ai_admission", {
      p_id: id,
    });
    if (!error) return;
    console.error("[ai-admission] unused reservation release failed", {
      admissionId: id,
      error: error.message,
    });
  } catch (error) {
    console.error("[ai-admission] unused reservation release threw", {
      admissionId: id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function bankExecutionRequest(input: GuardedBeginInput, controlled: boolean) {
  return {
    p_execution_id: input.context.bankParseExecutionId,
    p_controlled: controlled,
    p_request: {
      id: input.id,
      operationId: input.operationId,
      attemptNumber: input.attemptNumber,
      documentId: input.context.documentId,
      leadId: input.context.leadId,
      batchId: input.context.batchId ?? null,
      stage: input.stage,
      requestedModel: input.requestedModel,
      startedAt: input.startedAt,
      sha256: input.sha256,
    },
  };
}

/** The admission and evidence row become transmitted in one SQL transaction. */
export async function beginControlledAiRequest(input: GuardedBeginInput) {
  const service = getServiceSupabase();
  if (!service) throw new AiAdmissionError("unavailable");
  const category = input.stage === "merchant_category";
  const bankExecution =
    input.stage === "bank_parse" && input.context.bankParseExecutionId;
  const { data, error } = await service.rpc(
    bankExecution
      ? "begin_bank_execution_request"
      : category
        ? "begin_controlled_category_request"
        : "begin_controlled_statement_request",
    bankExecution
      ? bankExecutionRequest(input, true)
      : category
        ? {
            p_request_id: input.id,
            p_operation_id: input.operationId,
            p_attempt_number: input.attemptNumber,
            p_lead_id: input.context.leadId,
            p_batch_id: input.context.batchId,
            p_requested_model: input.requestedModel,
            p_started_at: input.startedAt,
            p_review_audit_id: input.context.categoryReviewAuditId ?? null,
          }
        : {
            p_request_id: input.id,
            p_operation_id: input.operationId,
            p_attempt_number: input.attemptNumber,
            p_document_id: input.context.documentId,
            p_lead_id: input.context.leadId,
            p_batch_id: input.context.batchId ?? null,
            p_stage: input.stage,
            p_requested_model: input.requestedModel,
            p_started_at: input.startedAt,
            p_sha256: input.sha256,
          },
  );
  if (error || !data || data.kind !== "begun")
    throw new AiAdmissionError(
      data?.kind === "needs_review" ? "needs_review" : "unavailable",
    );
}

export async function assessStatementTransmission(input: {
  documentId: string;
  leadId: string;
  family: DocumentFamily;
  sha256: string | null;
  hasSavedResult: boolean;
}): Promise<"safe_to_send" | "already_done" | "needs_review"> {
  if (input.hasSavedResult) return "already_done";
  const service = getServiceSupabase();
  if (!service) throw new Error("AI transmission authorization unavailable");
  const { data, error } = await service.rpc("assess_statement_transmission", {
    p_document_id: input.documentId,
    p_lead_id: input.leadId,
    p_family: input.family,
    p_sha256: input.sha256,
  });
  if (error || !data || !["safe_to_send", "needs_review"].includes(data.kind))
    throw new Error("AI transmission authorization unavailable");
  return data.kind as "safe_to_send" | "needs_review";
}

/** The RPC checks old requests and inserts the new ledger row under one lock. */
export async function beginGuardedStatementRequest(
  input: GuardedBeginInput,
): Promise<GuardedBeginResult> {
  const service = getServiceSupabase();
  if (!service || !input.context.documentId)
    throw new Error("AI transmission authorization unavailable");
  const bankExecution =
    input.stage === "bank_parse" && input.context.bankParseExecutionId;
  const { data, error } = await service.rpc(
    bankExecution
      ? "begin_bank_execution_request"
      : "begin_guarded_statement_request",
    bankExecution
      ? bankExecutionRequest(input, false)
      : {
          p_request_id: input.id,
          p_operation_id: input.operationId,
          p_attempt_number: input.attemptNumber,
          p_document_id: input.context.documentId,
          p_lead_id: input.context.leadId,
          p_batch_id: input.context.batchId ?? null,
          p_stage: input.stage,
          p_requested_model: input.requestedModel,
          p_started_at: input.startedAt,
          p_sha256: input.sha256,
        },
  );
  if (
    error ||
    !data ||
    !["begun", "already_done", "needs_review"].includes(data.kind)
  )
    throw new Error("AI transmission authorization unavailable");
  return data.kind as GuardedBeginResult;
}
