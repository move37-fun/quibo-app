import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Covers the route's dispatch between the two redemption mechanisms. The Supabase auth
 * client is mocked at the module boundary so both branches can be driven without a real
 * GoTrue, and the assertions are about which call was made (and which was NOT) rather than
 * about session cookies, which are the ssr client's business.
 */
const state = vi.hoisted(() => ({
  enabled: true,
  configured: true,
  exchangeError: null as { message: string } | null,
  verifyError: null as { message: string } | null,
  profile: { id: "u-1", email: "aaron@example.com", role: "admin" } as {
    id: string;
    email: string | null;
    role: string;
  } | null,
  // Stands in for the real resolver, which is unit-tested against every flag
  // combination in lib/auth/home-path.test.ts. Overridden per-test where the
  // point is that the route consults it rather than mapping the role itself.
  home: ((role: string) => (role === "admin" ? "/admin" : "/dashboard")) as (
    role: string,
  ) => string,
}));

// The route gates on the DERIVED flag, not the admin one: either dashboard being
// lit keeps sign-in redeemable. See config/auth-surface.ts.
vi.mock("@/config/auth-surface", () => ({
  get AUTH_SURFACE_ENABLED() {
    return state.enabled;
  },
}));

vi.mock("@/lib/auth/home-path", () => ({
  signedInHomePath: (role: string) => state.home(role),
}));

const exchangeCodeForSession = vi.fn(async (_code: string) => ({
  error: state.exchangeError,
}));
const verifyOtp = vi.fn(async (_params: unknown) => ({
  error: state.verifyError,
}));

vi.mock("@/lib/supabase/auth-server", () => ({
  createAuthServerClient: async () =>
    state.configured ? { auth: { exchangeCodeForSession, verifyOtp } } : null,
}));

const logAdminAction = vi.fn(async (_entry: unknown) => true);
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => logAdminAction(entry),
}));

vi.mock("@/lib/admin/session", () => ({
  getCurrentProfile: async () => state.profile,
}));

import { GET } from "./route";

function get(query: string): NextRequest {
  return new Request(
    `http://localhost/auth/callback${query}`,
  ) as unknown as NextRequest;
}

/** Redirects stay relative so the browser keeps the host that owns the auth cookie. */
function location(res: Response): string {
  return res.headers.get("location") ?? "";
}

beforeEach(() => {
  state.enabled = true;
  state.configured = true;
  state.exchangeError = null;
  state.verifyError = null;
  state.profile = { id: "u-1", email: "aaron@example.com", role: "admin" };
  state.home = (role: string) => (role === "admin" ? "/admin" : "/dashboard");
  exchangeCodeForSession.mockClear();
  verifyOtp.mockClear();
  logAdminAction.mockClear();
});

describe("GET /auth/callback — admin-minted link (token_hash)", () => {
  it("redeems a magiclink token hash and role-routes", async () => {
    const res = await GET(get("?token_hash=abc123&type=magiclink"));

    expect(verifyOtp).toHaveBeenCalledWith({
      token_hash: "abc123",
      type: "magiclink",
    });
    // The PKCE path must stay untouched: this link has no code_verifier cookie behind it.
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
    expect(location(res)).toBe("/admin");
  });

  it("logs the sign-in for the redeemed profile", async () => {
    await GET(get("?token_hash=abc123&type=magiclink"));

    expect(logAdminAction).toHaveBeenCalledTimes(1);
    expect(logAdminAction).toHaveBeenCalledWith({
      action: "signed_in",
      actor: state.profile,
      subjectType: "session",
      subjectId: "u-1",
      metadata: { role: "admin" },
    });
  });

  it("sends a non-admin to the user home", async () => {
    state.profile = { id: "u-2", email: "ex@example.com", role: "user" };
    const res = await GET(get("?token_hash=abc123&type=magiclink"));

    expect(location(res)).toBe("/dashboard");
  });

  it("refuses an unrecognised type without calling GoTrue", async () => {
    // EmailOtpType is structurally `string`, so this is the guard that stops a hand-crafted
    // link driving recovery/email_change down a path built for magiclink.
    const res = await GET(get("?token_hash=abc123&type=recovery"));

    expect(verifyOtp).not.toHaveBeenCalled();
    expect(location(res)).toBe("/login?error=invalid_type");
  });

  it("refuses a token hash with no type at all", async () => {
    const res = await GET(get("?token_hash=abc123"));

    expect(verifyOtp).not.toHaveBeenCalled();
    expect(location(res)).toBe("/login?error=invalid_type");
  });

  it("reports expired, used and forged tokens with one coarse tag", async () => {
    state.verifyError = { message: "Token has expired or is invalid" };
    const res = await GET(get("?token_hash=abc123&type=magiclink"));

    expect(location(res)).toBe("/login?error=exchange_failed");
    expect(logAdminAction).not.toHaveBeenCalled();
  });
});

describe("GET /auth/callback — PKCE code (unchanged)", () => {
  it("still exchanges a code for a session", async () => {
    const res = await GET(get("?code=pkce-code"));

    expect(exchangeCodeForSession).toHaveBeenCalledWith("pkce-code");
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(location(res)).toBe("/admin");
  });

  it("routes a failed exchange back to login", async () => {
    state.exchangeError = { message: "bad code" };
    const res = await GET(get("?code=pkce-code"));

    expect(location(res)).toBe("/login?error=exchange_failed");
  });
});

describe("GET /auth/callback — no credential", () => {
  it("redirects when neither a code nor a token hash is present", async () => {
    const res = await GET(get(""));

    expect(location(res)).toBe("/login?error=missing_code");
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it("404s only when BOTH dashboards are dark", async () => {
    state.enabled = false;
    const res = await GET(get("?token_hash=abc123&type=magiclink"));

    expect(res.status).toBe(404);
    expect(verifyOtp).not.toHaveBeenCalled();
  });

  it("routes to login when Supabase is unconfigured", async () => {
    state.configured = false;
    const res = await GET(get("?token_hash=abc123&type=magiclink"));

    expect(location(res)).toBe("/login?error=unconfigured");
  });
});

describe("GET /auth/callback — destination", () => {
  it("keeps the browser on its current host after a successful exchange", async () => {
    // Next dev can report localhost in request.url for a request sent to 127.0.0.1.
    // An absolute Location changes hosts and leaves the fresh auth cookie behind.
    const res = await GET(get("?code=pkce-code"));

    expect(res.headers.get("location")).toBe("/admin");
  });

  it("keeps the browser on its current host after a failed exchange", async () => {
    state.exchangeError = { message: "bad code" };
    const res = await GET(get("?code=pkce-code"));

    expect(res.headers.get("location")).toBe("/login?error=exchange_failed");
  });

  // The route must ASK the resolver rather than map the role itself: in a
  // customer-only environment /admin is dark, so a successful sign-in that went
  // straight to roleHomePath would land a real admin on a 404.
  it("takes the destination from signedInHomePath, not the role mapping", async () => {
    state.home = () => "/dashboard";
    const res = await GET(get("?token_hash=abc123&type=magiclink"));

    expect(state.profile?.role).toBe("admin");
    expect(location(res)).toBe("/dashboard");
  });

  // getCurrentProfile returns null when the service-role client is unconfigured.
  // The session is still established, so this resolves a destination the same
  // way rather than hardcoding /dashboard — which could itself be dark.
  it("resolves a profileless session as a user, through the same resolver", async () => {
    state.profile = null;
    state.home = (role: string) => `/resolved-${role}`;
    const res = await GET(get("?token_hash=abc123&type=magiclink"));

    expect(location(res)).toBe("/resolved-user");
    expect(logAdminAction).not.toHaveBeenCalled();
  });
});
