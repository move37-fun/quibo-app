import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { getAiRequestLedger } from "./store";

it("withholds requests on a missing ledger and exposes only a safe local error", async () => {
  const client = {
    from: () => ({
      insert: () => ({
        select: () => ({
          single: async () => ({
            error: { message: "private database detail" },
          }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;
  await expect(
    getAiRequestLedger(client).begin({
      id: crypto.randomUUID(),
      operationId: crypto.randomUUID(),
      attemptNumber: 0,
      context: { leadId: crypto.randomUUID() },
      stage: "bank_parse",
      requestedModel: "claude-opus-5",
      startedAt: new Date().toISOString(),
    }),
  ).rejects.toThrow("AI cost tracking unavailable");
});
it("does not throw after a model response when finalisation persistence fails", async () => {
  const rpc = vi.fn().mockRejectedValue(new Error("private database detail"));
  const client = { rpc } as unknown as SupabaseClient;
  const ok = await getAiRequestLedger(client).finish({
    id: crypto.randomUUID(),
    state: "failed",
    completedAt: new Date().toISOString(),
    returnedModel: null,
    messageId: null,
    stopReason: null,
    errorCode: "stream_interrupted",
    usage: null,
    profile: {
      serviceTier: null,
      inferenceGeo: null,
      speed: "standard",
      hasServerToolCharges: false,
    },
    quote: { status: "unavailable", reason: "usage_unknown" },
  });
  expect(ok).toBe(false);
  expect(rpc.mock.calls[0][0]).toBe("finalize_ai_api_request");
});

it("persists the bank execution identity on a direct ledger request", async () => {
  const insert = vi.fn(() => ({
    select: () => ({
      single: async () => ({ data: { id: "request" }, error: null }),
    }),
  }));
  await getAiRequestLedger({
    from: () => ({ insert }),
  } as unknown as SupabaseClient).begin({
    id: "request",
    operationId: "operation",
    attemptNumber: 0,
    stage: "bank_parse",
    requestedModel: "model",
    startedAt: "2026-11-03T00:00:00Z",
    context: { leadId: "lead", bankParseExecutionId: "execution" },
  });
  expect(insert).toHaveBeenCalledWith(
    expect.objectContaining({ bank_parse_execution_id: "execution" }),
  );
});
