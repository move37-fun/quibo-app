import { beforeEach, describe, expect, it, vi } from "vitest";

const maybeSingle = vi.fn();
vi.mock("@/lib/admin/data", () => ({
  getAdminSupabase: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
  }),
}));

const listCisFiles = vi.fn();
vi.mock("@/lib/admin/files", () => ({
  listCisFiles: (leadId: string, token: string) => listCisFiles(leadId, token),
}));

import { getCisParseTarget } from "@/lib/cis-documents/parse-target";

beforeEach(() => {
  maybeSingle.mockReset();
  listCisFiles.mockReset();
  listCisFiles.mockResolvedValue([]);
});

describe("getCisParseTarget", () => {
  it("reads the file list off the jsonb when it is populated", async () => {
    maybeSingle.mockResolvedValue({
      data: {
        id: "doc-1",
        lead_id: "lead-1",
        upload_token: "tok",
        files: [
          {
            name: "march.pdf",
            type: "application/pdf",
            size: 10,
            path: "lead-1/tok/march.pdf",
          },
        ],
      },
      error: null,
    });

    const result = await getCisParseTarget("doc-1");
    expect(result).toEqual({
      ok: true,
      target: {
        documentId: "doc-1",
        leadId: "lead-1",
        uploadToken: "tok",
        files: [
          {
            path: "lead-1/tok/march.pdf",
            name: "march.pdf",
            type: "application/pdf",
          },
        ],
      },
    });
    // No listing needed when the jsonb answers — it also gives stable ordering.
    expect(listCisFiles).not.toHaveBeenCalled();
  });

  it("falls back to the bucket listing for a row written before the files column", async () => {
    // Not hypothetical: on quibo-live the ONLY submitted CIS document has an empty
    // jsonb, because it predates the 1 Sep 2026 column and no backfill is possible
    // (sizes live only on the storage objects).
    maybeSingle.mockResolvedValue({
      data: { id: "doc-1", lead_id: "lead-1", upload_token: "tok", files: [] },
      error: null,
    });
    listCisFiles.mockResolvedValue([
      { name: "april.pdf", path: "lead-1/tok/april.pdf" },
    ]);

    const result = await getCisParseTarget("doc-1");
    expect(listCisFiles).toHaveBeenCalledWith("lead-1", "tok");
    expect(result).toEqual({
      ok: true,
      target: {
        documentId: "doc-1",
        leadId: "lead-1",
        uploadToken: "tok",
        // A listed object carries no MIME — the route resolves it from the fetch, and
        // buildStatementBlock refuses an unsupported one with a diagnostic.
        files: [{ path: "lead-1/tok/april.pdf", name: "april.pdf", type: "" }],
      },
    });
  });

  it("cannot list without a lead id, and says so with an empty file list", async () => {
    maybeSingle.mockResolvedValue({
      data: { id: "doc-1", lead_id: null, upload_token: "tok", files: [] },
      error: null,
    });
    const result = await getCisParseTarget("doc-1");
    expect(listCisFiles).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: true,
      target: {
        documentId: "doc-1",
        leadId: null,
        uploadToken: "tok",
        files: [],
      },
    });
  });

  it("reports not_found for a missing document", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });
    expect(await getCisParseTarget("nope")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("reports read_failed — NOT not_found — when the query errors", async () => {
    // Distinct on purpose: 404 tells the caller the submission does not exist, which
    // during a database blip is a confident lie.
    maybeSingle.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect(await getCisParseTarget("doc-1")).toEqual({
      ok: false,
      reason: "read_failed",
    });
  });

  it("reports read_failed rather than throwing when the client rejects", async () => {
    maybeSingle.mockRejectedValue(new Error("network"));
    expect(await getCisParseTarget("doc-1")).toEqual({
      ok: false,
      reason: "read_failed",
    });
  });
});
