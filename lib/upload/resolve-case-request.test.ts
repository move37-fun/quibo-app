import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  enabled: true,
  email: "owner@example.com",
  mfa: false,
}));
const tokenLookup = vi.hoisted(() => vi.fn());
const cases = vi.hoisted(() => vi.fn());
vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return state.enabled;
  },
}));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: async () =>
    state.mfa
      ? {
          status: "mfa-required",
          response: new Response("MFA", { status: 403 }),
        }
      : { status: "ok", profile: { id: "profile-1", email: state.email } },
}));
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ findLeadForUnexpiredToken: tokenLookup }),
}));
vi.mock("@/lib/live-questions/adopt", () => ({ findAdoptableCases: cases }));

import { resolveCaseRequest } from "./resolve-case-request";

beforeEach(() => {
  vi.clearAllMocks();
  state.enabled = true;
  state.mfa = false;
  state.email = "owner@example.com";
  cases.mockResolvedValue([{ leadId: "mine" }]);
  tokenLookup.mockResolvedValue("token-lead");
});
describe("case API ownership", () => {
  it("resolves a session case only from the verified email's cases", async () => {
    expect(
      await resolveCaseRequest({
        ownership: { kind: "session", leadId: "mine" },
      }),
    ).toEqual({
      leadId: "mine",
      referenceScope: "mine",
      profileId: "profile-1",
    });
    expect(cases).toHaveBeenCalledWith("owner@example.com");
    expect(tokenLookup).not.toHaveBeenCalled();
  });
  it("refuses a foreign case and a bare lead id", async () => {
    expect(
      await resolveCaseRequest({
        ownership: { kind: "session", leadId: "other" },
      }),
    ).toBeNull();
    expect(await resolveCaseRequest({ leadId: "mine" })).toBeNull();
  });
  it("preserves the MFA response before reading cases", async () => {
    state.mfa = true;
    const result = await resolveCaseRequest({
      ownership: { kind: "session", leadId: "mine" },
    });
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(403);
    expect(cases).not.toHaveBeenCalled();
  });
  it("gates account access while token ownership remains independent", async () => {
    state.enabled = false;
    expect(
      await resolveCaseRequest({
        ownership: { kind: "session", leadId: "mine" },
      }),
    ).toBeNull();
    expect(
      await resolveCaseRequest({ token: "private-token", leadId: "other" }),
    ).toEqual({
      leadId: "token-lead",
      referenceScope: "private-token",
      profileId: null,
    });
    expect(cases).not.toHaveBeenCalled();
  });
  it("does not fall back to another proof when explicit ownership is invalid", async () => {
    expect(
      await resolveCaseRequest({
        ownership: { kind: "bad" },
        token: "private-token",
      }),
    ).toBeNull();
    expect(tokenLookup).not.toHaveBeenCalled();
  });
});
