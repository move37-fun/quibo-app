import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  paid: false,
  profile: { email: "mine@example.com" } as { email: string } | null,
  cases: [{ leadId: "lead-1" }] as { leadId: string }[],
  leadForToken: vi.fn(),
  listBatchIds: vi.fn(),
  getBatch: vi.fn(),
  cisRows: vi.fn(),
  rpc: vi.fn(),
  kickoff: vi.fn(),
  reuse: vi.fn(),
  removeObject: vi.fn(),
  listCisFiles: vi.fn(),
}));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: async () =>
    h.profile ? { status: "ok", profile: h.profile } : { status: "signed-out" },
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () => h.cases,
}));

vi.mock("@/lib/admin/files", () => ({ listCisFiles: h.listCisFiles }));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ findLeadForUnexpiredToken: h.leadForToken }),
}));
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({
    listBatchIdsForLead: h.listBatchIds,
    getBatch: h.getBatch,
  }),
}));
vi.mock("@/lib/upload/document-removal-reference", () => ({
  documentRemovalReference: (token: string, id: string, path: string) =>
    `${token}:${id}:${path}`,
}));
vi.mock("@/lib/bank-statements/document-removal", () => ({
  reuseDocumentProposals: h.reuse,
}));
vi.mock("@/lib/bank-statements/pipeline-kickoff", () => ({
  kickOffStatementPipeline: h.kickoff,
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: () => ({
      select: () => ({
        eq: h.cisRows,
      }),
    }),
    rpc: h.rpc,
    storage: { from: () => ({ remove: h.removeObject }) },
  }),
}));

import { POST } from "./route";

const request = (fileRef: string, token = "valid-token") =>
  new Request("http://localhost/api/upload/document-files/remove", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token, fileRef, leadId: "attacker-chosen" }),
  });

beforeEach(() => {
  h.paid = false;
  vi.clearAllMocks();
  h.profile = { email: "mine@example.com" };
  h.cases = [{ leadId: "lead-1" }];
  h.leadForToken.mockResolvedValue("lead-1");
  h.cisRows.mockResolvedValue({ data: [], error: null });
  h.listBatchIds.mockResolvedValue([]);
  h.rpc.mockResolvedValue({ data: { replacementBatchId: null }, error: null });
  h.kickoff.mockResolvedValue(undefined);
  h.reuse.mockResolvedValue(true);
  h.removeObject.mockResolvedValue({ error: null });
  h.listCisFiles.mockResolvedValue([]);
});

describe("customer document removal", () => {
  it("accepts a verified dashboard case without an upload token", async () => {
    h.cisRows.mockResolvedValue({
      data: [{ id: "doc-1", files: [{ path: "lead-1/cis.pdf" }] }],
      error: null,
    });
    const response = await POST(
      new Request("http://localhost/api/upload/document-files/remove", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ownership: { kind: "session", leadId: "lead-1" },
          fileRef: "lead-1:doc-1:lead-1/cis.pdf",
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect(h.leadForToken).not.toHaveBeenCalled();
    expect(h.rpc).toHaveBeenCalledOnce();
  });

  it("refuses a dashboard case not owned by the verified session", async () => {
    const response = await POST(
      new Request("http://localhost/api/upload/document-files/remove", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ownership: { kind: "session", leadId: "theirs" },
          fileRef: "anything",
        }),
      }),
    );
    expect(response.status).toBe(400);
    expect(h.cisRows).not.toHaveBeenCalled();
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it("refuses a token that does not own a lead before looking for documents", async () => {
    h.leadForToken.mockResolvedValue(null);
    const response = await POST(request("valid-token:doc-1:lead-1/cis.pdf"));
    expect(response.status).toBe(400);
    expect(h.cisRows).not.toHaveBeenCalled();
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("refuses an unknown file reference without mutating the case", async () => {
    h.cisRows.mockResolvedValue({
      data: [{ id: "doc-1", files: [{ path: "lead-1/cis.pdf" }] }],
      error: null,
    });
    const response = await POST(request("another-token:doc-1:lead-1/cis.pdf"));
    expect(response.status).toBe(400);
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("removes the exact owned CIS path without trusting a lead id or storage path from the client", async () => {
    h.cisRows.mockResolvedValue({
      data: [{ id: "doc-1", files: [{ path: "lead-1/cis.pdf" }] }],
      error: null,
    });
    const response = await POST(request("valid-token:doc-1:lead-1/cis.pdf"));
    expect(response.status).toBe(200);
    expect(h.rpc).toHaveBeenCalledWith("remove_customer_document", {
      p_lead_id: "lead-1",
      p_bucket: "cis-statements",
      p_target_id: "doc-1",
      p_path: "lead-1/cis.pdf",
    });
    expect(h.kickoff).not.toHaveBeenCalled();
    expect(h.removeObject).toHaveBeenCalledWith(["lead-1/cis.pdf"]);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("removes a legacy CIS file using the current token, even when its upload used an older token", async () => {
    h.cisRows.mockResolvedValue({
      data: [
        {
          id: "doc-1",
          upload_token: "old-token",
          files: [],
          manifest_locked: false,
        },
      ],
      error: null,
    });
    h.listCisFiles.mockResolvedValue([
      { name: "old.pdf", path: "lead-1/old-token/old.pdf" },
    ]);
    const response = await POST(
      request("valid-token:doc-1:lead-1/old-token/old.pdf"),
    );
    expect(response.status).toBe(200);
    expect(h.listCisFiles).toHaveBeenCalledWith("lead-1", "old-token");
    expect(h.rpc).toHaveBeenCalledWith("remove_customer_document", {
      p_lead_id: "lead-1",
      p_bucket: "cis-statements",
      p_target_id: "doc-1",
      p_path: "lead-1/old-token/old.pdf",
    });
  });

  it("prepares reused categories before starting processing for remaining bank or card files", async () => {
    h.listBatchIds.mockResolvedValue(["batch-1"]);
    h.getBatch.mockResolvedValue({
      id: "batch-1",
      leadId: "lead-1",
      files: [
        { path: "lead-1/bank.pdf" },
        { path: "lead-1/card.pdf", sourceType: "credit_card" },
      ],
    });
    h.rpc.mockResolvedValue({
      data: { replacementBatchId: "batch-2" },
      error: null,
    });
    const response = await POST(request("valid-token:batch-1:lead-1/card.pdf"));
    expect(response.status).toBe(200);
    expect(h.rpc).toHaveBeenCalledWith("remove_customer_document", {
      p_lead_id: "lead-1",
      p_bucket: "bank-statements",
      p_target_id: "batch-1",
      p_path: "lead-1/card.pdf",
    });
    expect(h.reuse).toHaveBeenCalledWith(
      expect.objectContaining({ id: "batch-1" }),
      "batch-2",
    );
    expect(h.reuse.mock.invocationCallOrder[0]).toBeLessThan(
      h.kickoff.mock.invocationCallOrder[0],
    );
    expect(h.kickoff).toHaveBeenCalledWith("batch-2");
    expect(h.removeObject).toHaveBeenCalledWith(["lead-1/card.pdf"]);
  });

  it("keeps authorised returns immutable", async () => {
    h.cisRows.mockResolvedValue({
      data: [{ id: "doc-1", files: [{ path: "lead-1/cis.pdf" }] }],
      error: null,
    });
    h.rpc.mockResolvedValue({
      data: null,
      error: { message: "Return already authorised" },
    });
    const response = await POST(request("valid-token:doc-1:lead-1/cis.pdf"));
    expect(response.status).toBe(409);
    expect(h.kickoff).not.toHaveBeenCalled();
  });
});

vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    successfulPaymentForLead: async () => (h.paid ? { id: "paid" } : null),
  }),
}));
