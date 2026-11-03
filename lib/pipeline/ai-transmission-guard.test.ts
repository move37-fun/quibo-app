import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({ rpc }),
}));

import {
  assessStatementTransmission,
  beginControlledAiRequest,
  beginGuardedStatementRequest,
} from "./ai-transmission-guard";

const input = {
  id: "11111111-1111-4111-8111-111111111111",
  operationId: "22222222-2222-4222-8222-222222222222",
  attemptNumber: 0,
  context: {
    leadId: "33333333-3333-4333-8333-333333333333",
    documentId: "44444444-4444-4444-8444-444444444444",
    batchId: "55555555-5555-4555-8555-555555555555",
  },
  stage: "bank_parse" as const,
  requestedModel: "claude-opus-5",
  startedAt: "2026-10-22T12:00:00Z",
  sha256: "a".repeat(64),
};

beforeEach(() => rpc.mockReset());

it("begins the first AI request through an atomic guarded RPC", async () => {
  rpc.mockResolvedValue({ data: { kind: "begun" }, error: null });
  await expect(beginGuardedStatementRequest(input)).resolves.toBe("begun");
  expect(rpc).toHaveBeenCalledWith(
    "begin_guarded_statement_request",
    expect.objectContaining({
      p_request_id: input.id,
      p_document_id: input.context.documentId,
      p_sha256: input.sha256,
    }),
  );
});

it("refuses ambiguous evidence and fails closed on RPC errors", async () => {
  rpc.mockResolvedValueOnce({ data: { kind: "needs_review" }, error: null });
  await expect(beginGuardedStatementRequest(input)).resolves.toBe(
    "needs_review",
  );
  rpc.mockResolvedValueOnce({ data: null, error: { message: "offline" } });
  await expect(beginGuardedStatementRequest(input)).rejects.toThrow(
    "AI transmission authorization unavailable",
  );
});

it("classifies an interrupted request for recovery without authorizing a resend", async () => {
  rpc.mockResolvedValue({ data: { kind: "needs_review" }, error: null });
  await expect(
    assessStatementTransmission({
      documentId: input.context.documentId,
      leadId: input.context.leadId,
      family: "bank",
      sha256: input.sha256,
      hasSavedResult: false,
    }),
  ).resolves.toBe("needs_review");
  expect(rpc).toHaveBeenCalledWith(
    "assess_statement_transmission",
    expect.objectContaining({ p_document_id: input.context.documentId }),
  );
});

it("migration locks fingerprint before testing ledger and consuming one permit", () => {
  const sql = readFileSync(
    "supabase/migrations/20261022110000_guarded_statement_requests.sql",
    "utf8",
  );
  expect(sql).toContain("statement_fingerprint_lock");
  expect(sql).toContain("ai_api_requests");
  expect(sql).toContain("statement_send_permits");
  expect(sql).toContain("insert into public.ai_api_requests");
  expect(sql).toContain("a.parsed is not null");
  expect(sql).toContain("'missing_fingerprint'");
});

for (const controlled of [false, true]) {
  it(`binds bank execution evidence to ${controlled ? "controlled" : "guarded"} admission`, async () => {
    rpc.mockResolvedValue({ data: { kind: "begun" }, error: null });
    const request = {
      ...input,
      context: {
        ...input.context,
        bankParseExecutionId: "66666666-6666-4666-8666-666666666666",
      },
    };
    await (controlled
      ? beginControlledAiRequest(request)
      : beginGuardedStatementRequest(request));
    expect(rpc).toHaveBeenCalledWith("begin_bank_execution_request", {
      p_execution_id: request.context.bankParseExecutionId,
      p_controlled: controlled,
      p_request: expect.objectContaining({
        id: input.id,
        documentId: input.context.documentId,
        sha256: input.sha256,
        stage: "bank_parse",
      }),
    });
  });
}
