import "server-only";
import type { BeginAiRequest } from "@/lib/ai-costs/types";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { DocumentFamily } from "./processing-hold";

export type GuardedBeginInput = BeginAiRequest & { sha256: string | null };
export type GuardedBeginResult = "begun" | "already_done" | "needs_review";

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
  const { data, error } = await service.rpc("begin_guarded_statement_request", {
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
  });
  if (
    error ||
    !data ||
    !["begun", "already_done", "needs_review"].includes(data.kind)
  )
    throw new Error("AI transmission authorization unavailable");
  return data.kind as GuardedBeginResult;
}
