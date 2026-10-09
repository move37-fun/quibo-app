import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/auth-server", () => ({
  createAuthServerClient: async () => null,
}));

vi.mock("@/lib/admin/session", () => ({
  getCurrentProfile: async () => null,
}));

vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: async () => true,
}));

import { POST } from "./route";

describe("POST /auth/signout", () => {
  it("keeps the browser on the host that owns its auth cookies", async () => {
    const response = await POST();

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login");
  });
});
