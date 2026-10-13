import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  requireAdminApi: vi.fn(),
  getServiceSupabase: vi.fn(),
  uploadTestDocuments: vi.fn(),
  logAdminAction: vi.fn(),
}));
vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: h.requireAdminApi,
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: h.getServiceSupabase,
}));
vi.mock("@/lib/ai-testing/cases", async (original) => ({
  ...(await original()),
  uploadTestDocuments: h.uploadTestDocuments,
}));
vi.mock("@/lib/admin/audit", () => ({ logAdminAction: h.logAdminAction }));

import { TestCaseError } from "@/lib/ai-testing/cases";
import { POST } from "./route";

const id = "aaaaaaaa-0000-4000-8000-000000000001";
const context = { params: Promise.resolve({ id }) };
const request = (
  types: unknown,
  files = [new File(["%PDF-1.7"], "Bank.pdf", { type: "application/pdf" })],
) => {
  const body = new FormData();
  for (const file of files) body.append("files", file);
  body.append("documentTypes", JSON.stringify(types));
  return new Request("http://localhost", { method: "POST", body });
};

beforeEach(() => {
  vi.clearAllMocks();
  h.requireAdminApi.mockResolvedValue({
    ok: true,
    session: { profile: { id: "admin", role: "admin" } },
  });
  h.getServiceSupabase.mockReturnValue({});
  h.logAdminAction.mockResolvedValue(true);
});

it("gates before reading multipart data and refuses invalid type lists", async () => {
  h.requireAdminApi.mockResolvedValueOnce({
    ok: false,
    response: new Response("Forbidden", { status: 403 }),
  });
  expect((await POST(request(["bank"]), context)).status).toBe(403);
  expect(h.uploadTestDocuments).not.toHaveBeenCalled();
  expect((await POST(request(["unknown"]), context)).status).toBe(400);
  expect(h.uploadTestDocuments).not.toHaveBeenCalled();
});

it("refuses too many bank files before reading their bytes", async () => {
  const files = Array.from(
    { length: 14 },
    (_, index) =>
      new File(["%PDF-1.7"], `Bank-${index}.pdf`, { type: "application/pdf" }),
  );
  expect(
    (
      await POST(
        request(
          files.map(() => "bank"),
          files,
        ),
        context,
      )
    ).status,
  ).toBe(400);
  expect(h.uploadTestDocuments).not.toHaveBeenCalled();
});

it("uploads typed PDFs using verified actor and audits canonical IDs", async () => {
  h.uploadTestDocuments.mockResolvedValue({
    batches: [{ batchId: "batch", documentIds: ["doc"] }],
    duplicates: [],
  });
  const response = await POST(request(["bank"]), context);
  expect(response.status).toBe(201);
  expect(h.uploadTestDocuments).toHaveBeenCalledWith(
    {},
    expect.objectContaining({
      caseId: id,
      actor: { id: "admin", role: "admin" },
      files: [
        expect.objectContaining({ documentType: "bank", name: "Bank.pdf" }),
      ],
    }),
  );
  expect(h.logAdminAction).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "ai_test_documents_uploaded",
      leadId: id,
      metadata: { batchIds: ["batch"], documentCount: 1 },
    }),
  );
});

it("refuses ordinary case IDs", async () => {
  h.uploadTestDocuments.mockRejectedValue(new TestCaseError("not_found"));
  expect((await POST(request(["bank"]), context)).status).toBe(404);
});
