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

it("loads merchant baselines in bounded batches", async () => {
  const corrections = Array.from({ length: 51 }, (_, index) => ({
    id: `review-${index}`,
    model_proposal_id: `model-${index}`,
  }));
  const modelLookup = vi.fn(async (_column: string, ids: string[]) => ({
    data: ids.map((id) => ({ id, outcome: "proposed", category: "materials" })),
    error: null,
  }));
  mocks.getServiceSupabase.mockReturnValue({
    from: (table: string) => ({
      select: (columns: string) =>
        table === "categorize_proposals" && columns.startsWith("id, batch_id")
          ? {
              not: () => ({
                order: () => ({
                  range: async () => ({ data: corrections, error: null }),
                }),
              }),
            }
          : table === "categorize_proposals"
            ? { in: modelLookup }
            : {
                eq: () => ({
                  eq: () => ({
                    order: () => ({
                      range: async () => ({ data: [], error: null }),
                    }),
                  }),
                }),
              },
    }),
  });

  const response = await GET(
    new Request("http://localhost/api/admin/ai-review/export?kind=merchants"),
  );
  expect(response.status).toBe(200);
  expect(modelLookup).toHaveBeenCalledTimes(2);
  expect(modelLookup.mock.calls[0]?.[1]).toHaveLength(50);
  expect(modelLookup.mock.calls[1]?.[1]).toHaveLength(1);
  const output = await response.json();
  expect(output.records).toHaveLength(51);
  expect(output.records[50].originalModelProposal.id).toBe("model-50");
});

it("does not export a correction without its model baseline", async () => {
  mocks.getServiceSupabase.mockReturnValue({
    from: (table: string) => ({
      select: (columns: string) =>
        table === "categorize_proposals" && columns.startsWith("id, batch_id")
          ? {
              not: () => ({
                order: () => ({
                  range: async () => ({
                    data: [{ id: "review-1", model_proposal_id: "model-1" }],
                    error: null,
                  }),
                }),
              }),
            }
          : table === "categorize_proposals"
            ? { in: async () => ({ data: [], error: null }) }
            : {
                eq: () => ({
                  eq: () => ({
                    order: () => ({
                      range: async () => ({ data: [], error: null }),
                    }),
                  }),
                }),
              },
    }),
  });
  const response = await GET(
    new Request("http://localhost/api/admin/ai-review/export?kind=merchants"),
  );
  expect(response.status).toBe(503);
  expect(mocks.logAdminAction).not.toHaveBeenCalled();
});
