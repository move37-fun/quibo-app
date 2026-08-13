import { afterEach, describe, expect, it, vi } from "vitest";

// AUTH_SURFACE_ENABLED is derived at import time from the two dashboard flags,
// each of which is itself a module-level constant computed once from readEnv
// (see config/customer-dashboard.test.ts's note). So driving the four
// combinations needs a fresh module registry per test via dynamic import.
const state = vi.hoisted(() => ({
  admin: undefined as string | undefined,
  customer: undefined as string | undefined,
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => {
    if (key === "ADMIN_DASHBOARD_ENABLED") return state.admin;
    if (key === "CUSTOMER_DASHBOARD_ENABLED") return state.customer;
    return undefined;
  },
}));

afterEach(() => {
  state.admin = undefined;
  state.customer = undefined;
  vi.resetModules();
});

async function authSurfaceEnabled(): Promise<boolean> {
  const { AUTH_SURFACE_ENABLED } = await import("./auth-surface");
  return AUTH_SURFACE_ENABLED;
}

describe("AUTH_SURFACE_ENABLED", () => {
  it("is off only when BOTH dashboards are dark", async () => {
    expect(await authSurfaceEnabled()).toBe(false);
  });

  it("is on for the admin dashboard alone", async () => {
    state.admin = "true";
    expect(await authSurfaceEnabled()).toBe(true);
  });

  // The case this whole module exists for: before it, /login and /auth/callback
  // read ADMIN_DASHBOARD_ENABLED alone, so a customer-only environment served
  // /dashboard while 404ing the only door into it.
  it("is on for the customer dashboard alone", async () => {
    state.customer = "true";
    expect(await authSurfaceEnabled()).toBe(true);
  });

  it("is on when both are lit", async () => {
    state.admin = "true";
    state.customer = "true";
    expect(await authSurfaceEnabled()).toBe(true);
  });
});
