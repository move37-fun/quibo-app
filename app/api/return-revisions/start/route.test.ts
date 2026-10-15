import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ owned: true, mutate: vi.fn() }));
vi.mock("@/lib/return-revisions/ownership", () => ({
  resolveRevisionOwnership: async () =>
    state.owned ? { leadId: "lead", taxYear: "2025/26" } : null,
}));
vi.mock("@/lib/return-revisions/service", async (original) => ({
  ...(await original<typeof import("@/lib/return-revisions/service")>()),
  startReturnRevision: state.mutate,
}));

import { POST } from "./route";

beforeEach(() => {
  state.owned = true;
  state.mutate.mockReset().mockResolvedValue({
    kind: "draft",
    draft: { id: "draft" },
    questionsHref: "/questions",
    resumed: false,
  });
});
it.each([
  { kind: "token", token: "private" },
  { kind: "session", leadId: "lead" },
])(
  "requires support instead of starting a paid amendment",
  async (ownership) => {
    const response = await POST(
      new Request("http://localhost/api/return-revisions/start", {
        method: "POST",
        body: JSON.stringify({
          ownership,
          draftId: "existing-draft",
          filingStatus: "not_filed",
          guidanceAcknowledged: false,
          declarationId: "decl",
          acknowledgedFlagCodes: [],
        }),
      }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "contact_support" });
    expect(state.mutate).not.toHaveBeenCalled();
  },
);
it("keeps unowned cases indistinguishable", async () => {
  state.owned = false;
  const response = await POST(
    new Request("http://localhost/api/return-revisions/start", {
      method: "POST",
      body: JSON.stringify({ ownership: { kind: "token", token: "unknown" } }),
    }),
  );
  expect(response.status).toBe(404);
  expect(state.mutate).not.toHaveBeenCalled();
});
