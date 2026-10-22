import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enabled: true,
  guard: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("@/config/admin", () => ({
  get ADMIN_DASHBOARD_ENABLED() {
    return mocks.enabled;
  },
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not_found");
  },
}));
vi.mock("./session", () => ({ requireAdmin: mocks.guard }));
vi.mock("./data", () => ({ getAdminSupabase: () => ({ rpc: mocks.rpc }) }));

import { loadLeadAiCosts } from "./ai-costs";

const lead = "10000000-0000-4000-8000-000000000001";
const data = {
  summary: {
    totalNanoUsd: "10025000000000000000",
    parsingNanoUsd: "10025000000000000000",
    categorizationNanoUsd: "0",
    requestCount: 2005,
    pricedRequestCount: 2005,
    excludedRequestCount: 0,
    lastRequestedAt: "2026-10-20T12:00:00.123456Z",
  },
  requests: [],
  nextCursor: null,
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.enabled = true;
  mocks.guard.mockResolvedValue({});
  mocks.rpc.mockResolvedValue({ data, error: null });
});
it("preserves exact large costs and PostgreSQL cursor precision", async () => {
  const cursor = { startedAt: "2026-10-20T12:00:00.123456Z", id: lead };
  const result = await loadLeadAiCosts(lead, cursor);
  expect(result).toMatchObject({
    status: "available",
    summary: { totalNanoUsd: "10025000000000000000" },
  });
  expect(mocks.rpc).toHaveBeenCalledWith("read_lead_ai_costs", {
    p_lead_id: lead,
    p_before_started_at: cursor.startedAt,
    p_before_id: cursor.id,
    p_limit: 25,
  });
  expect(mocks.guard.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.rpc.mock.invocationCallOrder[0],
  );
});
it("does not turn a database failure or invalid projection into empty costs", async () => {
  for (const value of [
    { error: { message: "private" }, data: null },
    { error: null, data: {} },
    {
      error: null,
      data: { ...data, summary: { ...data.summary, totalNanoUsd: 42 } },
    },
  ]) {
    mocks.rpc.mockResolvedValueOnce(value);
    expect(await loadLeadAiCosts(lead)).toEqual({ status: "unavailable" });
  }
});
it("does not read costs before admin authorisation", async () => {
  mocks.guard.mockRejectedValue(new Error("forbidden"));
  await expect(loadLeadAiCosts(lead)).rejects.toThrow("forbidden");
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it("does not read costs when admin is disabled", async () => {
  mocks.enabled = false;
  await expect(loadLeadAiCosts(lead)).rejects.toThrow("not_found");
  expect(mocks.rpc).not.toHaveBeenCalled();
});
