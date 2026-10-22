import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  gate: vi.fn(),
  remove: vi.fn(),
  load: vi.fn(),
}));
vi.mock("@/lib/admin/api-guard", () => ({ requireAdminApi: mocks.gate }));
vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase: () => ({}) }));
vi.mock("@/lib/ai-testing/delete-case", () => ({
  deleteTestCase: mocks.remove,
}));
vi.mock("@/lib/ai-testing/cases", () => ({
  loadTestCase: mocks.load,
  TestCaseError: class extends Error {},
}));

import { TestRunError } from "@/lib/ai-testing/runs";
import { DELETE } from "./route";

const id = "aaaaaaaa-0000-4000-8000-000000000001";
const context = { params: Promise.resolve({ id }) };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.gate.mockResolvedValue({
    ok: true,
    session: { profile: { id: "admin", role: "admin" } },
  });
});

it("requires an admin session and rejects ordinary case IDs through the scoped service", async () => {
  mocks.gate.mockResolvedValueOnce({
    ok: false,
    response: new Response("forbidden", { status: 403 }),
  });
  expect(
    (
      await DELETE(
        new Request("http://localhost", { method: "DELETE" }),
        context,
      )
    ).status,
  ).toBe(403);
  expect(mocks.remove).not.toHaveBeenCalled();
  mocks.remove.mockRejectedValueOnce(new TestRunError("not_found"));
  expect(
    (
      await DELETE(
        new Request("http://localhost", { method: "DELETE" }),
        context,
      )
    ).status,
  ).toBe(404);
});

it("returns a retry state rather than false success after partial cleanup", async () => {
  mocks.remove.mockResolvedValue({
    status: "retry_required",
    remainingObjectCount: 1,
  });
  const retry = await DELETE(
    new Request("http://localhost", { method: "DELETE" }),
    context,
  );
  expect(retry.status).toBe(503);
  expect(await retry.json()).toEqual({
    status: "retry_required",
    remainingObjectCount: 1,
  });
  mocks.remove.mockResolvedValue({
    status: "deleted",
    remainingObjectCount: 0,
  });
  expect(
    (
      await DELETE(
        new Request("http://localhost", { method: "DELETE" }),
        context,
      )
    ).status,
  ).toBe(200);
});
