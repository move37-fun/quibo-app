import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  readEnv: vi.fn(),
  getServiceSupabase: vi.fn(),
  createTestCase: vi.fn(),
  uploadTestDocuments: vi.fn(),
  startTestRun: vi.fn(),
  advanceTestRun: vi.fn(),
  loadRunResults: vi.fn(),
  loadTestRun: vi.fn(),
  saveCorpusReport: vi.fn(),
  upsertCorpusCase: vi.fn(),
  listCorpusModelResponses: vi.fn(),
  logAdminAction: vi.fn(),
}));
vi.mock("@/lib/env", () => ({ readEnv: h.readEnv }));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: h.getServiceSupabase,
}));
vi.mock("@/lib/ai-testing/cases", () => ({
  createTestCase: h.createTestCase,
  uploadTestDocuments: h.uploadTestDocuments,
}));
vi.mock("@/lib/ai-testing/runs", () => ({
  startTestRun: h.startTestRun,
  loadTestRun: h.loadTestRun,
}));
vi.mock("@/lib/ai-testing/run-worker", () => ({
  advanceTestRun: h.advanceTestRun,
}));
vi.mock("@/lib/ai-testing/results", () => ({
  loadRunResults: h.loadRunResults,
}));
vi.mock("@/lib/ai-corpus/store", () => ({
  saveCorpusReport: h.saveCorpusReport,
  upsertCorpusCase: h.upsertCorpusCase,
  listCorpusModelResponses: h.listCorpusModelResponses,
}));
vi.mock("@/lib/admin/audit", () => ({ logAdminAction: h.logAdminAction }));

import { POST } from "./route";

const token = "t".repeat(48);
const actorId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const caseId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const origin = "https://staging.quibo.co.uk";

function request(body: unknown, authorization = `Bearer ${token}`) {
  return new Request(`${origin}/api/internal/ai-corpus`, {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function database(testCase = true, actorRole = "admin") {
  const from = vi.fn((table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      is: () => query,
      maybeSingle: async () => ({
        data:
          table === "profiles"
            ? {
                id: actorId,
                role: actorRole,
                email: "corpus@example.invalid",
                display_name: null,
                avatar_url: null,
              }
            : testCase
              ? { id: caseId, is_test: true, test_deletion_started_at: null }
              : null,
        error: null,
      }),
    };
    return query;
  });
  return { from };
}

beforeEach(() => {
  vi.clearAllMocks();
  const env: Record<string, string> = {
    AI_CORPUS_TARGET: "staging",
    BASE_URL: origin,
    SUPABASE_URL: "https://jrfyfzmvrepjnlefimwm.supabase.co",
    AI_CORPUS_RUN_TOKEN: token,
    AI_CORPUS_ACTOR_ID: actorId,
  };
  h.readEnv.mockImplementation((key: string) => env[key]);
  h.getServiceSupabase.mockReturnValue(database());
  h.logAdminAction.mockResolvedValue(true);
  h.listCorpusModelResponses.mockResolvedValue([]);
});

it("rejects missing token, production-looking target, and publication before touching the DB", async () => {
  expect((await POST(request({ command: "create_case" }, ""))).status).toBe(
    401,
  );
  h.readEnv.mockImplementation((key: string) =>
    key === "BASE_URL"
      ? "https://quibo.co.uk"
      : (
          {
            AI_CORPUS_TARGET: "staging",
            SUPABASE_URL: "https://jrfyfzmvrepjnlefimwm.supabase.co",
            AI_CORPUS_RUN_TOKEN: token,
            AI_CORPUS_ACTOR_ID: actorId,
          } as Record<string, string>
        )[key],
  );
  expect((await POST(request({ command: "create_case" }))).status).toBe(404);
  expect(h.getServiceSupabase).not.toHaveBeenCalled();
});

it("rejects a publication command before service calls", async () => {
  expect((await POST(request({ command: "publish_prompt" }))).status).toBe(400);
  expect(h.getServiceSupabase).not.toHaveBeenCalled();
});

it("rejects a missing or demoted configured actor", async () => {
  h.getServiceSupabase.mockReturnValue(database(true, "user"));
  expect(
    (
      await POST(
        request({
          command: "create_case",
          name: "Fixture",
          taxYear: "2025/26",
        }),
      )
    ).status,
  ).toBe(403);
  expect(h.createTestCase).not.toHaveBeenCalled();
});

it("refuses a non-test case before upload or model work", async () => {
  h.getServiceSupabase.mockReturnValue(database(false));
  expect(
    (await POST(request({ command: "start", caseId, documentIds: ["doc"] })))
      .status,
  ).toBe(404);
  expect(h.startTestRun).not.toHaveBeenCalled();
});

it("creates a test case through the existing service and audits the action", async () => {
  h.createTestCase.mockResolvedValue({
    id: caseId,
    name: "Fixture",
    taxYear: "2025/26",
  });
  const response = await POST(
    request({ command: "create_case", name: "Fixture", taxYear: "2025/26" }),
  );
  expect(response.status).toBe(200);
  expect(h.createTestCase).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      actor: expect.objectContaining({ id: actorId, role: "admin" }),
    }),
  );
  expect(h.logAdminAction).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "ai_corpus_runner_action",
      metadata: expect.objectContaining({ command: "create_case" }),
    }),
  );
});

it("uploads multipart PDFs through the existing test document writer", async () => {
  h.uploadTestDocuments.mockResolvedValue({
    batches: [{ batchId: "batch-a", documentIds: ["doc-a"] }],
  });
  const form = new FormData();
  form.set(
    "command",
    JSON.stringify({ command: "upload", caseId, documentTypes: ["bank"] }),
  );
  form.append(
    "files",
    new File(["%PDF-1.7"], "bank.pdf", { type: "application/pdf" }),
  );
  const response = await POST(
    new Request(`${origin}/api/internal/ai-corpus`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: form,
    }),
  );
  expect(response.status).toBe(200);
  expect(h.uploadTestDocuments).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      caseId,
      actor: expect.objectContaining({ id: actorId }),
      files: [
        expect.objectContaining({ documentType: "bank", name: "bank.pdf" }),
      ],
    }),
  );
});

it("delegates start, advance, and results only for the verified test case", async () => {
  h.startTestRun.mockResolvedValue({ id: "run-a" });
  h.loadTestRun.mockResolvedValue({ testLeadId: caseId });
  h.advanceTestRun.mockResolvedValue({ runId: "run-a", status: "running" });
  h.loadRunResults.mockResolvedValue({
    run: { id: "run-a" },
    files: [],
    proposals: [],
  });
  expect(
    (await POST(request({ command: "start", caseId, documentIds: ["doc-a"] })))
      .status,
  ).toBe(200);
  const runId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  expect((await POST(request({ command: "advance", runId }))).status).toBe(200);
  expect((await POST(request({ command: "results", runId }))).status).toBe(200);
  expect(h.startTestRun).toHaveBeenCalledOnce();
  expect(h.advanceTestRun).toHaveBeenCalledOnce();
  expect(h.loadRunResults).toHaveBeenCalledOnce();
  expect(h.listCorpusModelResponses).toHaveBeenCalledWith(
    expect.anything(),
    runId,
  );
});

it("delegates link and report persistence without exposing a prompt command", async () => {
  h.upsertCorpusCase.mockResolvedValue({ caseId, documentId: "doc-a" });
  h.saveCorpusReport.mockResolvedValue("report-a");
  const link = {
    scenarioId: "example",
    fixtureVersion: "2.1.0",
    documentSha256: "a".repeat(64),
    role: "single",
    caseId,
    documentId: "doc-a",
  };
  expect((await POST(request({ command: "link", link }))).status).toBe(200);
  const report = {
    scenarioId: "example",
    status: "passed",
    caseIds: [caseId],
    runIds: [],
  };
  expect(
    (
      await POST(
        request({ command: "save_report", fixtureVersion: "2.1.0", report }),
      )
    ).status,
  ).toBe(200);
  expect(h.upsertCorpusCase).toHaveBeenCalledWith(expect.anything(), link);
  expect(h.saveCorpusReport).toHaveBeenCalledWith(expect.anything(), {
    ...report,
    fixtureVersion: "2.1.0",
  });
});
