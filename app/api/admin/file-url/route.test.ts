import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  get: vi.fn(),
  sign: vi.fn(),
  signWhatsApp: vi.fn(),
  audit: vi.fn(),
  message: vi.fn(),
  gate: vi.fn(),
}));
vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: h.gate,
}));
vi.mock("@/lib/admin/audit", () => ({ logAdminAction: h.audit }));
vi.mock("@/lib/admin/files", () => ({
  createSignedUrl: h.sign,
  createWhatsAppDocumentSignedUrl: h.signWhatsApp,
  isAdminBucket: (bucket: string) =>
    ["cis-statements", "bank-statements"].includes(bucket),
}));
vi.mock("@/lib/documents/store", () => ({
  getDocumentStore: () => ({ getById: h.get }),
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: h.message }) }),
    }),
  }),
}));

import { POST } from "./route";

const request = (body: unknown) =>
  new NextRequest("http://localhost/api/admin/file-url", {
    method: "POST",
    body: JSON.stringify(body),
  });
beforeEach(() => {
  h.gate.mockReset().mockResolvedValue({
    ok: true,
    session: { profile: { id: "admin", email: "admin@example.invalid" } },
  });
  h.get.mockReset().mockResolvedValue({
    id: "d1",
    leadId: "lead",
    storageBucket: "bank-statements",
    storagePath: "lead/private.pdf",
  });
  h.sign.mockReset().mockResolvedValue("https://fixture.invalid/signed");
  h.signWhatsApp
    .mockReset()
    .mockResolvedValue("https://fixture.invalid/wa-signed");
  h.message.mockReset().mockResolvedValue({
    data: {
      id: "00000000-0000-4000-8000-000000000001",
      lead_id: null,
      direction: "inbound",
      channel: "whatsapp",
      twilio_sid: "meta:wamid.document",
      media_state: "ready",
      media_storage_path: "messages/00000000-0000-4000-8000-000000000001",
    },
    error: null,
  });
  h.audit.mockReset().mockResolvedValue(true);
});
it("opens an unmatched inbound Meta document by canonical message ID and audits it", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const response = await POST(
    request({ messageId: id, bucket: "bank-statements", path: "wrong" }),
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    url: "https://fixture.invalid/wa-signed",
  });
  expect(h.signWhatsApp).toHaveBeenCalledWith(`messages/${id}`, 60);
  expect(h.sign).not.toHaveBeenCalled();
  expect(h.audit).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "file_opened",
      leadId: null,
      subjectId: id,
    }),
  );
});
it("refuses non-admin access before reading the message", async () => {
  h.gate.mockResolvedValue({
    ok: false,
    response: new Response(null, { status: 403 }),
  });
  expect(
    (await POST(request({ messageId: "00000000-0000-4000-8000-000000000001" })))
      .status,
  ).toBe(403);
  expect(h.message).not.toHaveBeenCalled();
});
it.each([
  { direction: "outbound" },
  { channel: "sms" },
  { twilio_sid: "twilio-1" },
  { media_state: "pending" },
  { media_state: "unavailable" },
  { media_storage_path: null },
])("refuses a non-ready or non-Meta message: %j", async (change) => {
  const data = (await h.message()).data;
  h.message.mockResolvedValue({ data: { ...data, ...change }, error: null });
  expect((await POST(request({ messageId: data.id }))).status).toBe(404);
  expect(h.signWhatsApp).not.toHaveBeenCalled();
});
it("withholds the WhatsApp signed URL when audit storage fails", async () => {
  h.audit.mockResolvedValue(false);
  const response = await POST(
    request({ messageId: "00000000-0000-4000-8000-000000000001" }),
  );
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "audit_unavailable" });
});
it("does not accept the WhatsApp bucket through a browser-supplied path", async () => {
  expect(
    (
      await POST(
        request({ bucket: "whatsapp-documents", path: "messages/anything" }),
      )
    ).status,
  ).toBe(400);
  expect(h.signWhatsApp).not.toHaveBeenCalled();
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
