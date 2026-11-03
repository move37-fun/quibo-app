import { createHash } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";

const canonical = vi.hoisted(() => ({
  find: vi.fn(),
  listFiles: vi.fn(),
  listAttempts: vi.fn(),
  record: vi.fn(),
  holds: vi.fn(),
  enabled: vi.fn(),
  validations: vi.fn(),
}));
vi.mock("@/lib/documents/parse-store", () => ({
  findParseDocumentByPath: canonical.find,
  listParseDocumentsForBatch: canonical.listFiles,
  listDocumentParseAttempts: canonical.listAttempts,
  recordDocumentParseAttempt: canonical.record,
}));
vi.mock("./file-decision-store", () => ({
  listHeldFileDecisions: canonical.holds,
}));

vi.mock("@/config/bank-source-validation", () => ({
  isBankSourceValidationEnabled: canonical.enabled,
}));
vi.mock("./source-validation-store", () => ({
  getCurrentBankValidations: canonical.validations,
}));

import {
  getParsedStatementsForBatch,
  recordParsedStatement,
} from "./parsed-store";

const file = {
  id: "file-1",
  batchId: "batch-1",
  leadId: "lead-1",
  documentType: "credit_card",
  fileIndex: 0,
  storagePath: "lead/card.pdf",
};
const row = {
  batchId: "batch-1",
  leadId: "lead-1",
  filePath: "lead/card.pdf",
  sourceType: "credit_card" as const,
  outcome: "failed" as const,
  reconCode: "balance_mismatch",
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
  canonical.holds.mockResolvedValue([]);
  canonical.enabled.mockReturnValue(false);
  canonical.validations.mockResolvedValue([]);
});

it("records a card failure on the exact canonical file with provenance", async () => {
  expect(await recordParsedStatement(row)).toBe(true);
  expect(canonical.find).toHaveBeenCalledWith("bank-statements", row.filePath);
  expect(canonical.record).toHaveBeenCalledWith(
    expect.objectContaining({
      documentId: "file-1",
      documentType: "credit_card",
      leadId: "lead-1",
      outcome: "failed",
      reconCode: "balance_mismatch",
      parsed: null,
      promptSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      schemaSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    }),
  );
  expect(JSON.stringify(canonical.record.mock.calls[0][0])).not.toContain(
    "raw_response",
  );
});

it("refuses a mismatched document family before writing evidence", async () => {
  canonical.find.mockResolvedValue({ ...file, documentType: "bank" });
  expect(await recordParsedStatement(row)).toBe(false);
  expect(canonical.record).not.toHaveBeenCalled();
});

it("preserves failed then successful attempts for one card and a separate bank", async () => {
  const bank = {
    ...file,
    id: "file-2",
    documentType: "bank",
    fileIndex: 1,
    storagePath: "lead/bank.pdf",
  };
  canonical.listFiles.mockResolvedValue([file, bank]);
  canonical.listAttempts.mockImplementation(
    async ({ documentId }: { documentId: string }) =>
      documentId === "file-1"
        ? [
            {
              documentType: "credit_card",
              leadId: "lead-1",
              outcome: "failed",
              reconCode: "balance_mismatch",
              detail: "Mismatch",
              parsed: null,
              model: "claude",
              usage: null,
              parsedAt: "2026-10-13T10:00:00Z",
            },
            {
              documentType: "credit_card",
              leadId: "lead-1",
              outcome: "reconciled",
              reconCode: null,
              detail: null,
              parsed: { transactions: [] },
              model: "claude",
              usage: null,
              parsedAt: "2026-10-13T11:00:00Z",
            },
          ]
        : [
            {
              documentType: "bank",
              leadId: "lead-1",
              outcome: "reconciled",
              reconCode: null,
              detail: null,
              parsed: { transactions: [] },
              model: "claude",
              usage: null,
              parsedAt: "2026-10-13T10:30:00Z",
            },
          ],
  );
  const result = await getParsedStatementsForBatch("batch-1");
  expect(result?.map((attempt) => [attempt.filePath, attempt.outcome])).toEqual(
    [
      ["lead/card.pdf", "failed"],
      ["lead/bank.pdf", "reconciled"],
      ["lead/card.pdf", "reconciled"],
    ],
  );
  expect(canonical.listAttempts).toHaveBeenCalledWith({ documentId: "file-2" });
});

it("keeps held files visible and distinguishes empty success from a read failure", async () => {
  canonical.listFiles.mockResolvedValue([]);
  expect(await getParsedStatementsForBatch("batch-1")).toEqual([]);
  canonical.holds.mockResolvedValue([
    {
      batchId: "batch-1",
      leadId: "lead-1",
      filePath: "lead/card.pdf",
      sourceType: "credit_card",
      decidedAt: "2026-10-13T12:00:00Z",
    },
  ]);
  expect((await getParsedStatementsForBatch("batch-1"))?.[0]).toMatchObject({
    outcome: "held",
    filePath: "lead/card.pdf",
  });
  canonical.listFiles.mockRejectedValue(new Error("offline"));
  expect(await getParsedStatementsForBatch("batch-1")).toBeNull();
});

it("fails closed on a stored attempt with a different document family", async () => {
  canonical.listAttempts.mockResolvedValue([
    {
      documentType: "bank",
      leadId: "lead-1",
      outcome: "reconciled",
      parsedAt: "2026-10-13T10:00:00Z",
    },
  ]);
  expect(await getParsedStatementsForBatch("batch-1")).toBeNull();
});

it("retains canonical identity and binds source evidence to the exact attempt", async () => {
  canonical.enabled.mockReturnValue(true);
  canonical.listFiles.mockResolvedValue([
    { ...file, documentType: "bank", sha256: "a".repeat(64) },
  ]);
  canonical.listAttempts.mockResolvedValue([
    {
      id: "attempt-1",
      documentType: "bank",
      leadId: "lead-1",
      parsed: { transactions: [] },
      parsedAt: "2026-11-03",
      schemaSha256: "b".repeat(64),
      ruleVersion: "v1",
    },
  ]);
  const validation = {
    id: "validation-1",
    snapshot: {
      documentId: file.id,
      attemptId: "attempt-1",
      sha256: "a".repeat(64),
    },
    result: {
      kind: "verified",
      evidence: {
        orderedRowsDigest: createHash("sha256").update("[]").digest("hex"),
      },
    },
  };
  canonical.validations.mockResolvedValue([validation]);
  expect((await getParsedStatementsForBatch("batch-1"))?.[0]).toMatchObject({
    documentId: file.id,
    attemptId: "attempt-1",
    sourceSha256: "a".repeat(64),
    schemaSha256: "b".repeat(64),
    sourceValidation: validation,
    sourceValidationEnabled: true,
  });
  canonical.validations.mockResolvedValue([
    {
      ...validation,
      result: {
        kind: "verified",
        evidence: { orderedRowsDigest: "0".repeat(64) },
      },
    },
  ]);
  expect(await getParsedStatementsForBatch("batch-1")).toBeNull();
  canonical.validations.mockResolvedValue([
    { ...validation, snapshot: { ...validation.snapshot, attemptId: "stale" } },
  ]);
  expect(
    (await getParsedStatementsForBatch("batch-1"))?.[0].sourceValidation,
  ).toBeUndefined();
});
it("fails closed on verification-store failure only while enabled", async () => {
  canonical.enabled.mockReturnValue(true);
  canonical.validations.mockResolvedValue(null);
  expect(await getParsedStatementsForBatch("batch-1")).toBeNull();
  canonical.enabled.mockReturnValue(false);
  canonical.validations.mockClear();
  expect(await getParsedStatementsForBatch("batch-1")).toEqual([]);
  expect(canonical.validations).not.toHaveBeenCalled();
});
