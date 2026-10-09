import { beforeEach, describe, expect, it, vi } from "vitest";
import { FILING_DRAFT_KEYS } from "@/lib/filing/filing-draft-values";

const state = vi.hoisted(() => ({
  owned: true,
  tokenLead: "token-lead" as string | null,
  draft: null as
    | null
    | { values: Record<string, string>; reviewDigest: string | null }
    | "unavailable",
}));
const save = vi.hoisted(() =>
  vi.fn(async (_leadId: string, _values: Record<string, string>) => true),
);
const load = vi.hoisted(() => vi.fn(async () => state.draft));
vi.mock("@/config/customer-dashboard", () => ({
  CUSTOMER_DASHBOARD_ENABLED: true,
}));
vi.mock("@/config/expense-categories", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/expense-categories")>()),
  EXPENSE_TAXONOMY_SIGNED_OFF: true,
}));
vi.mock("@/config/paper-post", () => ({ PAPER_POST_FLOW_ENABLED: true }));
vi.mock("@/config/token-journey", () => ({ TOKEN_JOURNEY_STEPPED: true }));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: async () => ({
    status: "ok",
    profile: { id: "profile-1", email: "owner@example.com" },
  }),
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () =>
    state.owned
      ? [{ leadId: "owned-lead", taxYear: "2025/26", taxRegion: "rest_of_uk" }]
      : [],
}));
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findLeadForUnexpiredToken: async () => state.tokenLead,
  }),
}));
vi.mock("@/lib/filing/filing-draft-store", () => ({
  getFilingDraftStore: () => ({ load, save }),
}));
vi.mock("@/lib/recompute/load-case-figure", () => ({
  loadCaseFigure: async () => ({ kind: "unreadable" }),
}));

import { POST } from "./route";

const values = Object.fromEntries(
  FILING_DRAFT_KEYS.map((key) => [key, ""]),
) as Record<string, string>;
const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/filing-draft", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  state.owned = true;
  state.tokenLead = "token-lead";
  state.draft = null;
  save.mockClear();
  load.mockClear();
});

describe("filing draft ownership", () => {
  it("saves only a case matched to the signed-in customer", async () => {
    const ownership = { kind: "session", leadId: "owned-lead" };
    expect((await post({ action: "save", ownership, values })).status).toBe(
      200,
    );
    expect(save).toHaveBeenCalledWith("owned-lead", values);
    state.owned = false;
    expect((await post({ action: "save", ownership, values })).status).toBe(
      404,
    );
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("resolves a token from the server and rejects an expired token", async () => {
    const ownership = {
      kind: "token",
      token: "secret",
      leadId: "attacker-chosen",
    };
    expect((await post({ action: "save", ownership, values })).status).toBe(
      200,
    );
    expect(save).toHaveBeenCalledWith("token-lead", values);
    state.tokenLead = null;
    expect((await post({ action: "load", ownership })).status).toBe(404);
  });

  it("discards identifier fields sent by an older client before saving", async () => {
    const response = await post({
      action: "save",
      ownership: { kind: "session", leadId: "owned-lead" },
      values: { ...values, utr: "1234567890", nino: "AB123456C" },
    });
    expect(response.status).toBe(200);
    expect(save).toHaveBeenCalledWith("owned-lead", values);
    expect(save.mock.calls[0][1]).not.toHaveProperty("utr");
    expect(save.mock.calls[0][1]).not.toHaveProperty("nino");
  });

  it("rejects unknown fields and never stores them", async () => {
    expect(
      (
        await post({
          action: "save",
          ownership: { kind: "session", leadId: "owned-lead" },
          values: { ...values, injected: "x" },
        })
      ).status,
    ).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });

  it("returns a read failure rather than blank data", async () => {
    state.draft = "unavailable";
    expect(
      (
        await post({
          action: "load",
          ownership: { kind: "session", leadId: "owned-lead" },
        })
      ).status,
    ).toBe(503);
  });

  it("does not restore a review when its figure no longer matches", async () => {
    state.draft = { values, reviewDigest: "a".repeat(64) };
    const response = await post({
      action: "load",
      ownership: { kind: "session", leadId: "owned-lead" },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      draft: { values, reviewed: false },
    });
  });
});
