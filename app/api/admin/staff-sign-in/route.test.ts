import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  waitlistOnly: true,
  profile: { id: "staff", role: "admin" } as {
    id: string;
    role: string;
  } | null,
}));
const signInWithOtp = vi.fn(async () => ({ error: null }));
const maybeSingle = vi.fn(async () => ({ data: state.profile, error: null }));
const ilike = vi.fn(() => ({ maybeSingle }));
vi.mock("@/config/waitlist", () => ({
  waitlistOnlyMode: () => state.waitlistOnly,
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: () => ({ select: () => ({ ilike }) }),
  }),
}));
vi.mock("@/lib/supabase/auth-server", () => ({
  createAuthServerClient: async () => ({ auth: { signInWithOtp } }),
}));
vi.mock("@/lib/env", () => ({ readEnv: () => "https://quibo.co.uk" }));

import { POST } from "./route";

function request(email: string): Request {
  return new Request("https://quibo.co.uk/api/admin/staff-sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });
}

beforeEach(() => {
  state.waitlistOnly = true;
  state.profile = { id: "staff", role: "admin" };
  signInWithOtp.mockClear();
  ilike.mockClear();
});

describe("waitlist staff sign-in", () => {
  it("sends a link only for an admin profile in waitlist mode", async () => {
    const response = await POST(request("staff@example.com"));
    expect(response.status).toBe(200);
    expect(signInWithOtp).toHaveBeenCalledWith({
      email: "staff@example.com",
      options: {
        emailRedirectTo: "https://quibo.co.uk/auth/callback",
        shouldCreateUser: false,
      },
    });
  });
  it("acknowledges a customer without sending any email", async () => {
    state.profile = { id: "customer", role: "user" };
    const response = await POST(request("customer@example.com"));
    expect(response.status).toBe(200);
    expect(signInWithOtp).not.toHaveBeenCalled();
  });
  it("rejects wildcard input and keeps the route closed outside waitlist mode", async () => {
    expect((await POST(request("a*b@example.com"))).status).toBe(400);
    state.waitlistOnly = false;
    expect((await POST(request("staff@example.com"))).status).toBe(404);
    expect(signInWithOtp).not.toHaveBeenCalled();
  });
});
