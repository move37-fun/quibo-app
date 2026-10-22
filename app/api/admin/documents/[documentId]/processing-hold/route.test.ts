import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  gate: vi.fn(),
  audit: vi.fn(),
  find: vi.fn(),
  resolve: vi.fn(),
  enqueue: vi.fn(),
  from: vi.fn(),
  bankActivity: vi.fn(),
  cisActivity: vi.fn(),
  queueEnabled: true,
}));
vi.mock("@/lib/admin/api-guard", () => ({ requireAdminApi: h.gate }));
vi.mock("@/lib/admin/audit", () => ({ logAdminActionWithId: h.audit }));
vi.mock("@/lib/admin/data", () => ({
  getAdminSupabase: () => ({ from: h.from }),
}));
vi.mock("@/lib/pipeline/processing-hold", () => ({
  findActiveProcessingHold: h.find,
  resolveProcessingHold: h.resolve,
}));
vi.mock("@/lib/pipeline/queue-dispatch", () => ({
  enqueueStatementWork: h.enqueue,
}));
vi.mock("@/lib/bank-statements/pipeline-lease", () => ({
  readBatchClaimActivity: h.bankActivity,
}));
vi.mock("@/lib/cis-documents/pipeline-lease", () => ({
  readCisPipelineActivity: h.cisActivity,
}));
vi.mock("@/config/auto-pipeline", () => ({
  isDurableStatementQueueEnabled: () => h.queueEnabled,
}));

import { POST } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const LEAD = "22222222-2222-4222-8222-222222222222";
const BATCH = "33333333-3333-4333-8333-333333333333";
const HOLD = "44444444-4444-4444-8444-444444444444";
const request = (retry = true) =>
  new Request(`https://quibo.co.uk/api/admin/documents/${ID}/processing-hold`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      resolutionEvidence: "Checked the earlier request and saved result.",
      retry,
    }),
  });
const context = { params: Promise.resolve({ documentId: ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  h.queueEnabled = true;
  h.gate.mockResolvedValue({
    ok: true,
    session: {
      userId: "admin",
      profile: { id: "admin", email: "admin@example.test" },
    },
  });
  h.audit.mockResolvedValue("audit-id");
  h.find.mockResolvedValue({ id: HOLD });
  h.resolve.mockResolvedValue({ id: HOLD });
  h.enqueue.mockResolvedValue(true);
  h.bankActivity.mockResolvedValue({ rowCount: 4 });
  h.from.mockImplementation((table: string) => ({
    select: () => ({
      eq: () => ({
        maybeSingle: async () => ({
          data:
            table === "documents"
              ? {
                  id: ID,
                  lead_id: LEAD,
                  document_type: "bank",
                  sha256: "a".repeat(64),
                  batch_id: BATCH,
                  removed_at: null,
                }
              : { id: BATCH, upload_link_id: null, superseded_at: null },
          error: null,
        }),
      }),
    }),
  }));
});

it("refuses unauthorized resolution before reading a document", async () => {
  h.gate.mockResolvedValue({
    ok: false,
    response: new Response("forbidden", { status: 403 }),
  });
  expect((await POST(request(), context)).status).toBe(403);
  expect(h.from).not.toHaveBeenCalled();
});

it("audits and permits one deliberate bank retry at the persisted hop", async () => {
  const response = await POST(request(), context);
  expect(response.status).toBe(200);
  expect(h.audit).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "statement_processing_hold_resolved",
      subjectId: HOLD,
    }),
  );
  expect(h.resolve).toHaveBeenCalledWith(
    expect.objectContaining({
      holdId: HOLD,
      auditEventId: "audit-id",
      retry: true,
    }),
  );
  expect(h.enqueue).toHaveBeenCalledWith({
    version: 1,
    kind: "bank_card_batch",
    batchId: BATCH,
    hop: 4,
  });
});

it("does not enqueue after a duplicate resolution is rejected", async () => {
  h.resolve.mockRejectedValue(new Error("already resolved"));
  expect((await POST(request(), context)).status).toBe(409);
  expect(h.enqueue).not.toHaveBeenCalled();
});

it("requires recorded evidence and supports resolving without another disclosure", async () => {
  const weak = new Request(request().url, {
    method: "POST",
    body: JSON.stringify({ resolutionEvidence: "ok", retry: true }),
  });
  expect((await POST(weak, context)).status).toBe(400);
  const response = await POST(request(false), context);
  expect(response.status).toBe(200);
  expect(h.resolve).toHaveBeenCalledWith(
    expect.objectContaining({ retry: false }),
  );
  expect(h.enqueue).not.toHaveBeenCalled();
});
