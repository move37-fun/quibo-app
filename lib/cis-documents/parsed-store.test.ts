import { beforeEach, expect, it, vi } from "vitest";

const canonical = vi.hoisted(() => ({
  find: vi.fn(),
  listFiles: vi.fn(),
  listAttempts: vi.fn(),
  record: vi.fn(),
}));
vi.mock("@/lib/documents/parse-store", () => ({
  findParseDocumentByPath: canonical.find,
  listParseDocumentsForUploadLink: canonical.listFiles,
  listDocumentParseAttempts: canonical.listAttempts,
  recordDocumentParseAttempt: canonical.record,
}));

import {
  getParsedCisStatementsForDocument,
  recordParsedCisStatement,
} from "./parsed-store";

const file = {
  id: "file-1",
  batchId: "receipt-1",
  leadId: "lead-1",
  documentType: "cis",
  fileIndex: 0,
  storagePath: "lead/tok/march.pdf",
};
const row = {
  documentId: "link-1",
  leadId: "lead-1",
  filePath: "lead/tok/march.pdf",
  outcome: "failed" as const,
  reconCode: "liable_mismatch",
  detail: "Mismatch",
  parsed: null,
  model: "claude",
  usage: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  canonical.find.mockResolvedValue(file);
  canonical.listFiles.mockResolvedValue([file]);
  canonical.listAttempts.mockResolvedValue([]);
  canonical.record.mockResolvedValue("attempt-1");
});

it("records CIS evidence against the file instead of its upload link", async () => {
  expect(await recordParsedCisStatement(row)).toBe(true);
  expect(canonical.find).toHaveBeenCalledWith("cis-statements", row.filePath);
  expect(canonical.record).toHaveBeenCalledWith(
    expect.objectContaining({
      documentId: "file-1",
      documentType: "cis",
      leadId: "lead-1",
      outcome: "failed",
      reconCode: "liable_mismatch",
      promptSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    }),
  );
});

it("rejects a family mismatch and reports a failed insert", async () => {
  canonical.find.mockResolvedValue({ ...file, documentType: "bank" });
  expect(await recordParsedCisStatement(row)).toBe(false);
  expect(canonical.record).not.toHaveBeenCalled();
  canonical.find.mockResolvedValue(file);
  canonical.record.mockRejectedValue(new Error("offline"));
  expect(await recordParsedCisStatement(row)).toBe(false);
});

it("returns all retries in time order on a repeatable link", async () => {
  canonical.listAttempts.mockResolvedValue([
    {
      documentType: "cis",
      leadId: "lead-1",
      outcome: "failed",
      reconCode: "liable_mismatch",
      detail: "Mismatch",
      parsed: null,
      model: "claude",
      usage: null,
      parsedAt: "2026-10-13T10:00:00Z",
    },
    {
      documentType: "cis",
      leadId: "lead-1",
      outcome: "reconciled",
      reconCode: null,
      detail: null,
      parsed: { months: [] },
      model: "claude",
      usage: null,
      parsedAt: "2026-10-13T11:00:00Z",
    },
  ]);
  expect(
    (await getParsedCisStatementsForDocument("link-1"))?.map(
      (attempt) => attempt.outcome,
    ),
  ).toEqual(["failed", "reconciled"]);
  expect(canonical.listFiles).toHaveBeenCalledWith("link-1");
  expect(canonical.listAttempts).toHaveBeenCalledWith({ documentId: "file-1" });
});

it("distinguishes empty success from an unreadable document inventory", async () => {
  canonical.listFiles.mockResolvedValue([]);
  expect(await getParsedCisStatementsForDocument("link-1")).toEqual([]);
  canonical.listFiles.mockRejectedValue(new Error("offline"));
  expect(await getParsedCisStatementsForDocument("link-1")).toBeNull();
});

it("fails closed on a stored attempt with a different document family", async () => {
  canonical.listAttempts.mockResolvedValue([
    {
      documentType: "credit_card",
      outcome: "reconciled",
      parsedAt: "2026-10-13T10:00:00Z",
    },
  ]);
  expect(await getParsedCisStatementsForDocument("link-1")).toBeNull();
});
