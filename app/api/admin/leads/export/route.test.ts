import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  gate: vi.fn(),
  query: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("@/lib/admin/api-guard", () => ({ requireAdminApi: mocks.gate }));
vi.mock("@/lib/admin/audit", () => ({ logAdminAction: mocks.audit }));
vi.mock("@/lib/admin/leads-query", async (original) => ({
  ...(await original<typeof import("@/lib/admin/leads-query")>()),
  queryLeads: mocks.query,
}));

import { GET } from "./route";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.gate.mockResolvedValue({
    ok: true,
    session: { profile: { id: "admin", role: "admin" } },
  });
  mocks.query.mockResolvedValue({
    rows: [{ id: "real", name: "Customer", is_test: false }],
    total: 2005,
  });
  mocks.audit.mockResolvedValue(true);
});

it("exports the same server page and excludes tests unless explicitly included", async () => {
  const response = await GET(
    new Request("http://localhost/api/admin/leads/export?page=80&size=25"),
  );
  expect(response.status).toBe(200);
  expect(mocks.query).toHaveBeenCalledWith(
    expect.objectContaining({ includeTest: false, page: 80, pageSize: 25 }),
  );
  expect(await response.text()).toContain("Customer");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(mocks.audit).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "table_exported",
      metadata: expect.objectContaining({ includeTest: false, rowCount: 1 }),
    }),
  );
  await GET(
    new Request("http://localhost/api/admin/leads/export?includeTest=1"),
  );
  expect(mocks.query).toHaveBeenLastCalledWith(
    expect.objectContaining({ includeTest: true }),
  );
});

it("withholds the export when admin authorization or its audit fails", async () => {
  mocks.audit.mockResolvedValue(false);
  expect(
    (await GET(new Request("http://localhost/api/admin/leads/export"))).status,
  ).toBe(503);
  mocks.gate.mockResolvedValue({
    ok: false,
    response: new Response("forbidden", { status: 403 }),
  });
  expect(
    (await GET(new Request("http://localhost/api/admin/leads/export"))).status,
  ).toBe(403);
  expect(mocks.query).toHaveBeenCalledTimes(1);
});
