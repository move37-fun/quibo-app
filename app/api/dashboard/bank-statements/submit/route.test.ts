import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * THE THIRD OWNERSHIP DOOR, and the one whose proof lives in the route rather
 * than the store.
 *
 * The store has no session to inspect, so `submitStatementsForVerifiedCase`
 * trusts this route to have re-checked the lead id against the session's own
 * verified email. Everything below exists to prove it actually does — see
 * lib/live-questions/adopt.ts's module doc on why that call-site discipline is
 * "the only thing standing between this function and case enumeration".
 */

const flags = vi.hoisted(() => ({ customerDashboardEnabled: true }));
vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return flags.customerDashboardEnabled;
  },
}));

const state = vi.hoisted(() => ({
  profile: { id: "profile-1", email: "subbie@example.com", role: "user" } as {
    id: string;
    email: string | null;
    role: string;
  } | null,
  cases: [{ leadId: "lead-1" }] as { leadId: string }[],
}));

/**
 * The route now gates on session AND assurance level. Whether the MFA half
 * refuses is a knob rather than derived from fake factors — the decision is
 * covered exhaustively in lib/auth/mfa-gate.test.ts, so this file only has to
 * prove the route HONOURS a refusal.
 *
 * Note this gate reports signed-out WITHOUT a response body: this route's 401 is
 * `{ ok: false, error: "Please sign in and try again." }`, its own contract,
 * and it also 401s a session with no email — both stay the route's business.
 */
const mfaGateRefuses = vi.fn(() => false);
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: async () => {
    if (!state.profile) return { status: "signed-out" };
    if (mfaGateRefuses()) {
      const { NextResponse } = await import("next/server");
      return {
        status: "mfa-required",
        response: NextResponse.json({ error: "mfa_required" }, { status: 403 }),
      };
    }
    return { status: "ok", profile: state.profile };
  },
}));

const findAdoptableCases = vi.hoisted(() => vi.fn());
const latestAuthorization = vi.hoisted(() => vi.fn());
vi.mock("@/lib/recompute/authorization-store", () => ({
  getAuthorizationStore: () => ({ latestForLead: latestAuthorization }),
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: (email: string) => findAdoptableCases(email),
}));

// The parameter type is declared so vitest infers a non-empty tuple for
// `mock.calls[0][0]`, and carries consentAt because a test asserts on it.
const submitStatementsForVerifiedCase = vi.hoisted(() =>
  vi.fn(
    async (_input: {
      leadId: string;
      consentAt: string;
      files?: { sourceType?: string }[];
    }) => ({
      ok: true,
      id: "bsu_1",
    }),
  ),
);
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({
    submitStatementsForVerifiedCase: (input: {
      leadId: string;
      consentAt: string;
      files?: { sourceType?: string }[];
    }) => submitStatementsForVerifiedCase(input),
  }),
}));

import { POST } from "./route";

/** A minimal valid multipart submission. */
function post(leadId: string | null, opts: { consent?: boolean } = {}) {
  const body = new FormData();
  if (leadId !== null) body.set("leadId", leadId);
  body.set("consent", opts.consent === false ? "false" : "true");
  body.append(
    "files",
    new File([new Uint8Array([1, 2, 3])], "statement.pdf", {
      type: "application/pdf",
    }),
  );
  return new Request("http://localhost/api/dashboard/bank-statements/submit", {
    method: "POST",
    body,
  });
}

beforeEach(() => {
  flags.customerDashboardEnabled = true;
  state.profile = {
    id: "profile-1",
    email: "subbie@example.com",
    role: "user",
  };
  state.cases = [{ leadId: "lead-1" }];
  findAdoptableCases.mockImplementation(async () => state.cases);
  submitStatementsForVerifiedCase.mockClear();
  latestAuthorization.mockReset().mockResolvedValue(null);
});

describe("POST /api/dashboard/bank-statements/submit", () => {
  it("refuses a new batch after the return has been authorised", async () => {
    latestAuthorization.mockResolvedValue({ id: "authorised" });
    const response = await POST(post("lead-1"));
    expect(response.status).toBe(409);
    expect(submitStatementsForVerifiedCase).not.toHaveBeenCalled();
  });
  it("accepts credit card statements without bank files and tags their source", async () => {
    const body = new FormData();
    body.set("leadId", "lead-1");
    body.set("consent", "true");
    body.append(
      "cardFiles",
      new File([new Uint8Array([1, 2, 3])], "card.pdf", {
        type: "application/pdf",
      }),
    );
    const response = await POST(
      new Request("http://localhost/api/dashboard/bank-statements/submit", {
        method: "POST",
        body,
      }),
    );
    expect(response.status).toBe(201);
    const input = submitStatementsForVerifiedCase.mock.calls[0][0];
    expect(input.files?.map((file) => file.sourceType)).toEqual([
      "credit_card",
    ]);
  });
  it("accepts a batch for a case this session actually owns", async () => {
    const res = await POST(post("lead-1"));
    expect(res.status).toBe(201);
    expect(submitStatementsForVerifiedCase).toHaveBeenCalledTimes(1);
  });

  // THE TEST THAT MATTERS. The body's lead id is client-controlled and worth
  // nothing on its own; without this re-check the route would file a stranger's
  // bank statements against any case whose id could be guessed or observed.
  it("REFUSES a lead id outside the session's own set, and stores nothing", async () => {
    const res = await POST(post("someone-elses-lead"));
    expect(res.status).toBe(404);
    expect(submitStatementsForVerifiedCase).not.toHaveBeenCalled();
  });

  it("404s rather than 403s, so it cannot be used to enumerate lead ids", async () => {
    // A 403 would confirm the id names a real case. Both the unknown and the
    // not-yours answers must be indistinguishable.
    const res = await POST(post("someone-elses-lead"));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Not found.");
  });

  it("derives ownership from the SESSION email, never from the body", async () => {
    await POST(post("lead-1"));
    expect(findAdoptableCases).toHaveBeenCalledWith("subbie@example.com");
  });

  it("401s an unauthenticated request before reading the body", async () => {
    state.profile = null;
    const res = await POST(post("lead-1"));
    expect(res.status).toBe(401);
    expect(submitStatementsForVerifiedCase).not.toHaveBeenCalled();
  });

  // 403 rather than 401, and nothing stored: the caller is a known customer who
  // has not presented their second factor. A statement upload is exactly the
  // kind of thing a stolen magic link should not reach.
  it("403s a caller who owes a second factor, and stores nothing", async () => {
    mfaGateRefuses.mockReturnValueOnce(true);
    const res = await POST(post("lead-1"));
    expect(res.status).toBe(403);
    expect(submitStatementsForVerifiedCase).not.toHaveBeenCalled();
  });

  it("401s a session with no email, since ownership cannot be derived", async () => {
    // `findAdoptableCases` matches on the address; without one there is nothing
    // to match, and defaulting to "no cases" would be a silent 404 instead.
    state.profile = { id: "profile-1", email: null, role: "user" };
    const res = await POST(post("lead-1"));
    expect(res.status).toBe(401);
  });

  it("404s entirely while the customer dashboard is dark", async () => {
    // No page mounts the form then, so the route must not be the one thing
    // still reachable.
    flags.customerDashboardEnabled = false;
    const res = await POST(post("lead-1"));
    expect(res.status).toBe(404);
    expect(submitStatementsForVerifiedCase).not.toHaveBeenCalled();
  });

  it("400s a request with no lead id at all", async () => {
    const res = await POST(post(null));
    expect(res.status).toBe(400);
    expect(submitStatementsForVerifiedCase).not.toHaveBeenCalled();
  });

  it("server-stamps consentAt rather than taking one from the client", async () => {
    await POST(post("lead-1"));
    const input = submitStatementsForVerifiedCase.mock.calls[0][0];
    expect(Number.isNaN(Date.parse(input.consentAt))).toBe(false);
  });
});

it.each(["accountId", "newAccountId"])(
  "retains %s when an account uploads more statements",
  async (field) => {
    const request = post("lead-1");
    const body = await request.formData();
    const id = "11111111-1111-4111-8111-111111111111";
    body.set(field, id);
    const response = await POST(
      new Request(request.url, { method: "POST", body }),
    );
    expect(response.status).toBe(201);
    expect(submitStatementsForVerifiedCase).toHaveBeenCalledWith(
      expect.objectContaining({ [field]: id }),
    );
  },
);
it("refuses conflicting account selections before storing files", async () => {
  const request = post("lead-1");
  const body = await request.formData();
  body.set("accountId", "11111111-1111-4111-8111-111111111111");
  body.set("newAccountId", "22222222-2222-4222-8222-222222222222");
  const response = await POST(
    new Request(request.url, { method: "POST", body }),
  );
  expect(response.status).toBe(400);
  expect(submitStatementsForVerifiedCase).not.toHaveBeenCalled();
});
