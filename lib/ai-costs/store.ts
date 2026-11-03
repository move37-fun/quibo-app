/** Service-role accounting writes, deliberately independent from parsed/proposal result persistence. */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabase/server";
import type {
  BeginAiRequest,
  FinishAiRequest,
  ObserveAiRequest,
} from "./types";

export interface AiRequestLedger {
  begin(input: BeginAiRequest): Promise<string>;
  observe(input: ObserveAiRequest): Promise<boolean>;
  finish(input: FinishAiRequest): Promise<boolean>;
}

/** A missing ledger withholds new spending; failures after dispatch remain unknown, never cause a resend. */
export function getAiRequestLedger(client?: SupabaseClient): AiRequestLedger {
  const service = () => {
    const db = client ?? getServiceSupabase();
    if (!db) throw new Error("AI cost tracking unavailable");
    return db;
  };
  return {
    async begin(input) {
      try {
        const { data, error } = await service()
          .from("ai_api_requests")
          .insert({
            id: input.id,
            operation_id: input.operationId,
            attempt_number: input.attemptNumber,
            lead_id: input.context.leadId,
            document_id: input.context.documentId ?? null,
            batch_id: input.context.batchId ?? null,
            test_run_id: input.context.testRunId ?? null,
            ...(input.context.bankParseExecutionId
              ? { bank_parse_execution_id: input.context.bankParseExecutionId }
              : {}),
            stage: input.stage,
            requested_model: input.requestedModel,
            started_at: input.startedAt,
          })
          .select("id")
          .single();
        if (error || !data?.id) throw new Error("Unavailable");
        return data.id;
      } catch {
        throw new Error("AI cost tracking unavailable");
      }
    },
    async observe(input) {
      try {
        const { data, error } = await service()
          .from("ai_api_requests")
          .update({
            http_status: input.httpStatus,
            provider_request_id: input.providerRequestId,
          })
          .eq("id", input.id)
          .eq("state", "pending")
          .select("id");
        return !error && data?.length === 1;
      } catch {
        return false;
      }
    },
    async finish(input) {
      try {
        const { data, error } = await service().rpc("finalize_ai_api_request", {
          p_id: input.id,
          p_result: {
            state: input.state,
            completedAt: input.completedAt,
            returnedModel: input.returnedModel,
            messageId: input.messageId,
            stopReason: input.stopReason,
            errorCode: input.errorCode,
            usage: input.usage,
            profile: input.profile,
            quote: input.quote,
          },
        });
        return !error && data === true;
      } catch {
        return false;
      }
    },
  };
}
