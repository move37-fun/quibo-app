import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  gate: vi.fn(),
  lead: vi.fn(),
  load: vi.fn(),
}));
vi.mock("@/lib/admin/api-guard", () => ({ requireAdminApi: mocks.gate }));
vi.mock("@/lib/admin/data", () => ({ fetchById: mocks.lead }));
vi.mock("@/lib/admin/ai-costs", () => ({ loadLeadAiCosts: mocks.load }));

import { GET } from "./route";

const id = "10000000-0000-4000-8000-000000000001";
const call = (query = "", leadId = id) =>
  GET(
    new Request(`http://localhost/api/admin/leads/${leadId}/ai-costs${query}`),
    { params: Promise.resolve({ id: leadId }) },
  );
beforeEach(() => {
  vi.clearAllMocks();
  mocks.gate.mockResolvedValue({ ok: true, session: {} });
  mocks.lead.mockResolvedValue({ id });
  mocks.load.mockResolvedValue({
    status: "available",
    summary: { totalNanoUsd: "10025000000000000000" },
    requests: [],
    nextCursor: null,
  });
});
it.each([403, 404])(
  "gates reads before lead/ledger access: %s",
  async (status) => {
    mocks.gate.mockResolvedValue({
      ok: false,
      response: new Response("Denied", { status }),
    });
    expect((await call()).status).toBe(status);
    expect(mocks.lead).not.toHaveBeenCalled();
    expect(mocks.load).not.toHaveBeenCalled();
  },
);
it.each([
  "?before=invalid&beforeId=" + id,
  "?before=2026-10-20T12:00:00Z",
  "?beforeId=" + id,
])("rejects invalid or incomplete cursors: %s", async (query) => {
  expect((await call(query)).status).toBe(400);
  expect(mocks.load).not.toHaveBeenCalled();
});
it("rejects invalid lead IDs and returns 404 for an absent lead", async () => {
  expect((await call("", "invalid")).status).toBe(400);
  mocks.lead.mockResolvedValue(null);
  expect((await call()).status).toBe(404);
});
it("uses no-store and retains exact money and cursor strings", async () => {
  const response = await call(
    `?before=2026-10-20T12:00:00.123456Z&beforeId=${id}`,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect((await response.json()).summary.totalNanoUsd).toBe(
    "10025000000000000000",
  );
  expect(mocks.load).toHaveBeenCalledWith(id, {
    startedAt: "2026-10-20T12:00:00.123456Z",
    id,
  });
});
it("returns unavailable rather than an empty page on read failure", async () => {
  mocks.load.mockResolvedValue({ status: "unavailable" });
  const response = await call();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ status: "unavailable" });
});
