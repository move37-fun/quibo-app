import { createHash } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import {
  bankSourcePdf,
  sourceStatement,
} from "../../test/helpers/bank-source-pdf";
import { runBankSourceValidation } from "./source-validation";

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(),
  files: vi.fn(),
  attempts: vi.fn(),
  snapshot: vi.fn(),
  begin: vi.fn(),
  finish: vi.fn(),
  url: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/config/bank-source-validation", () => ({
  isBankSourceValidationEnabled: mocks.enabled,
}));
vi.mock("@/lib/documents/parse-store", () => ({
  listParseDocumentsForBatch: mocks.files,
  listDocumentParseAttempts: mocks.attempts,
}));
vi.mock("./source-validation-store", () => ({
  getBankValidationSnapshot: mocks.snapshot,
  beginBankSourceValidation: mocks.begin,
  finishBankSourceValidation: mocks.finish,
}));
vi.mock("./store", () => ({
  getBankStatementStore: () => ({ createSignedUrl: mocks.url }),
}));
const id = (n: number) =>
  `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const batchId = id(1),
  documentId = id(2),
  attemptId = id(3),
  claim = id(4);
beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.enabled.mockReturnValue(true);
  const pdf = await bankSourcePdf();
  const sha256 = createHash("sha256").update(pdf).digest("hex");
  mocks.files.mockResolvedValue([
    { id: documentId, batchId, fileIndex: 0, documentType: "bank", sha256 },
  ]);
  mocks.attempts.mockResolvedValue([
    { id: attemptId, documentId, parsed: sourceStatement() },
  ]);
  mocks.snapshot.mockResolvedValue({
    batchId,
    documentId,
    attemptId,
    sha256,
    leadId: id(5),
    parseDigest: "a".repeat(64),
    manifestDigest: "b".repeat(64),
    recoveryGeneration: 0,
    validatorVersion: "2026-11-03.1",
    testRunId: null,
  });
  mocks.begin.mockResolvedValue({ kind: "claimed", id: claim });
  mocks.finish.mockImplementation(async (_id, result) => result);
  mocks.url.mockResolvedValue("https://storage.example.invalid/synthetic.pdf");
  mocks.fetch.mockResolvedValue(new Response(new Uint8Array(pdf)));
});
it("persists a claim before reading canonical bytes and uses the real local verifier", async () => {
  expect(await runBankSourceValidation({ batchId, index: 0 })).toMatchObject({
    kind: "verified",
  });
  expect(mocks.begin.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.fetch.mock.invocationCallOrder[0],
  );
  expect(mocks.finish).toHaveBeenCalledWith(
    claim,
    expect.objectContaining({
      kind: "verified",
      evidence: expect.objectContaining({ rowCount: 5 }),
    }),
  );
});
it("does nothing while the feature is closed", async () => {
  mocks.enabled.mockReturnValue(false);
  expect(await runBankSourceValidation({ batchId, index: 0 })).toMatchObject({
    kind: "unavailable",
  });
  expect(mocks.files).not.toHaveBeenCalled();
  expect(mocks.begin).not.toHaveBeenCalled();
  expect(mocks.fetch).not.toHaveBeenCalled();
});
it.each(["busy", "verified", "rejected"])(
  "does not rerun a %s snapshot",
  async (kind) => {
    mocks.begin.mockResolvedValue({ kind });
    expect(await runBankSourceValidation({ batchId, index: 0 })).toMatchObject({
      kind,
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  },
);
it("records a mismatching canonical fingerprint without trusting extracted content", async () => {
  mocks.fetch.mockResolvedValue(new Response(new Uint8Array([1, 2, 3])));
  expect(await runBankSourceValidation({ batchId, index: 0 })).toMatchObject({
    kind: "rejected",
    reason: "hash_mismatch",
  });
});
it("checks the exact latest immutable parse attempt", async () => {
  mocks.attempts.mockResolvedValue([{ id: id(99), parsed: sourceStatement() }]);
  expect(await runBankSourceValidation({ batchId, index: 0 })).toMatchObject({
    kind: "stale",
  });
  expect(mocks.fetch).not.toHaveBeenCalled();
});
it("records a local infrastructure failure for bounded retry", async () => {
  mocks.fetch.mockRejectedValue(new Error("network"));
  mocks.finish.mockResolvedValue({ kind: "retry" });
  expect(await runBankSourceValidation({ batchId, index: 0 })).toMatchObject({
    kind: "busy",
  });
  expect(mocks.finish).toHaveBeenCalledWith(claim, { kind: "transient" });
});
it("does not report success if evidence becomes stale while checking the source", async () => {
  mocks.finish.mockResolvedValue({ kind: "stale" });
  expect(await runBankSourceValidation({ batchId, index: 0 })).toEqual({
    kind: "stale",
  });
});
