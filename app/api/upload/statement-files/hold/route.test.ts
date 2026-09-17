import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  findLead: vi.fn(),
  getBatch: vi.fn(),
  listBatchIds: vi.fn(),
  getRows: vi.fn(),
  summarize: vi.fn(),
  recordHold: vi.fn(),
  resume: vi.fn(),
  loadProposals: vi.fn(),
  recordComplete: vi.fn(),
  sendText: vi.fn(),
}));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ findLeadForUnexpiredToken: h.findLead }),
}));
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({
    getBatch: h.getBatch,
    listBatchIdsForLead: h.listBatchIds,
  }),
}));
vi.mock("@/lib/bank-statements/hold-reference", () => ({
  holdReference: (_token: string, batchId: string, fileIndex: number) =>
    `ref-${batchId}-${fileIndex}`,
}));
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  getParsedStatementsForBatch: h.getRows,
}));
vi.mock("@/lib/bank-statements/parsed-status", () => ({
  summarizeParsedFiles: h.summarize,
}));
vi.mock("@/lib/bank-statements/file-decision-store", () => ({
  recordHeldFile: h.recordHold,
  recordStatementReviewComplete: h.recordComplete,
}));
vi.mock("@/lib/bank-statements/pipeline-resume", () => ({
  resumeBatch: h.resume,
}));
vi.mock("@/lib/live-questions/case-proposals", () => ({
  loadCaseProposals: h.loadProposals,
}));
vi.mock("@/lib/leads/parse-ready", () => ({ sendParseReadyText: h.sendText }));

import { POST } from "./route";

const request = (body: unknown) =>
  new Request("https://quibo.test/api/upload/statement-files/hold", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.findLead.mockResolvedValue("lead-1");
  h.listBatchIds.mockResolvedValue(["batch-1"]);
  h.getBatch.mockResolvedValue({
    id: "batch-1",
    leadId: "lead-1",
    files: [
      { name: "bad.pdf", path: "lead-1/batch-1/bad.pdf", sourceType: "bank" },
    ],
  });
  h.getRows.mockResolvedValue([]);
  h.summarize.mockReturnValue([
    {
      kind: "failed",
      source: "bank",
      reconCode: "balance_mismatch",
      detail: null,
    },
  ]);
  h.recordHold.mockResolvedValue(true);
  h.resume.mockResolvedValue({ kind: "idle", reason: "nothing_to_do" });
  h.loadProposals.mockResolvedValue({ kind: "none" });
  h.recordComplete.mockResolvedValue(true);
  h.sendText.mockResolvedValue(true);
});

describe("POST /api/upload/statement-files/hold", () => {
  it("records only the server-resolved failed file and completes the review", async () => {
    const response = await POST(
      request({ token: "tok", fileRef: "ref-batch-1-0" }),
    );

    expect(response.status).toBe(200);
    expect(h.recordHold).toHaveBeenCalledWith({
      leadId: "lead-1",
      batchId: "batch-1",
      fileIndex: 0,
      filePath: "lead-1/batch-1/bad.pdf",
      sourceType: "bank",
    });
    expect(h.resume).toHaveBeenCalledWith("batch-1");
    expect(h.recordComplete).toHaveBeenCalledWith("lead-1");
    expect(h.sendText).toHaveBeenCalledWith("lead-1");
  });

  it("refuses a batch belonging to another lead", async () => {
    h.getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-2",
      files: [],
    });

    const response = await POST(
      request({ token: "tok", fileRef: "ref-batch-1-0" }),
    );

    expect(response.status).toBe(400);
    expect(h.recordHold).not.toHaveBeenCalled();
  });

  it("refuses to hold a file that has not failed", async () => {
    h.summarize.mockReturnValue([{ kind: "reconciled", source: "bank" }]);

    const response = await POST(
      request({ token: "tok", fileRef: "ref-batch-1-0" }),
    );

    expect(response.status).toBe(400);
    expect(h.recordHold).not.toHaveBeenCalled();
  });

  it("is idempotent when the file is already held", async () => {
    h.summarize.mockReturnValue([{ kind: "held", source: "bank" }]);

    const response = await POST(
      request({ token: "tok", fileRef: "ref-batch-1-0" }),
    );

    expect(response.status).toBe(200);
    expect(h.recordHold).not.toHaveBeenCalled();
    expect(h.recordComplete).toHaveBeenCalled();
  });
});
