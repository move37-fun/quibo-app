import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  lead: vi.fn(),
  batches: vi.fn(),
  batch: vi.fn(),
  documents: vi.fn(),
  rpc: vi.fn(),
  resume: vi.fn(),
}));
vi.mock("@/config/ai-parse", () => ({ AI_PARSE_ENABLED: true }));
vi.mock("@/config/auto-pipeline", () => ({ AUTO_PIPELINE_ENABLED: true }));
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ findLeadForUnexpiredToken: h.lead }),
}));
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({
    listBatchIdsForLead: h.batches,
    getBatch: h.batch,
  }),
}));
vi.mock("@/lib/documents/store", () => ({
  getDocumentStore: () => ({ listForLead: h.documents }),
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({ rpc: h.rpc }),
}));
vi.mock("@/lib/bank-statements/pipeline-resume", () => ({
  resumeBatch: h.resume,
}));
vi.mock("@/lib/upload/paid-case", () => ({
  paidCaseEditResponse: async () => null,
}));
vi.mock("@/lib/bank-statements/hold-reference", () => ({
  holdReference: (token: string, batchId: string, index: number) =>
    `${token}:${batchId}:${index}`,
}));

import { POST } from "./route";

const request = (fileRef = "token:batch-1:0") =>
  new Request("http://localhost/retry", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: "token", fileRef }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.lead.mockResolvedValue("lead-1");
  h.batches.mockResolvedValue(["batch-1"]);
  h.batch.mockResolvedValue({
    id: "batch-1",
    leadId: "lead-1",
    files: [{ path: "lead/statement.pdf" }],
  });
  h.documents.mockResolvedValue([
    {
      id: "document-1",
      leadId: "lead-1",
      batchId: "batch-1",
      fileIndex: 0,
      documentType: "bank",
      storagePath: "lead/statement.pdf",
    },
  ]);
  h.rpc.mockResolvedValue({ data: { ok: true }, error: null });
  h.resume.mockResolvedValue(undefined);
});

it("retries the exact canonical document proven by the token-scoped reference", async () => {
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(h.rpc).toHaveBeenCalledWith("request_canonical_bank_parse_retry", {
    p_document_id: "document-1",
    p_batch_id: "batch-1",
    p_lead_id: "lead-1",
  });
  expect(h.resume).toHaveBeenCalledWith("batch-1");
});

it("refuses a mismatched file reference before reserving a retry", async () => {
  const response = await POST(request("other-token:batch-1:0"));
  expect(response.status).toBe(400);
  expect(h.rpc).not.toHaveBeenCalled();
});
