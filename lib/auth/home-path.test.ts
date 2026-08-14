import { afterEach, describe, expect, it, vi } from "vitest";

// Both dashboard flags are module-level constants computed once from readEnv at
// import time, so each combination needs a fresh module registry via dynamic
// import (same reason as config/customer-dashboard.test.ts).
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

async function homeFor(role: "admin" | "user"): Promise<string> {
  const { signedInHomePath } = await import("./home-path");
  return signedInHomePath(role);
}

describe("signedInHomePath", () => {
  describe("both dashboards lit", () => {
    it("routes each role to its own home", async () => {
      state.admin = "true";
      state.customer = "true";
      expect(await homeFor("admin")).toBe("/admin");
      expect(await homeFor("user")).toBe("/dashboard");
    });
  });

  describe("customer-only environment", () => {
    it("sends a customer to their dashboard", async () => {
      state.customer = "true";
      expect(await homeFor("user")).toBe("/dashboard");
    });

    // The regression this resolver exists for: sign-in now succeeds in a
    // customer-only environment, so without the degrade an admin would redeem
    // a valid link and land on a 404 /admin.
    it("degrades an admin to the live customer dashboard rather than a dark /admin", async () => {
      state.customer = "true";
      expect(await homeFor("admin")).toBe("/dashboard");
    });
  });

  describe("admin-only environment", () => {
    it("sends an admin to /admin", async () => {
      state.admin = "true";
      expect(await homeFor("admin")).toBe("/admin");
    });

    it("degrades a non-admin to /admin rather than a dark /dashboard", async () => {
      // /admin then refuses them via requireAdmin() — a redirect to a real
      // route that declines is honest, where a 404 reads as a broken sign-in.
      state.admin = "true";
      expect(await homeFor("user")).toBe("/admin");
    });
  });

  describe("both dark", () => {
    // Unreachable in practice — /auth/callback and /login 404 on
    // AUTH_SURFACE_ENABLED before any role is resolved — so this only pins
    // that the resolver returns a path rather than throwing.
    it("still returns the role's own home", async () => {
      expect(await homeFor("admin")).toBe("/admin");
      expect(await homeFor("user")).toBe("/dashboard");
    });
  });
});
