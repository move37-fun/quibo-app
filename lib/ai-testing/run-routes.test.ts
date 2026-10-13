import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  gate: vi.fn(),
  start: vi.fn(),
  advance: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("@/lib/admin/api-guard", () => ({ requireAdminApi: mocks.gate }));
vi.mock("@/lib/admin/audit", () => ({ logAdminAction: mocks.audit }));
vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase: () => ({}) }));
vi.mock("@/lib/ai-testing/runs", () => ({
  TestRunError: class extends Error {
    constructor(public code: string) {
      super(code);
    }
  },
  startTestRun: mocks.start,
}));
vi.mock("@/lib/ai-testing/run-worker", () => ({
  advanceTestRun: mocks.advance,
}));

import { POST as startRoute } from "@/app/api/admin/ai-testing/cases/[id]/runs/route";
import { POST as advanceRoute } from "@/app/api/admin/ai-testing/runs/[id]/advance/route";
import { TestRunError } from "./runs";

const profile = { id: "admin", email: "admin@example.invalid", role: "admin" };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.gate.mockResolvedValue({ ok: true, session: { profile } });
  mocks.audit.mockResolvedValue(true);
  mocks.start.mockResolvedValue({ id: "run-1" });
  mocks.advance.mockResolvedValue({
    runId: "run-1",
    status: "running",
    step: { outcome: "reconciled" },
  });
});

it("blocks both run doors before touching test data when the caller is not admin", async () => {
  mocks.gate.mockResolvedValue({
    ok: false,
    response: new Response("forbidden", { status: 403 }),
  });
  const start = await startRoute(
    new Request("http://localhost/", {
      method: "POST",
      body: JSON.stringify({ documentIds: ["doc-1"] }),
    }),
    { params: Promise.resolve({ id: "case-1" }) },
  );
  const advance = await advanceRoute(
    new Request("http://localhost/", { method: "POST" }),
    { params: Promise.resolve({ id: "run-1" }) },
  );
  expect(start.status).toBe(403);
  expect(advance.status).toBe(403);
  expect(mocks.start).not.toHaveBeenCalled();
  expect(mocks.advance).not.toHaveBeenCalled();
});

it("starts a saved run with only selected IDs and the trusted admin actor", async () => {
  const response = await startRoute(
    new Request("http://localhost/", {
      method: "POST",
      body: JSON.stringify({ documentIds: ["doc-1"] }),
    }),
    { params: Promise.resolve({ id: "case-1" }) },
  );
  expect(response.status).toBe(201);
  expect(mocks.start).toHaveBeenCalledWith(
    {},
    {
      caseId: "case-1",
      documentIds: ["doc-1"],
      draftId: undefined,
      actor: profile,
    },
  );
  expect(mocks.audit).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "ai_test_run_started",
      leadId: "case-1",
    }),
  );
});

it("resumes only the path run ID and reports an ordinary-case rejection", async () => {
  const advanced = await advanceRoute(
    new Request("http://localhost/", { method: "POST" }),
    { params: Promise.resolve({ id: "run-1" }) },
  );
  expect(advanced.status).toBe(200);
  expect(mocks.advance).toHaveBeenCalledWith({}, "run-1", profile);
  mocks.start.mockRejectedValue(new TestRunError("not_found"));
  const ordinary = await startRoute(
    new Request("http://localhost/", {
      method: "POST",
      body: JSON.stringify({ documentIds: ["doc-1"] }),
    }),
    { params: Promise.resolve({ id: "customer-case" }) },
  );
  expect(ordinary.status).toBe(404);
});
