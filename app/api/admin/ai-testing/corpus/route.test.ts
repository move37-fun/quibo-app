import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  requireAdminApi: vi.fn(),
  getServiceSupabase: vi.fn(),
  listCorpusReports: vi.fn(),
}));
vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: h.requireAdminApi,
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: h.getServiceSupabase,
}));
vi.mock("@/lib/ai-corpus/store", () => ({
  listCorpusReports: h.listCorpusReports,
}));

import { GET } from "./route";

beforeEach(() => {
  vi.clearAllMocks();
  h.getServiceSupabase.mockReturnValue({});
  h.requireAdminApi.mockResolvedValue({
    ok: true,
    session: { profile: { id: "admin", role: "admin" } },
  });
});

it("requires an admin session before querying private reports", async () => {
  h.requireAdminApi.mockResolvedValue({
    ok: false,
    response: new Response("Forbidden", { status: 403 }),
  });
  expect((await GET(new Request("http://localhost"))).status).toBe(403);
  expect(h.listCorpusReports).not.toHaveBeenCalled();
});

it("paginates and returns test-only report metadata without model response text", async () => {
  h.listCorpusReports.mockResolvedValue({
    total: 1,
    reports: [
      { id: "report-a", status: "failed", report: { diffs: [{ path: "/x" }] } },
    ],
  });
  const response = await GET(
    new Request("http://localhost?caseId=case-a&offset=20&limit=20"),
  );
  expect(response.status).toBe(200);
  expect(h.listCorpusReports).toHaveBeenCalledWith(
    {},
    { caseId: "case-a", offset: 20, limit: 20 },
  );
  expect(await response.json()).toMatchObject({
    total: 1,
    reports: [{ id: "report-a" }],
  });
});

it("fails closed when the service client is unavailable", async () => {
  h.getServiceSupabase.mockReturnValue(null);
  expect((await GET(new Request("http://localhost"))).status).toBe(503);
  expect(h.listCorpusReports).not.toHaveBeenCalled();
});

it("passes requested sorting to the complete paginated report query", async () => {
  h.listCorpusReports.mockResolvedValue({ total: 0, reports: [] });
  expect(
    (
      await GET(
        new Request("http://localhost?offset=50&limit=25&sort=status%3Adesc"),
      )
    ).status,
  ).toBe(200);
  expect(h.listCorpusReports).toHaveBeenCalledWith(
    {},
    { caseId: undefined, offset: 50, limit: 25, sort: "status:desc" },
  );
});
