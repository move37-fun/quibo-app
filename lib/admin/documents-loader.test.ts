import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  page: vi.fn(),
  from: vi.fn(),
  metadata: {
    id: "b",
    upload_link_id: "old",
    account_label: null,
    lead: { name: "Fixture", tax_year: "2025/26" },
  },
}));
vi.mock("@/lib/documents/store", () => ({
  getDocumentStore: () => ({ listPage: h.page }),
}));
vi.mock("@/lib/admin/data", () => ({
  getAdminSupabase: () => ({ from: h.from }),
}));
vi.mock("@/lib/admin/lead-detail", () => ({ summarizeBatchParse: vi.fn() }));

import { loadAdminDocuments } from "./documents";

beforeEach(() => {
  h.page.mockReset().mockResolvedValue({
    total: 1,
    rows: [
      {
        id: "d",
        batchId: "b",
        leadId: "lead",
        documentType: "cis",
        fileIndex: 0,
        storageBucket: "cis-statements",
        storagePath: "lead/cis.pdf",
        name: "CIS.pdf",
        mimeType: "application/pdf",
        sizeBytes: 12,
        uploadedAt: "2026-10-01",
        sha256: null,
        removedAt: null,
      },
    ],
  });
  h.from.mockReset().mockImplementation((table: string) => {
    if (table === "document_processing_holds")
      return {
        select: () => ({
          in: () => ({ is: async () => ({ data: [], error: null }) }),
        }),
      };
    if (table === "document_batches")
      return {
        select: () => ({
          in: async () => ({ data: [h.metadata], error: null }),
        }),
      };
    const query = {
      eq: () => query,
      order: () => query,
      limit: () => query,
      maybeSingle: async () => ({
        data: {
          outcome: "reconciled",
          recon_code: null,
          detail: null,
          parsed: { periodEnd: "2026-09-30" },
        },
        error: null,
      }),
    };
    return { select: () => query };
  });
});
it("loads canonical batch metadata while keeping the inventory scoped to the lead", async () => {
  const inventory = await loadAdminDocuments({
    leadId: "lead",
    type: "cis",
    offset: 0,
    limit: 50,
  });
  expect(h.page).toHaveBeenCalledWith({
    leadId: "lead",
    type: "cis",
    offset: 0,
    limit: 50,
  });
  expect(inventory.rows[0].processingGroupId).toBe("old");
  expect(inventory.rows[0].period).toBe("Ending 2026-09-30");
  expect(inventory.rows[0].parse.status).toBe("reconciled");
});
it("rejects a metadata read failure instead of silently dropping a file", async () => {
  h.from.mockImplementation((table: string) => {
    if (table === "document_processing_holds")
      return {
        select: () => ({
          in: () => ({ is: async () => ({ data: [], error: null }) }),
        }),
      };
    return {
      select: () => ({
        in: async () => ({ data: null, error: { message: "down" } }),
      }),
    };
  });
  await expect(loadAdminDocuments({ offset: 0, limit: 50 })).rejects.toThrow(
    "Could not read document metadata",
  );
});
