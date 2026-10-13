import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  gate: vi.fn(),
  results: vi.fn(),
  note: vi.fn(),
  compare: vi.fn(),
  prompts: vi.fn(),
  draft: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("@/lib/admin/api-guard", () => ({ requireAdminApi: mocks.gate }));
vi.mock("@/lib/admin/audit", () => ({ logAdminAction: mocks.audit }));
vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase: () => ({}) }));
vi.mock("./results", () => ({
  loadRunResults: mocks.results,
  updateRunNote: mocks.note,
}));
vi.mock("./compare", () => ({ compareRuns: mocks.compare }));
vi.mock("./drafts", () => ({
  listPromptVersions: mocks.prompts,
  savePromptDraft: mocks.draft,
}));

import { POST as comparePost } from "@/app/api/admin/ai-testing/comparisons/route";
import {
  GET as promptsGet,
  POST as promptsPost,
} from "@/app/api/admin/ai-testing/prompts/route";
import {
  GET as runGet,
  PATCH as runPatch,
} from "@/app/api/admin/ai-testing/runs/[id]/route";

const actor = { id: "admin", role: "admin" };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.gate.mockResolvedValue({ ok: true, session: { profile: actor } });
  mocks.results.mockResolvedValue({
    run: { id: "run-1" },
    files: [],
    proposals: [],
  });
  mocks.compare.mockResolvedValue({ leftRunId: "run-1", rightRunId: "run-2" });
  mocks.prompts.mockResolvedValue([]);
  mocks.draft.mockResolvedValue({
    id: "draft-1",
    kind: "bank_parse",
    version: 2,
    content_sha256: "hash",
  });
  mocks.audit.mockResolvedValue(true);
});

it("gates results, comparison and prompt editing before any data call", async () => {
  mocks.gate.mockResolvedValue({
    ok: false,
    response: new Response("forbidden", { status: 403 }),
  });
  expect(
    (
      await runGet(new Request("http://localhost"), {
        params: Promise.resolve({ id: "run-1" }),
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await comparePost(
        new Request("http://localhost", { method: "POST", body: "{}" }),
      )
    ).status,
  ).toBe(403);
  expect((await promptsGet()).status).toBe(403);
  expect(mocks.results).not.toHaveBeenCalled();
  expect(mocks.compare).not.toHaveBeenCalled();
  expect(mocks.prompts).not.toHaveBeenCalled();
});

it("returns run-scoped results and saves only an internal note", async () => {
  const context = { params: Promise.resolve({ id: "run-1" }) };
  expect((await runGet(new Request("http://localhost"), context)).status).toBe(
    200,
  );
  const patched = await runPatch(
    new Request("http://localhost", {
      method: "PATCH",
      body: JSON.stringify({ note: "Check the second page." }),
    }),
    context,
  );
  expect(patched.status).toBe(200);
  expect(mocks.results).toHaveBeenCalledWith({}, "run-1", actor);
  expect(mocks.note).toHaveBeenCalledWith(
    {},
    "run-1",
    "Check the second page.",
    actor,
  );
});

it("compares saved run IDs and records an immutable draft by ID/hash", async () => {
  const compared = await comparePost(
    new Request("http://localhost", {
      method: "POST",
      body: JSON.stringify({ leftRunId: "run-1", rightRunId: "run-2" }),
    }),
  );
  expect(compared.status).toBe(200);
  expect(mocks.compare).toHaveBeenCalledWith({}, "run-1", "run-2", actor);
  const saved = await promptsPost(
    new Request("http://localhost", {
      method: "POST",
      body: JSON.stringify({
        kind: "bank_parse",
        template: "prompt",
        changeNote: "Clarify text",
      }),
    }),
  );
  expect(saved.status).toBe(201);
  expect(mocks.audit).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "ai_prompt_draft_saved",
      subjectId: "ai_prompt_versions",
      metadata: expect.objectContaining({
        draftId: "draft-1",
        contentSha256: "hash",
      }),
    }),
  );
});
