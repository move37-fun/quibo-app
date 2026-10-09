import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  owned: true,
  code: null as string | null,
  publish: vi.fn(),
}));
vi.mock("@/lib/return-revisions/ownership", () => ({
  resolveRevisionOwnership: async () =>
    h.owned ? { leadId: "lead", taxYear: "2025/26" } : null,
}));
vi.mock("@/lib/return-revisions/service", async (original) => ({
  ...(await original<typeof import("@/lib/return-revisions/service")>()),
  publishReturnRevision: h.publish,
  publicationDependencies: () => ({}),
}));

import { POST } from "./route";

beforeEach(() => {
  h.owned = true;
  h.publish.mockReset();
  h.publish.mockResolvedValue({
    kind: "published",
    revision: { id: "draft", version: 1 },
  });
});
function request(extra: Record<string, unknown> = {}) {
  return new Request("http://localhost/api/return-revisions/publish", {
    method: "POST",
    body: JSON.stringify({
      ownership: { kind: "token", token: "private" },
      draftId: "draft",
      declarationId: "decl",
      acknowledgedFlagCodes: [],
      ...extra,
    }),
  });
}
it("returns the same published selector", async () => {
  const res = await POST(request());
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ revisionId: "draft", version: 1 });
});
it("refuses foreign ownership before publication", async () => {
  h.owned = false;
  expect((await POST(request())).status).toBe(404);
  expect(h.publish).not.toHaveBeenCalled();
});
it.each([
  { draftId: undefined },
  { declarationId: undefined },
  { acknowledgedFlagCodes: ["bogus"] },
])("validates publication input %s", async (extra) => {
  expect((await POST(request(extra))).status).toBe(400);
  expect(h.publish).not.toHaveBeenCalled();
});
it("returns actionable stale errors", async () => {
  h.publish.mockResolvedValue({ kind: "error", code: "figure_changed" });
  const res = await POST(request());
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: "figure_changed" });
});
