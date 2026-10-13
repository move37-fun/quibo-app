import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  contract: vi.fn(),
  attempts: vi.fn(),
  parse: vi.fn(),
  categorize: vi.fn(),
  proposals: vi.fn(),
}));
vi.mock("./runs", () => ({
  TestRunError: class extends Error {
    constructor(public code: string) {
      super(code);
    }
  },
  requireAdminActor: () => {},
  currentRunContract: mocks.contract,
  loadTestRun: mocks.load,
}));
vi.mock("@/lib/documents/parse-store", () => ({
  listDocumentParseAttempts: mocks.attempts,
}));
vi.mock("@/lib/bank-statements/pipeline", () => ({
  runParseFile: mocks.parse,
  runCategorize: mocks.categorize,
}));
vi.mock("@/lib/bank-statements/proposal-store", () => ({
  getProposalsForBatch: mocks.proposals,
}));

import { advanceTestRun } from "./run-worker";

const file = {
  documentId: "document-1",
  batchId: "batch-1",
  documentType: "bank",
  fileIndex: 0,
  sha256: "a".repeat(64),
  storageBucket: "bank-statements",
  storagePath: "test/case-1/batch-1/one.pdf",
  name: "One.pdf",
  sizeBytes: 10,
  mimeType: "application/pdf",
};
const settings = {
  bank_parse: { model: "model", maxTokens: 1, effort: "high" },
  card_parse: { model: "model", maxTokens: 1, effort: "high" },
  cis_parse: { model: "model", maxTokens: 1, effort: "high" },
  merchant_category: { model: "model", maxTokens: 1, effort: "medium" },
};
const schemaHashes = {
  bank_parse: "a",
  card_parse: "b",
  cis_parse: "c",
  merchant_category: "d",
};
const actor = {
  id: "admin",
  email: "admin@example.invalid",
  role: "admin",
} as const;

function run(stepResults: Record<string, unknown>[] = []) {
  return {
    id: "run-2",
    testLeadId: "case-1",
    status: "running",
    manifest: [file],
    stepResults,
    settingsSnapshot: settings,
    schemaHashes,
    promptVersionIds: {},
  };
}

function client() {
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "claim_admin_ai_test_step") return { data: true, error: null };
    if (name === "finish_admin_ai_test_step")
      return { data: true, error: null };
    throw new Error(`Unexpected RPC ${name}: ${JSON.stringify(args)}`);
  });
  return { rpc } as unknown as SupabaseClient & { rpc: typeof rpc };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.contract.mockResolvedValue({ settings, schemaHashes });
  mocks.load.mockImplementation(async () => run());
  mocks.attempts.mockResolvedValue([]);
  mocks.parse.mockResolvedValue({
    kind: "ok",
    report: {
      outcome: "reconciled",
      stored: true,
      reconCode: null,
    },
  });
  mocks.proposals.mockResolvedValue([]);
});

it("reprocesses a document for this run and pins its expected identity", async () => {
  const database = client();
  const result = await advanceTestRun(database, "run-2", actor as never);
  expect(mocks.attempts).toHaveBeenCalledWith(
    {
      documentId: "document-1",
      testRunId: "run-2",
    },
    database,
  );
  expect(mocks.parse).toHaveBeenCalledWith(
    expect.objectContaining({
      batchId: "batch-1",
      index: 0,
      force: true,
      testRun: expect.objectContaining({
        id: "run-2",
        expectedDocument: expect.objectContaining({ id: "document-1" }),
      }),
    }),
  );
  expect(result.step).toMatchObject({ kind: "parse", outcome: "reconciled" });
});

it("resumes from its own saved attempt after a crash without sending again", async () => {
  mocks.attempts.mockResolvedValue([
    { outcome: "reconciled", reconCode: null },
  ]);
  const result = await advanceTestRun(client(), "run-2", actor as never);
  expect(mocks.parse).not.toHaveBeenCalled();
  expect(result.step).toMatchObject({
    documentId: "document-1",
    outcome: "reconciled",
  });
});

it("does not categorize a failed unreconciled batch", async () => {
  mocks.load.mockImplementation(async () =>
    run([
      {
        kind: "parse",
        documentId: "document-1",
        outcome: "failed",
      },
    ]),
  );
  mocks.categorize.mockResolvedValue({
    kind: "refused",
    code: "batch_incomplete",
    status: 409,
  });
  const result = await advanceTestRun(client(), "run-2", actor as never);
  expect(mocks.categorize).toHaveBeenCalledWith(
    expect.objectContaining({
      testRun: expect.objectContaining({
        id: "run-2",
        expectedDocumentIds: ["document-1"],
      }),
    }),
  );
  expect(result.step).toMatchObject({
    kind: "categorize",
    outcome: "skipped",
    code: "batch_incomplete",
  });
  expect(mocks.parse).not.toHaveBeenCalled();
});

it("keeps a failed first file visible and processes the next pinned file", async () => {
  const second = {
    ...file,
    documentId: "document-2",
    fileIndex: 1,
    storagePath: "test/case-1/batch-1/two.pdf",
  };
  mocks.load.mockImplementation(async () => ({
    ...run([
      {
        kind: "parse",
        documentId: "document-1",
        outcome: "failed",
        code: "balance_mismatch",
      },
    ]),
    manifest: [file, second],
  }));
  const result = await advanceTestRun(client(), "run-2", actor as never);
  expect(mocks.parse).toHaveBeenCalledWith(
    expect.objectContaining({
      index: 1,
      testRun: expect.objectContaining({
        expectedDocument: expect.objectContaining({ id: "document-2" }),
      }),
    }),
  );
  expect(result.step).toMatchObject({
    documentId: "document-2",
    outcome: "reconciled",
  });
});
