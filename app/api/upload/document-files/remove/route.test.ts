import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  paid: false,
  profile: { email: "mine@example.com" } as { email: string } | null,
  cases: [{ leadId: "lead-1" }] as { leadId: string }[],
  leadForToken: vi.fn(),
  listBatchIds: vi.fn(),
  getBatch: vi.fn(),
  documents: vi.fn(),
  batchLinks: vi.fn(),
  rpc: vi.fn(),
  kickoff: vi.fn(),
  reuse: vi.fn(),
  removeObject: vi.fn(),
}));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: async () =>
    h.profile ? { status: "ok", profile: h.profile } : { status: "signed-out" },
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () => h.cases,
}));

vi.mock("@/lib/documents/store", () => ({
  getDocumentStore: () => ({ listForLead: h.documents }),
}));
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
        eq: () => ({ in: h.batchLinks }),
      }),
    }),
    rpc: h.rpc,
    storage: { from: () => ({ remove: h.removeObject }) },
  }),
}));

import { POST } from "./route";

const cisDocument = (path: string) => ({
  id: "file-1",
  leadId: "lead-1",
  batchId: "cis-batch",
  documentType: "cis",
  fileIndex: 0,
  storageBucket: "cis-statements",
  storagePath: path,
  name: "cis.pdf",
  mimeType: "application/pdf",
  sizeBytes: 1024,
  sha256: null,
  uploadedAt: "2026-10-13T00:00:00Z",
  removedAt: null,
});
const bankDocument = (path: string) => ({
  ...cisDocument(path),
  batchId: "batch-1",
  documentType: "credit_card",
  storageBucket: "bank-statements",
});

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
  h.documents.mockResolvedValue([]);
  h.batchLinks.mockResolvedValue({
    data: [{ id: "cis-batch", upload_link_id: "doc-1" }],
    error: null,
  });
  h.listBatchIds.mockResolvedValue([]);
  h.rpc.mockResolvedValue({ data: { replacementBatchId: null }, error: null });
  h.kickoff.mockResolvedValue(undefined);
  h.reuse.mockResolvedValue(true);
  h.removeObject.mockResolvedValue({ error: null });
});

describe("customer document removal", () => {
  it("accepts a verified dashboard case without an upload token", async () => {
    h.documents.mockResolvedValue([cisDocument("lead-1/cis.pdf")]);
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
    expect(h.documents).not.toHaveBeenCalled();
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it("refuses a token that does not own a lead before looking for documents", async () => {
    h.leadForToken.mockResolvedValue(null);
    const response = await POST(request("valid-token:doc-1:lead-1/cis.pdf"));
    expect(response.status).toBe(400);
    expect(h.documents).not.toHaveBeenCalled();
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("refuses an unknown file reference without mutating the case", async () => {
    h.documents.mockResolvedValue([cisDocument("lead-1/cis.pdf")]);
    const response = await POST(request("another-token:doc-1:lead-1/cis.pdf"));
    expect(response.status).toBe(400);
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("removes the exact owned CIS path without trusting a lead id or storage path from the client", async () => {
    h.documents.mockResolvedValue([cisDocument("lead-1/cis.pdf")]);
    const response = await POST(request("valid-token:doc-1:lead-1/cis.pdf"));
    expect(response.status).toBe(200);
    expect(h.rpc).toHaveBeenCalledWith("remove_canonical_customer_document", {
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
    h.documents.mockResolvedValue([cisDocument("lead-1/old-token/old.pdf")]);
    const response = await POST(
      request("valid-token:doc-1:lead-1/old-token/old.pdf"),
    );
    expect(response.status).toBe(200);
    expect(h.rpc).toHaveBeenCalledWith("remove_canonical_customer_document", {
      p_lead_id: "lead-1",
      p_bucket: "cis-statements",
      p_target_id: "doc-1",
      p_path: "lead-1/old-token/old.pdf",
    });
  });

  it("prepares reused categories before starting processing for remaining bank or card files", async () => {
    h.documents.mockResolvedValue([bankDocument("lead-1/card.pdf")]);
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
    expect(h.rpc).toHaveBeenCalledWith("remove_canonical_customer_document", {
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
    h.documents.mockResolvedValue([cisDocument("lead-1/cis.pdf")]);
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
