import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ get: vi.fn(), sign: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () => ({
    ok: true,
    session: { profile: { id: "admin", email: "admin@example.invalid" } },
  }),
}));
vi.mock("@/lib/admin/audit", () => ({ logAdminAction: h.audit }));
vi.mock("@/lib/admin/files", () => ({
  createSignedUrl: h.sign,
  isAdminBucket: (bucket: string) =>
    ["cis-statements", "bank-statements"].includes(bucket),
}));
vi.mock("@/lib/documents/store", () => ({
  getDocumentStore: () => ({ getById: h.get }),
}));

import { POST } from "./route";

const request = (body: unknown) =>
  new NextRequest("http://localhost/api/admin/file-url", {
    method: "POST",
    body: JSON.stringify(body),
  });
beforeEach(() => {
  h.get.mockReset().mockResolvedValue({
    id: "d1",
    leadId: "lead",
    storageBucket: "bank-statements",
    storagePath: "lead/private.pdf",
  });
  h.sign.mockReset().mockResolvedValue("https://fixture.invalid/signed");
  h.audit.mockReset().mockResolvedValue(true);
});
it("resolves canonical file identity server-side instead of trusting supplied paths", async () => {
  const response = await POST(
    request({
      documentId: "d1",
      bucket: "cis-statements",
      path: "wrong/secret",
    }),
  );
  expect(response.status).toBe(200);
  expect(h.sign).toHaveBeenCalledWith(
    "bank-statements",
    "lead/private.pdf",
    60,
  );
  expect(h.audit).toHaveBeenCalledWith(
    expect.objectContaining({
      leadId: "lead",
      subjectId: "d1",
    }),
  );
});
it("withholds the signed URL when canonical file access cannot be audited", async () => {
  h.audit.mockResolvedValue(false);
  const response = await POST(request({ documentId: "d1" }));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "audit_unavailable" });
});
it("returns a controlled unavailable response when inventory reads fail", async () => {
  h.get.mockRejectedValue(new Error("down"));
  expect((await POST(request({ documentId: "d1" }))).status).toBe(503);
  expect(h.sign).not.toHaveBeenCalled();
});
it("does not sign unknown document identities", async () => {
  h.get.mockResolvedValue(null);
  expect((await POST(request({ documentId: "absent" }))).status).toBe(404);
  expect(h.sign).not.toHaveBeenCalled();
});
it("requires canonical IDs for test PDFs and keeps paths out of durable audit facts", async () => {
  const path = "test/lead/batch/private.pdf";
  expect(
    (await POST(request({ bucket: "bank-statements", path }))).status,
  ).toBe(400);
  expect(h.sign).not.toHaveBeenCalled();
  h.get.mockResolvedValue({
    id: "d1",
    leadId: "lead",
    storageBucket: "bank-statements",
    storagePath: path,
  });
  expect((await POST(request({ documentId: "d1" }))).status).toBe(200);
  expect(h.audit).toHaveBeenCalledWith(
    expect.objectContaining({ subjectId: "d1" }),
  );
  expect(JSON.stringify(h.audit.mock.calls)).not.toContain(path);
});
