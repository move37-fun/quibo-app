import { afterEach, describe, expect, it, vi } from "vitest";

// CUSTOMER_DASHBOARD_ENABLED is a module-level constant computed ONCE from
// readEnv at import time (like ADMIN_DASHBOARD_ENABLED / AI_PARSE_ENABLED),
// not read per-call — so exercising different env values needs a fresh
// module registry per test via a dynamic import, not a live-binding mock
// (contrast with app/api/bank-feed/link/route.test.ts, which mocks readEnv
// for a function that reads it at call time).
const state = vi.hoisted(() => ({ value: undefined as string | undefined }));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) =>
    key === "CUSTOMER_DASHBOARD_ENABLED" ? state.value : undefined,
}));

afterEach(() => {
  state.value = undefined;
  vi.resetModules();
});

describe("CUSTOMER_DASHBOARD_ENABLED", () => {
  it("defaults off when unset, mirroring ADMIN_DASHBOARD_ENABLED's dark-by-default posture", async () => {
    state.value = undefined;
    const { CUSTOMER_DASHBOARD_ENABLED } = await import("./customer-dashboard");
    expect(CUSTOMER_DASHBOARD_ENABLED).toBe(false);
  });

  it('turns on only for the exact string "true"', async () => {
    state.value = "true";
    const { CUSTOMER_DASHBOARD_ENABLED } = await import("./customer-dashboard");
    expect(CUSTOMER_DASHBOARD_ENABLED).toBe(true);
  });

  it("stays off for any other value, e.g. a truthy-looking typo", async () => {
    state.value = "1";
    const { CUSTOMER_DASHBOARD_ENABLED } = await import("./customer-dashboard");
    expect(CUSTOMER_DASHBOARD_ENABLED).toBe(false);
  });
});
