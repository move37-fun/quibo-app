import { expect, it } from "vitest";
import type { DocumentRecord } from "@/lib/documents/types";
import { projectDocumentRow } from "./documents";

const document: DocumentRecord = {
  id: "doc",
  batchId: "batch",
  leadId: "lead",
  documentType: "credit_card",
  fileIndex: 4,
  storageBucket: "bank-statements",
  storagePath: "lead/file",
  name: "Card.pdf",
  mimeType: null,
  sizeBytes: null,
  uploadedAt: "2026-01-01",
  sha256: null,
  removedAt: null,
};
it("projects only metadata and labels unavailable evidence honestly", () => {
  const row = projectDocumentRow(
    document,
    {
      processingGroupId: "old",
      account: "Card",
      leadName: "Fixture",
      taxYear: "2025/26",
    },
    null,
    true,
    "Couldn't load categorisation",
  );
  expect(row.parseReadFailed).toBe(true);
  expect(row.fileIndex).toBe(4);
  expect(row.categorization).toBe("Couldn't load categorisation");
  expect(JSON.stringify(row)).not.toContain("uploadToken");
});
it("marks a reconciled CIS file as outside expense categorisation without exposing transcriptions", () => {
  const row = projectDocumentRow(
    { ...document, documentType: "cis" },
    { processingGroupId: "old", account: null, leadName: null, taxYear: null },
    {
      outcome: "reconciled",
      recon_code: null,
      detail: null,
      parsed: { transactions: ["private"] },
    },
    false,
    "Not categorised",
  );
  expect(row.parse.status).toBe("reconciled");
  expect(row.categorization).toBe("CIS statement (not expense categorisation)");
  expect(JSON.stringify(row)).not.toContain("private");
  expect(row).not.toHaveProperty("parsed");
});

it("includes statement periods as metadata without sending the parse payload", () => {
  const row = projectDocumentRow(
    document,
    {
      processingGroupId: "old",
      account: "Card",
      leadName: null,
      taxYear: null,
      period: "2026-09-01 to 2026-09-30",
    },
    null,
    false,
    "Not categorised",
  );
  expect(row.period).toBe("2026-09-01 to 2026-09-30");
});

it("surfaces narrow hold evidence for staff review", () => {
  const row = projectDocumentRow(
    document,
    {
      processingGroupId: "old",
      account: null,
      leadName: null,
      taxYear: null,
    },
    null,
    false,
    "Not categorised",
    {
      id: "hold-id",
      reason: "uncertain_ai",
      detectedAt: "2026-10-22T00:00:00Z",
    },
  );
  expect(row.processingHold).toEqual({
    id: "hold-id",
    reason: "uncertain_ai",
    detectedAt: "2026-10-22T00:00:00Z",
  });
  expect(JSON.stringify(row.processingHold)).not.toMatch(
    /request_id|sha256|storage_path/,
  );
});
