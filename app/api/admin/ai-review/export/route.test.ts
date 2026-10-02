import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdminApi: vi.fn(),
  getServiceSupabase: vi.fn(),
  logAdminAction: vi.fn(),
}));
vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: mocks.requireAdminApi,
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: mocks.getServiceSupabase,
}));
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: mocks.logAdminAction,
}));

import { GET } from "./route";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireAdminApi.mockResolvedValue({
    ok: true,
    session: { profile: { email: "reviewer@example.test" } },
  });
  mocks.logAdminAction.mockResolvedValue(true);
});

it("rejects non-admin access before reading evidence", async () => {
  mocks.requireAdminApi.mockResolvedValue({
    ok: false,
    response: new Response(null, { status: 403 }),
  });
  const response = await GET(
    new Request("http://localhost/api/admin/ai-review/export?kind=fields"),
  );
  expect(response.status).toBe(403);
  expect(mocks.getServiceSupabase).not.toHaveBeenCalled();
});

it("exports verified fields with pagination and no-store headers", async () => {
  const range = vi.fn().mockResolvedValue({
    data: [
      {
        source_kind: "bank_parse",
        field_path: "transactions.0.date",
        correct_value: "2025-04-06",
      },
    ],
    error: null,
  });
  const order = vi.fn(() => ({ range }));
  const neq = vi.fn(() => ({ order }));
  const select = vi.fn(() => ({ neq }));
  mocks.getServiceSupabase.mockReturnValue({
    from: vi.fn(() => ({ select })),
  });

  const response = await GET(
    new Request(
      "http://localhost/api/admin/ai-review/export?kind=fields&offset=50",
    ),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("content-disposition")).toContain("attachment");
  expect(range).toHaveBeenCalledWith(50, 549);
  expect(mocks.logAdminAction).toHaveBeenCalledWith(
    expect.objectContaining({
      action: "table_exported",
      metadata: expect.objectContaining({ rowCount: 1, kind: "fields" }),
    }),
  );
  expect(await response.json()).toMatchObject({
    kind: "fields",
    offset: 50,
    nextOffset: null,
    records: [{ correct_value: "2025-04-06" }],
  });
});

it("withholds a bulk export when its audit record cannot be written", async () => {
  mocks.logAdminAction.mockResolvedValue(false);
  mocks.getServiceSupabase.mockReturnValue({
    from: () => ({
      select: () => ({
        neq: () => ({
          order: () => ({
            range: async () => ({ data: [{ id: "1" }], error: null }),
          }),
        }),
      }),
    }),
  });
  const response = await GET(
    new Request("http://localhost/api/admin/ai-review/export?kind=fields"),
  );
  expect(response.status).toBe(503);
});
