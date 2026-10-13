import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/lib/admin/document-transactions-load", () => ({
  loadDocumentTransactions: h.load,
}));

import { loadDocumentBatches } from "./DocumentsView";

it("keeps the merged document transaction review attached to its original processing batch", async () => {
  const transactions = {
    kind: "ready",
    rows: [
      {
        sourceFileIndex: 3,
        name: "FIXTURE",
        merchant: "fixture",
        category: "Materials",
        reasoning: "Fixture",
      },
    ],
  };
  h.load.mockResolvedValue(transactions);
  const rows = [
    {
      id: "doc",
      batchId: "canonical",
      processingGroupId: "legacy",
      documentType: "bank",
      fileIndex: 3,
      storagePath: "lead/file.pdf",
      name: "file.pdf",
      uploadedAt: "2026-10-01",
      parse: {
        name: "file.pdf",
        path: "lead/file.pdf",
        status: "reconciled",
        reconCode: null,
        detail: null,
      },
      categorization: "Not categorised",
    },
  ] as unknown as Parameters<typeof loadDocumentBatches>[0];
  const batches = await loadDocumentBatches(rows);
  expect(h.load).toHaveBeenCalledWith("legacy");
  expect(batches[0].transactions).toEqual(transactions);
  expect(batches[0].files[3].documentId).toBe("doc");
});
