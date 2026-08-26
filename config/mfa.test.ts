import { afterEach, describe, expect, it, vi } from "vitest";

// Both flags are module-level constants computed ONCE from readEnv at import
// time, so exercising combinations needs a fresh module registry per test via a
// dynamic import — same reason as config/customer-dashboard.test.ts.
const state = vi.hoisted(() => ({
  enabled: undefined as string | undefined,
  required: undefined as string | undefined,
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => {
    if (key === "CUSTOMER_MFA_ENABLED") return state.enabled;
    if (key === "CUSTOMER_MFA_REQUIRED") return state.required;
    return undefined;
  },
}));

afterEach(() => {
  state.enabled = undefined;
  state.required = undefined;
  vi.resetModules();
});

describe("CUSTOMER_MFA_ENABLED", () => {
  it("defaults off when unset", async () => {
    const { CUSTOMER_MFA_ENABLED } = await import("./mfa");
    expect(CUSTOMER_MFA_ENABLED).toBe(false);
  });

  it('turns on only for the exact string "true"', async () => {
    state.enabled = "true";
    const { CUSTOMER_MFA_ENABLED } = await import("./mfa");
    expect(CUSTOMER_MFA_ENABLED).toBe(true);
  });

  it("stays off for a truthy-looking typo", async () => {
    state.enabled = "1";
    const { CUSTOMER_MFA_ENABLED } = await import("./mfa");
    expect(CUSTOMER_MFA_ENABLED).toBe(false);
  });
});

describe("CUSTOMER_MFA_REQUIRED", () => {
  it("is on only when both flags are set", async () => {
    state.enabled = "true";
    state.required = "true";
    const { CUSTOMER_MFA_REQUIRED } = await import("./mfa");
    expect(CUSTOMER_MFA_REQUIRED).toBe(true);
  });

  it("defaults off when only the surface is enabled", async () => {
    state.enabled = "true";
    const { CUSTOMER_MFA_REQUIRED } = await import("./mfa");
    expect(CUSTOMER_MFA_REQUIRED).toBe(false);
  });

  // The load-bearing degradation: REQUIRED without ENABLED would demand a
  // factor from every customer while offering no page on which to enrol one,
  // locking everyone out of their own refund. It degrades to "not required".
  it("degrades to false when required is set but the surface is dark", async () => {
    state.required = "true";
    const { CUSTOMER_MFA_REQUIRED } = await import("./mfa");
    expect(CUSTOMER_MFA_REQUIRED).toBe(false);
  });
});
