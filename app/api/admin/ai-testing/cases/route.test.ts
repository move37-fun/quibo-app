import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  requireAdminApi: vi.fn(),
  getServiceSupabase: vi.fn(),
  createTestCase: vi.fn(),
  listTestCases: vi.fn(),
  logAdminAction: vi.fn(),
}));
vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: h.requireAdminApi,
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: h.getServiceSupabase,
}));
vi.mock("@/lib/ai-testing/cases", async (original) => ({
  ...(await original()),
  createTestCase: h.createTestCase,
  listTestCases: h.listTestCases,
}));
vi.mock("@/lib/admin/audit", () => ({ logAdminAction: h.logAdminAction }));

import { GET, POST } from "./route";

beforeEach(() => {
  vi.clearAllMocks();
  h.requireAdminApi.mockResolvedValue({
    ok: true,
    session: { profile: { id: "admin", role: "admin" } },
  });
  h.getServiceSupabase.mockReturnValue({});
  h.logAdminAction.mockResolvedValue(true);
});

it("returns the admin gate response without reading cases", async () => {
  h.requireAdminApi.mockResolvedValue({
    ok: false,
    response: new Response("Forbidden", { status: 403 }),
  });
  expect((await GET(new Request("http://localhost"))).status).toBe(403);
  expect(h.listTestCases).not.toHaveBeenCalled();
});

it("passes bounded pagination to the test-only list", async () => {
  h.listTestCases.mockResolvedValue({ total: 1, cases: [{ id: "case" }] });
  const response = await GET(
    new Request("http://localhost?offset=50&limit=25"),
  );
  expect(response.status).toBe(200);
  expect(h.listTestCases).toHaveBeenCalledWith(
    {},
    { id: "admin", role: "admin" },
    { offset: 50, limit: 25 },
  );
});

it("validates creation, uses the verified actor, and audits the internal case", async () => {
  expect(
    (
      await POST(
        new Request("http://localhost", { method: "POST", body: "{}" }),
      )
    ).status,
  ).toBe(400);
  h.createTestCase.mockResolvedValue({
    id: "case",
    name: "Fixture",
    taxYear: "2025/26",
    createdAt: "now",
  });
  const response = await POST(
    new Request("http://localhost", {
      method: "POST",
      body: JSON.stringify({
        name: "Fixture",
        taxYear: "2025/26",
        actorId: "forged",
      }),
    }),
  );
  expect(response.status).toBe(201);
  expect(h.createTestCase).toHaveBeenCalledWith(
    {},
    expect.objectContaining({ actor: { id: "admin", role: "admin" } }),
  );
  expect(h.logAdminAction).toHaveBeenCalledWith(
    expect.objectContaining({ action: "ai_test_case_created", leadId: "case" }),
  );
});

it("passes requested sorting to the complete paginated case query", async () => {
  h.listTestCases.mockResolvedValue({ total: 0, cases: [] });
  expect(
    (
      await GET(
        new Request("http://localhost?offset=50&limit=25&sort=name%3Aasc"),
      )
    ).status,
  ).toBe(200);
  expect(h.listTestCases).toHaveBeenCalledWith(
    {},
    { id: "admin", role: "admin" },
    { offset: 50, limit: 25, sort: "name:asc" },
  );
});
