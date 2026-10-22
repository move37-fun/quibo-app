import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  link: vi.fn(),
  files: vi.fn(),
  from: vi.fn(),
}));
vi.mock("@/lib/admin/data", () => ({
  getAdminSupabase: () => ({ from: state.from }),
}));
vi.mock("@/lib/documents/parse-store", () => ({
  listParseDocumentsForUploadLink: state.files,
}));

import { getCisParseTarget } from "./parse-target";

beforeEach(() => {
  vi.resetAllMocks();
  state.from.mockImplementation((table: string) => {
    expect(table).toBe("upload_links");
    return { select: () => ({ eq: () => ({ maybeSingle: state.link }) }) };
  });
  state.link.mockResolvedValue({
    data: { id: "link-1", lead_id: "lead-1", upload_token: "tok" },
    error: null,
  });
  state.files.mockResolvedValue([]);
});

it("uses canonical file order and preserves path and MIME on a repeatable link", async () => {
  state.files.mockResolvedValue([
    {
      id: "d1",
      fileIndex: 0,
      storagePath: "lead/tok/march.pdf",
      name: "march.pdf",
      mimeType: "application/pdf",
    },
    {
      id: "d2",
      fileIndex: 1,
      storagePath: "lead/tok/april.jpg",
      name: "april.jpg",
      mimeType: "image/jpeg",
    },
  ]);
  expect(await getCisParseTarget("link-1")).toEqual({
    ok: true,
    target: {
      documentId: "link-1",
      leadId: "lead-1",
      uploadToken: "tok",
      files: [
        {
          id: "d1",
          batchId: undefined,
          sha256: undefined,
          sizeBytes: undefined,
          path: "lead/tok/march.pdf",
          name: "march.pdf",
          type: "application/pdf",
        },
        {
          id: "d2",
          batchId: undefined,
          sha256: undefined,
          sizeBytes: undefined,
          path: "lead/tok/april.jpg",
          name: "april.jpg",
          type: "image/jpeg",
        },
      ],
    },
  });
  expect(state.files).toHaveBeenCalledWith(
    "link-1",
    expect.objectContaining({ from: state.from }),
  );
});

it("distinguishes an empty live manifest from a missing link", async () => {
  expect(await getCisParseTarget("link-1")).toMatchObject({
    ok: true,
    target: { files: [] },
  });
  state.link.mockResolvedValue({ data: null, error: null });
  expect(await getCisParseTarget("missing")).toEqual({
    ok: false,
    reason: "not_found",
  });
});

it("reports link and document read failures as read_failed", async () => {
  state.link.mockResolvedValue({ data: null, error: { message: "offline" } });
  expect(await getCisParseTarget("link-1")).toEqual({
    ok: false,
    reason: "read_failed",
  });
  state.link.mockResolvedValue({
    data: { id: "link-1", lead_id: "lead-1", upload_token: "tok" },
    error: null,
  });
  state.files.mockRejectedValue(new Error("offline"));
  expect(await getCisParseTarget("link-1")).toEqual({
    ok: false,
    reason: "read_failed",
  });
});
