import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  contract: vi.fn(),
  attempts: vi.fn(),
  parse: vi.fn(),
  categorize: vi.fn(),
  proposals: vi.fn(),
  audit: vi.fn(),
  cisSend: vi.fn(),
  rawSave: vi.fn(),
  sourceEnabled: false,
  sourceVerify: vi.fn(),
}));
vi.mock("@/config/bank-source-validation", () => ({
  isBankSourceValidationEnabled: () => mocks.sourceEnabled,
}));
vi.mock("@/lib/bank-statements/source-validation", () => ({
  runBankSourceValidation: mocks.sourceVerify,
}));
vi.mock("@/config/ai-parse", () => ({ AI_PARSE_ENABLED: true }));
vi.mock("@/lib/cis-documents/parsed-store", () => ({
  recordParsedCisStatement: async () => true,
}));
vi.mock("@/lib/env", () => ({ readEnv: () => "fixture-key" }));
vi.mock("@/lib/admin/audit", () => ({ logAdminAction: mocks.audit }));
vi.mock("@/lib/anthropic/parse-statement", () => ({
  PARSE_MODEL: "fixture",
  sendCisStatementForParse: mocks.cisSend,
}));
vi.mock("./prompts", () => ({
  resolveTestPromptVersion: async () => ({
    id: "cis-version",
    text: "fixture",
  }),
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
vi.mock("@/lib/ai-corpus/store", () => ({
  saveCorpusModelResponse: mocks.rawSave,
}));

import { sourceStatement } from "../../test/helpers/bank-source-pdf";
import { sha256Bytes } from "./request-snapshot";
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
  display_name: "Fixture admin",
  avatar_url: null,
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
  mocks.sourceEnabled = false;
  mocks.contract.mockResolvedValue({ settings, schemaHashes });
  mocks.load.mockImplementation(async () => run());
  mocks.attempts.mockResolvedValue([]);
  mocks.audit.mockResolvedValue(true);
  mocks.rawSave.mockResolvedValue("evidence-id");
  mocks.cisSend.mockResolvedValue({ ok: false, error: "fixture failure" });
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

it("retains only a document ID in CIS parse audit when the filename is sensitive", async () => {
  const bytes = new TextEncoder().encode("%PDF-fixture");
  const cis = {
    ...file,
    documentType: "cis",
    storageBucket: "cis-statements",
    storagePath: "test/case-1/batch-1/Jane-account-123.pdf",
    sha256: await sha256Bytes(bytes),
  };
  mocks.load.mockResolvedValue({ ...run(), manifest: [cis] });
  const db = client() as unknown as Record<string, unknown>;
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({
      error: null,
      data: {
        id: cis.documentId,
        lead_id: "case-1",
        batch_id: cis.batchId,
        document_type: "cis",
        storage_bucket: cis.storageBucket,
        storage_path: cis.storagePath,
        sha256: cis.sha256,
        mime_type: cis.mimeType,
        file_index: 0,
        removed_at: null,
      },
    }),
  };
  db.from = () => query;
  db.storage = {
    from: () => ({
      createSignedUrl: async () => ({
        data: { signedUrl: "https://fixture.invalid/pdf" },
        error: null,
      }),
    }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(bytes)),
  );
  try {
    await advanceTestRun(db as unknown as SupabaseClient, "run-2", actor);
    expect(mocks.cisSend).toHaveBeenCalledWith(
      expect.objectContaining({
        costContext: {
          leadId: "case-1",
          documentId: cis.documentId,
          batchId: cis.batchId,
          testRunId: "run-2",
        },
      }),
    );
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ subjectId: cis.documentId }),
    );
    expect(JSON.stringify(mocks.audit.mock.calls)).not.toContain(
      "Jane-account",
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it("accepts pinned settings after Postgres JSONB reorders their keys", async () => {
  const saved = run();
  saved.settingsSnapshot = Object.fromEntries(
    Object.entries(settings).map(([kind, value]) => [
      kind,
      {
        model: value.model,
        effort: value.effort,
        maxTokens: value.maxTokens,
      },
    ]),
  ) as typeof settings;
  mocks.load.mockResolvedValue(saved);
  const db = client();
  await expect(advanceTestRun(db, "run-2", actor)).resolves.toMatchObject({
    status: "running",
  });
  expect(mocks.parse).toHaveBeenCalled();
});

it("terminates a stale settings run so its case can be rerun", async () => {
  mocks.load.mockResolvedValue({
    ...run(),
    settingsSnapshot: {
      ...settings,
      bank_parse: { ...settings.bank_parse, maxTokens: 99 },
    },
  });
  const db = client();
  await expect(advanceTestRun(db, "run-2", actor)).resolves.toMatchObject({
    status: "failed",
    step: { kind: "complete", outcome: "failed", code: "contract_changed" },
  });
  expect(mocks.parse).not.toHaveBeenCalled();
  expect(db.rpc).toHaveBeenCalledWith(
    "finish_admin_ai_test_step",
    expect.objectContaining({ p_status: "failed" }),
  );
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

it("passes a test-run-only raw response recorder to bank parsing", async () => {
  mocks.parse.mockImplementation(async (input) => {
    expect(await input.testRun.onModelResponse('{"fixture":true}')).toBe(true);
    return {
      kind: "ok",
      report: { outcome: "reconciled", stored: true, reconCode: null },
    };
  });
  const database = client();
  await advanceTestRun(database, "run-2", actor as never);
  expect(mocks.rawSave).toHaveBeenCalledWith(database, {
    runId: "run-2",
    documentId: "document-1",
    stage: "bank_parse",
    rawResponse: '{"fixture":true}',
  });
});

it("passes the categorizer response recorder without a document ID", async () => {
  mocks.load.mockImplementation(async () =>
    run([{ kind: "parse", documentId: "document-1", outcome: "reconciled" }]),
  );
  mocks.categorize.mockImplementation(async (input) => {
    expect(await input.testRun.onModelResponse('{"assignments":[]}')).toBe(
      true,
    );
    return { kind: "ok", report: { stored: true } };
  });
  const database = client();
  await advanceTestRun(database, "run-2", actor as never);
  expect(mocks.rawSave).toHaveBeenCalledWith(database, {
    runId: "run-2",
    stage: "merchant_category",
    rawResponse: '{"assignments":[]}',
  });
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

it("runs scoped local source verification before categorization without another model call", async () => {
  mocks.sourceEnabled = true;
  mocks.load.mockResolvedValue(
    run([
      {
        kind: "parse",
        documentId: file.documentId,
        outcome: "failed",
        code: "missing_balances",
      },
    ]),
  );
  mocks.attempts.mockResolvedValue([{ parsed: sourceStatement() }]);
  mocks.sourceVerify.mockResolvedValue({ kind: "verified" });
  const db = client();
  await advanceTestRun(db, "run-2", actor);
  expect(mocks.sourceVerify).toHaveBeenCalledWith({
    batchId: file.batchId,
    index: 0,
    testRunId: "run-2",
  });
  expect(mocks.parse).not.toHaveBeenCalled();
  expect(mocks.categorize).not.toHaveBeenCalled();
  expect(db.rpc).toHaveBeenCalledWith(
    "finish_admin_ai_test_step",
    expect.objectContaining({
      p_result: expect.objectContaining({
        kind: "verify_bank_source",
        outcome: "running_balances_verified",
      }),
    }),
  );
});
it("completes a categorized run while retaining the original missing-balances parse history", async () => {
  mocks.sourceEnabled = true;
  mocks.load.mockResolvedValue(
    run([
      {
        kind: "parse",
        documentId: file.documentId,
        outcome: "failed",
        code: "missing_balances",
      },
      {
        kind: "verify_bank_source",
        documentId: file.documentId,
        outcome: "running_balances_verified",
      },
      { kind: "categorize", batchId: file.batchId, outcome: "proposed" },
    ]),
  );
  const db = client();
  await advanceTestRun(db, "run-2", actor);
  expect(db.rpc).toHaveBeenCalledWith(
    "finish_admin_ai_test_step",
    expect.objectContaining({ p_status: "completed" }),
  );
  expect(mocks.parse).not.toHaveBeenCalled();
});
