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

vi.mock("@/lib/admin/session", () => ({
  getCurrentProfile: async () => state.profile,
}));

const findAdoptableCases = vi.hoisted(() => vi.fn());
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: (email: string) => findAdoptableCases(email),
}));

// The parameter type is declared so vitest infers a non-empty tuple for
// `mock.calls[0][0]`, and carries consentAt because a test asserts on it.
const submitStatementsForVerifiedCase = vi.hoisted(() =>
  vi.fn(async (_input: { leadId: string; consentAt: string }) => ({
    ok: true,
    id: "bsu_1",
  })),
);
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({
    submitStatementsForVerifiedCase: (input: {
      leadId: string;
      consentAt: string;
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
});

describe("POST /api/dashboard/bank-statements/submit", () => {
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
