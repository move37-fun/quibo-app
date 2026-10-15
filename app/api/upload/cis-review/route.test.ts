import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  email: "owner@example.com",
  mfa: false,
  enabled: true,
  paid: false,
  saved: vi.fn(),
  confirmed: vi.fn(),
  lookup: vi.fn(),
}));
vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return h.enabled;
  },
}));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: async () =>
    h.mfa
      ? {
          status: "mfa-required",
          response: new Response("MFA", { status: 403 }),
        }
      : { status: "ok", profile: { id: "profile-1", email: h.email } },
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () => [{ leadId: "mine" }],
}));
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ findLeadForUnexpiredToken: h.lookup }),
}));
vi.mock("@/lib/cis-documents/review", () => ({
  getCisReviewDraft: async () => ({
    status: "ready",
    evidenceVersion: "evidence-1",
    grossPence: 4200000,
    deductedPence: 840000,
    materialsPence: 0,
  }),
}));
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({ taxYearFor: async () => "2025/26" }),
}));
vi.mock("@/lib/live-questions/store", () => ({
  getLiveQuestionStore: () => ({ saveAnswers: h.saved }),
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({ from: () => ({ upsert: h.confirmed }) }),
}));
vi.mock("@/lib/upload/paid-case", () => ({
  paidCaseEditResponse: async () =>
    h.paid ? new Response("locked", { status: 409 }) : null,
}));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/upload/cis-review", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
beforeEach(() => {
  vi.clearAllMocks();
  h.enabled = true;
  h.mfa = false;
  h.paid = false;
  h.saved.mockResolvedValue(true);
  h.confirmed.mockResolvedValue({ error: null });
  h.lookup.mockResolvedValue("mine");
});
describe("shared CIS confirmation", () => {
  it.each(["session", "token"] as const)(
    "loads and saves the same figures through %s ownership",
    async (kind) => {
      const proof =
        kind === "session"
          ? { ownership: { kind, leadId: "mine" } }
          : { token: "private-token" };
      const read = await post({ ...proof, action: "draft" });
      expect((await read.json()).draft.grossPence).toBe(4200000);
      const response = await post({
        ...proof,
        grossPence: 4200000,
        deductedPence: 840000,
        materialsPence: 25000,
        claimMaterials: true,
      });
      expect(response.status).toBe(200);
      const saved = h.saved.mock.calls[0][0];
      expect(
        saved.map((entry: { profileId: string | null }) => entry.profileId),
      ).toEqual(kind === "session" ? ["profile-1", "profile-1"] : [null, null]);
      expect(saved[0].answer.turnoverPence).toBe(4200000);
      expect(h.confirmed.mock.calls[0][0]).toMatchObject({
        lead_id: "mine",
        evidence_version: "evidence-1",
        gross_pence: 4200000,
        claim_materials: true,
      });
    },
  );
  it("refuses a foreign case and a bare case id before saving", async () => {
    expect(
      (
        await post({
          ownership: { kind: "session", leadId: "other" },
          action: "draft",
        })
      ).status,
    ).toBe(404);
    expect((await post({ leadId: "mine", action: "draft" })).status).toBe(404);
    expect(h.saved).not.toHaveBeenCalled();
  });
  it("preserves MFA and dashboard gates", async () => {
    h.mfa = true;
    expect(
      (
        await post({
          ownership: { kind: "session", leadId: "mine" },
          action: "draft",
        })
      ).status,
    ).toBe(403);
    h.mfa = false;
    h.enabled = false;
    expect(
      (
        await post({
          ownership: { kind: "session", leadId: "mine" },
          action: "draft",
        })
      ).status,
    ).toBe(404);
    expect(
      (await post({ token: "private-token", action: "draft" })).status,
    ).toBe(200);
  });
  it("does not change a paid return", async () => {
    h.paid = true;
    expect(
      (
        await post({
          ownership: { kind: "session", leadId: "mine" },
          grossPence: 4200000,
        })
      ).status,
    ).toBe(409);
    expect(h.saved).not.toHaveBeenCalled();
  });
  it("refuses deductions above turnover", async () => {
    const response = await post({
      ownership: { kind: "session", leadId: "mine" },
      grossPence: 10000,
      deductedPence: 20000,
      materialsPence: 0,
    });
    expect(response.status).toBe(400);
    expect(h.saved).not.toHaveBeenCalled();
  });
});
