import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  complete: true,
  enabled: true,
  taxonomy: true,
  email: "owner@example.com" as string | null,
  mfa: false,
  read: vi.fn(),
  find: vi.fn(),
}));
vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return h.enabled;
  },
}));
vi.mock("@/config/expense-categories", () => ({
  get EXPENSE_TAXONOMY_SIGNED_OFF() {
    return h.taxonomy;
  },
}));
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findLeadForUnexpiredToken: (token: string) =>
      token === "valid-token" ? "token-lead" : null,
  }),
}));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: async () =>
    h.mfa
      ? {
          status: "mfa-required",
          response: new Response(null, { status: 403 }),
        }
      : { status: "ok", profile: { email: h.email } },
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async (email: string) => {
    h.find(email);
    return [{ leadId: "session-lead" }];
  },
}));
vi.mock("@/lib/upload/ai-review-completion", () => ({
  loadAiReviewCompletion: async (id: string) => {
    h.read(id);
    return h.complete;
  },
}));

import { POST } from "./route";

const post = (ownership: unknown) =>
  POST(
    new Request("http://localhost/api/upload/ai-review-status", {
      method: "POST",
      body: JSON.stringify({ ownership }),
    }),
  );
beforeEach(() => {
  h.complete = true;
  h.enabled = true;
  h.taxonomy = true;
  h.email = "owner@example.com";
  h.mfa = false;
  h.read.mockReset();
  h.find.mockReset();
});
it("resolves token ownership without accepting a supplied lead id", async () => {
  const response = await post({
    kind: "token",
    token: "valid-token",
    leadId: "stranger",
  });
  expect(await response.json()).toEqual({ reviewComplete: true });
  expect(h.read).toHaveBeenCalledWith("token-lead");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});
it("uses the verified session email to check case ownership", async () => {
  const response = await post({ kind: "session", leadId: "session-lead" });
  expect(await response.json()).toEqual({ reviewComplete: true });
  expect(h.find).toHaveBeenCalledWith("owner@example.com");
});
it.each([
  { kind: "token", token: "expired-token" },
  { kind: "session", leadId: "stranger" },
  null,
])(
  "does not disclose or read processing for an unowned case (%j)",
  async (ownership) => {
    expect(await (await post(ownership)).json()).toEqual({
      reviewComplete: false,
    });
    expect(h.read).not.toHaveBeenCalled();
  },
);
it("reports unfinished processing", async () => {
  h.complete = false;
  expect(
    await (await post({ kind: "token", token: "valid-token" })).json(),
  ).toEqual({ reviewComplete: false });
});
it("honours the session MFA requirement", async () => {
  h.mfa = true;
  expect((await post({ kind: "session", leadId: "session-lead" })).status).toBe(
    403,
  );
  expect(h.read).not.toHaveBeenCalled();
});
it("allows the token check when the customer dashboard is disabled", async () => {
  h.enabled = false;
  expect(
    await (await post({ kind: "token", token: "valid-token" })).json(),
  ).toEqual({ reviewComplete: true });
});
