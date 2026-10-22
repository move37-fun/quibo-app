import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  upload: vi.fn(),
  remove: vi.fn(),
  save: vi.fn(),
  configured: true,
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () =>
    h.configured
      ? { storage: { from: () => ({ upload: h.upload, remove: h.remove }) } }
      : null,
}));
vi.mock("./store", () => ({
  SupabaseContactStore: class {
    save = h.save;
  },
}));

import { saveContactDocuments } from "./documents";

const enquiry = {
  name: "Dave",
  email: "dave@example.com",
  message: "PAYE documents",
  consent: true,
  consentAt: "2026-10-20T12:00:00Z",
};
const pdf = (name = "p60.pdf") =>
  new File(["%PDF-1.4\nsynthetic"], name, { type: "application/pdf" });
beforeEach(() => {
  h.configured = true;
  h.upload.mockReset().mockResolvedValue({ error: null });
  h.remove.mockReset().mockResolvedValue({ error: null });
  h.save.mockReset().mockResolvedValue({ ok: true, id: "enquiry-1" });
});

it("saves a private manifest with server-owned paths after every PDF uploads", async () => {
  expect(
    await saveContactDocuments(
      enquiry,
      [pdf("../p60.pdf"), pdf("p60.pdf")],
      "verified-lead",
    ),
  ).toEqual({ ok: true, id: "enquiry-1" });
  expect(h.upload).toHaveBeenCalledTimes(2);
  const paths = h.upload.mock.calls.map(([path]) => path);
  expect(new Set(paths).size).toBe(2);
  expect(
    paths.every(
      (path) => path.startsWith("verified-lead/") && !path.includes(".."),
    ),
  ).toBe(true);
  expect(h.save).toHaveBeenCalledWith(
    expect.objectContaining({
      leadId: "verified-lead",
      attachments: paths.map((path) => ({ name: "p60.pdf", path, size: 18 })),
    }),
  );
  expect(h.remove).not.toHaveBeenCalled();
});

it("rejects a file that only claims to be a PDF", async () => {
  const result = await saveContactDocuments(
    enquiry,
    [new File(["<html>"], "fake.pdf", { type: "application/pdf" })],
    "verified-lead",
  );
  expect(result.ok).toBe(false);
  expect(h.upload).not.toHaveBeenCalled();
  expect(h.save).not.toHaveBeenCalled();
});

it.each(["upload", "manifest"])(
  "removes already uploaded files when the %s fails",
  async (failure) => {
    if (failure === "upload")
      h.upload
        .mockResolvedValueOnce({ error: null })
        .mockResolvedValueOnce({ error: { message: "failed" } });
    else h.save.mockResolvedValue({ ok: false });
    expect(
      (
        await saveContactDocuments(
          enquiry,
          [pdf(), pdf("p45.pdf")],
          "verified-lead",
        )
      ).ok,
    ).toBe(false);
    const paths = h.upload.mock.calls.map(([path]) => path);
    expect(h.remove).toHaveBeenCalledWith(
      failure === "upload" ? paths.slice(0, 1) : paths,
    );
  },
);

it("does not claim documents were saved when storage is unconfigured", async () => {
  h.configured = false;
  expect(
    (await saveContactDocuments(enquiry, [pdf()], "verified-lead")).ok,
  ).toBe(false);
  expect(h.upload).not.toHaveBeenCalled();
  expect(h.save).not.toHaveBeenCalled();
});

it("keeps public support files private without inventing a case association", async () => {
  expect((await saveContactDocuments(enquiry, [pdf()])).ok).toBe(true);
  expect(h.upload.mock.calls[0][0]).toMatch(
    /^enquiries\/[a-f0-9-]+\/0-p60\.pdf$/,
  );
  expect(h.save).toHaveBeenCalledWith(
    expect.objectContaining({
      attachments: expect.arrayContaining([
        expect.objectContaining({ name: "p60.pdf" }),
      ]),
    }),
  );
  expect(h.save.mock.calls[0][0]).not.toHaveProperty("leadId");
});
