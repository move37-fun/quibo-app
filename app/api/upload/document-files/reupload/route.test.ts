import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  owned: vi.fn(),
  list: vi.fn(),
  rpc: vi.fn(),
  copy: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  kickoff: vi.fn(),
  cisKickoff: vi.fn(),
  paid: vi.fn(),
}));
vi.mock("@/lib/upload/resolve-case-request", () => ({
  resolveCaseRequest: h.owned,
}));
vi.mock("@/lib/upload/paid-case", () => ({ paidCaseEditResponse: h.paid }));
vi.mock("@/lib/documents/store", () => ({
  getDocumentStore: () => ({ listForLead: h.list }),
}));
vi.mock("@/lib/bank-statements/pipeline-kickoff", () => ({
  kickOffStatementPipeline: h.kickoff,
}));
vi.mock("@/lib/cis-documents/pipeline-kickoff", () => ({
  kickOffCisStatementPipeline: h.cisKickoff,
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    rpc: h.rpc,
    storage: {
      from: () => ({ copy: h.copy, upload: h.upload, remove: h.remove }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { upload_link_id: "link" },
            error: null,
          }),
        }),
      }),
    }),
  }),
}));

import { documentRemovalReference } from "@/lib/upload/document-removal-reference";
import { POST } from "./route";

const doc = {
  id: "document",
  leadId: "lead",
  batchId: "batch",
  documentType: "bank",
  storageBucket: "bank-statements",
  storagePath: "lead/batch/a.pdf",
  name: "a.pdf",
  mimeType: "application/pdf",
  sizeBytes: 42,
  sha256: "a".repeat(64),
};
const request = (
  ref = documentRemovalReference("scope", "lead", doc.storagePath),
) =>
  new Request("http://localhost/api/upload/document-files/reupload", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: "scope", fileRef: ref }),
  });
beforeEach(() => {
  vi.clearAllMocks();
  h.owned.mockResolvedValue({ leadId: "lead", referenceScope: "scope" });
  h.list.mockResolvedValue([doc]);
  h.paid.mockResolvedValue(null);
  h.copy.mockResolvedValue({ error: null });
  h.upload.mockResolvedValue({ error: null });
  h.remove.mockResolvedValue({ error: null });
  h.rpc.mockResolvedValue({
    data: { documentId: "new-doc", batchId: "new-batch", uploadLinkId: "link" },
    error: null,
  });
});
it.each(["bank", "credit_card", "cis"])(
  "automatically replaces only the owned %s file and starts its correct pipeline",
  async (type) => {
    const current = {
      ...doc,
      documentType: type,
      storageBucket: type === "cis" ? "cis-statements" : "bank-statements",
    };
    h.list.mockResolvedValue([current]);
    const r = await POST(
      request(documentRemovalReference("scope", "lead", doc.storagePath)),
    );
    expect(r.status).toBe(200);
    expect(h.copy).toHaveBeenCalledWith(
      doc.storagePath,
      expect.stringContaining("lead/batch/"),
    );
    expect(h.rpc).toHaveBeenCalledWith(
      "replace_failed_customer_document",
      expect.objectContaining({
        p_lead_id: "lead",
        p_document_id: "document",
        p_automatic: true,
      }),
    );
    expect(h.copy.mock.invocationCallOrder[0]).toBeLessThan(
      h.rpc.mock.invocationCallOrder[0],
    );
    expect(h.rpc.mock.invocationCallOrder[0]).toBeLessThan(
      h.remove.mock.invocationCallOrder[0],
    );
    expect(type === "cis" ? h.cisKickoff : h.kickoff).toHaveBeenCalledWith(
      type === "cis" ? "link" : "new-batch",
    );
  },
);
it("refuses an unowned reference without copying or mutating files", async () => {
  expect((await POST(request("wrong-ref"))).status).toBe(400);
  expect(h.copy).not.toHaveBeenCalled();
  expect(h.rpc).not.toHaveBeenCalled();
});
it("keeps the failed file when storing its replacement fails", async () => {
  h.copy.mockResolvedValue({ error: { message: "unavailable" } });
  expect((await POST(request())).status).toBe(400);
  expect(h.rpc).not.toHaveBeenCalled();
  expect(h.remove).not.toHaveBeenCalled();
});
it("keeps the original when the atomic database mutation refuses the retry", async () => {
  h.rpc.mockResolvedValue({
    error: { message: "Automatic retry already used" },
    data: null,
  });
  expect((await POST(request())).status).toBe(400);
  expect(h.remove.mock.calls.flat(2)).not.toContain(doc.storagePath);
});
it("accepts a manually selected replacement with a fresh retry allowance", async () => {
  const form = new FormData();
  form.set("token", "scope");
  form.set(
    "fileRef",
    documentRemovalReference("scope", "lead", doc.storagePath),
  );
  form.set(
    "file",
    new File(["%PDF-1.4 synthetic"], "new.pdf", { type: "application/pdf" }),
  );
  const r = await POST(
    new Request("http://localhost/reupload", { method: "POST", body: form }),
  );
  expect(r.status).toBe(200);
  expect(h.copy).not.toHaveBeenCalled();
  expect(h.upload).toHaveBeenCalledOnce();
  expect(h.rpc).toHaveBeenCalledWith(
    "replace_failed_customer_document",
    expect.objectContaining({
      p_automatic: false,
      p_file: expect.objectContaining({ name: "new.pdf" }),
    }),
  );
});
it("refuses unknown ownership and paid cases before any storage action", async () => {
  h.owned.mockResolvedValueOnce(null);
  expect((await POST(request())).status).toBe(400);
  h.paid.mockResolvedValue(new Response(null, { status: 409 }));
  expect((await POST(request())).status).toBe(409);
  expect(h.copy).not.toHaveBeenCalled();
  expect(h.rpc).not.toHaveBeenCalled();
});

it("retains all staged bytes when the database outcome is uncertain", async () => {
  h.rpc.mockResolvedValue({
    data: null,
    error: { message: "Network connection lost", code: "" },
  });
  expect((await POST(request())).status).toBe(400);
  expect(h.remove).not.toHaveBeenCalled();
});
it("reports a live processing claim as pending without removing the original", async () => {
  h.rpc.mockResolvedValue({ data: { pending: true }, error: null });
  const response = await POST(request());
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ pending: true });
  expect(h.remove.mock.calls.flat(2)).not.toContain(doc.storagePath);
});
