import { beforeEach, describe, expect, it, vi } from "vitest";

// The gate reads three things: the auth user (identity + factors), the verified
// aal claim, and the profile. All three are mocked so the WIRING is what is
// under test — the decision itself is already covered exhaustively in
// lib/auth/mfa-gate.test.ts, and re-deriving it here would assert it twice.
const state = vi.hoisted(() => ({
  user: null as {
    id: string;
    email: string;
    factors?: { status: string }[];
  } | null,
  aal: "aal1" as string | undefined,
  required: false,
  redirectedTo: null as string | null,
}));

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    state.redirectedTo = path;
    // The real redirect() throws to halt rendering; mimic that so code after a
    // redirect does not run in the test either.
    throw new Error(`NEXT_REDIRECT:${path}`);
  },
}));

vi.mock("@/config/mfa", () => ({
  get CUSTOMER_MFA_REQUIRED() {
    return state.required;
  },
}));

vi.mock("@/lib/supabase/auth-server", () => ({
  createAuthServerClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user } }),
      getClaims: async () => ({ data: { claims: { aal: state.aal } } }),
    },
  }),
}));

vi.mock("@/lib/admin/session", () => ({
  profileForUserId: async (user: { id: string; email: string }) => ({
    id: user.id,
    email: user.email,
    role: "user",
    display_name: null,
    avatar_url: null,
  }),
}));

beforeEach(() => {
  state.user = null;
  state.aal = "aal1";
  state.required = false;
  state.redirectedTo = null;
});

const SIGNED_IN = { id: "u1", email: "subbie@example.com" };

describe("readCustomerGate", () => {
  it("reports not signed in when there is no user", async () => {
    const { readCustomerGate } = await import("./customer-session");
    expect(await readCustomerGate()).toEqual({ signedIn: false });
  });

  it("allows an unenrolled customer while MFA is optional", async () => {
    state.user = { ...SIGNED_IN, factors: [] };
    const { readCustomerGate } = await import("./customer-session");
    const gate = await readCustomerGate();
    expect(gate.signedIn && gate.decision).toBe("allow");
  });

  it("challenges an enrolled customer sitting at aal1", async () => {
    state.user = { ...SIGNED_IN, factors: [{ status: "verified" }] };
    const { readCustomerGate } = await import("./customer-session");
    const gate = await readCustomerGate();
    expect(gate.signedIn && gate.decision).toBe("challenge");
  });

  it("allows an enrolled customer who reached aal2", async () => {
    state.user = { ...SIGNED_IN, factors: [{ status: "verified" }] };
    state.aal = "aal2";
    const { readCustomerGate } = await import("./customer-session");
    const gate = await readCustomerGate();
    expect(gate.signedIn && gate.decision).toBe("allow");
  });

  it("asks an unenrolled customer to enrol when MFA is mandatory", async () => {
    state.user = { ...SIGNED_IN, factors: [] };
    state.required = true;
    const { readCustomerGate } = await import("./customer-session");
    const gate = await readCustomerGate();
    expect(gate.signedIn && gate.decision).toBe("enrol");
  });

  // A JWT with no aal claim is aal1 by Supabase's own rule, so an enrolled
  // customer must still be challenged rather than waved through.
  it("treats a missing aal claim as aal1", async () => {
    state.user = { ...SIGNED_IN, factors: [{ status: "verified" }] };
    state.aal = undefined;
    const { readCustomerGate } = await import("./customer-session");
    const gate = await readCustomerGate();
    expect(gate.signedIn && gate.decision).toBe("challenge");
  });
});

describe("requireCustomerSession", () => {
  it("sends a signed-out visitor to /login", async () => {
    const { requireCustomerSession } = await import("./customer-session");
    await expect(requireCustomerSession()).rejects.toThrow(/NEXT_REDIRECT/);
    expect(state.redirectedTo).toBe("/login");
  });

  it("sends an enrolled customer at aal1 to the challenge", async () => {
    state.user = { ...SIGNED_IN, factors: [{ status: "verified" }] };
    const { requireCustomerSession } = await import("./customer-session");
    await expect(requireCustomerSession()).rejects.toThrow(/NEXT_REDIRECT/);
    expect(state.redirectedTo).toBe("/login/verify");
  });

  it("sends a customer owing enrolment to the security page", async () => {
    state.user = { ...SIGNED_IN, factors: [] };
    state.required = true;
    const { requireCustomerSession } = await import("./customer-session");
    await expect(requireCustomerSession()).rejects.toThrow(/NEXT_REDIRECT/);
    expect(state.redirectedTo).toBe("/dashboard/security");
  });

  it("returns the profile when the gate allows", async () => {
    state.user = { ...SIGNED_IN, factors: [] };
    const { requireCustomerSession } = await import("./customer-session");
    const profile = await requireCustomerSession();
    expect(profile.email).toBe("subbie@example.com");
    expect(state.redirectedTo).toBeNull();
  });
});

describe("requireCustomerApiSession", () => {
  // Signed-out deliberately carries NO response: the three existing customer
  // routes each publish their own 401 body, and this feature does not rewrite
  // them. Pinning that here is what stops someone "tidying up" by giving this
  // branch a response and silently changing three customer APIs.
  it("reports signed-out without dictating a response body", async () => {
    const { requireCustomerApiSession } = await import("./customer-session");
    const gate = await requireCustomerApiSession();
    expect(gate).toEqual({ status: "signed-out" });
  });

  // A route must never redirect — an XHR would follow it and get HTML back
  // where it expected JSON.
  it("403s an enrolled caller who has not presented the factor", async () => {
    state.user = { ...SIGNED_IN, factors: [{ status: "verified" }] };
    const { requireCustomerApiSession } = await import("./customer-session");
    const gate = await requireCustomerApiSession();
    expect(gate.status).toBe("mfa-required");
    if (gate.status === "mfa-required") {
      expect(gate.response.status).toBe(403);
      await expect(gate.response.json()).resolves.toEqual({
        error: "mfa_required",
      });
    }
    expect(state.redirectedTo).toBeNull();
  });

  it("403s a caller who owes enrolment under mandatory MFA", async () => {
    state.user = { ...SIGNED_IN, factors: [] };
    state.required = true;
    const { requireCustomerApiSession } = await import("./customer-session");
    const gate = await requireCustomerApiSession();
    expect(gate.status).toBe("mfa-required");
    if (gate.status === "mfa-required") {
      expect(gate.response.status).toBe(403);
    }
  });

  it("passes an allowed caller through with their profile", async () => {
    state.user = { ...SIGNED_IN, factors: [] };
    const { requireCustomerApiSession } = await import("./customer-session");
    const gate = await requireCustomerApiSession();
    expect(gate.status).toBe("ok");
    if (gate.status === "ok") {
      expect(gate.profile.email).toBe("subbie@example.com");
    }
  });
});
