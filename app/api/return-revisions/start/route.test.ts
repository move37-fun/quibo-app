import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  owned: true,
  resumed: false,
  error: null as string | null,
}));
vi.mock("@/lib/return-revisions/ownership", () => ({
  resolveRevisionOwnership: async () =>
    h.owned ? { leadId: "lead", taxYear: "2025/26" } : null,
}));
const start = vi.hoisted(() => vi.fn());
vi.mock("@/lib/return-revisions/service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/return-revisions/service")>();
  return { ...actual, startReturnRevision: start };
});

import { POST } from "./route";

beforeEach(() => {
  h.owned = true;
  h.resumed = false;
  h.error = null;
  start.mockReset();
  start.mockImplementation(async () =>
    h.error
      ? { kind: "error", code: h.error }
      : {
          kind: "draft",
          draft: { id: "draft" },
          questionsHref: "/questions?revision=draft",
          resumed: h.resumed,
        },
  );
});
function request(extra: Record<string, unknown> = {}) {
  return new Request("http://localhost/api/return-revisions/start", {
    method: "POST",
    body: JSON.stringify({
      ownership: { kind: "token", token: "private" },
      filingStatus: "not_filed",
      guidanceAcknowledged: false,
      ...extra,
    }),
  });
}
it("returns a new selector and resumes it without exposing figures", async () => {
  const created = await POST(request());
  expect(created.status).toBe(201);
  expect(await created.json()).toEqual({
    revisionId: "draft",
    questionsHref: "/questions?revision=draft",
  });
  h.resumed = true;
  expect((await POST(request())).status).toBe(200);
});
it.each([undefined, "yes", null])(
  "rejects an invalid filing answer %s before starting",
  async (filingStatus) => {
    expect((await POST(request({ filingStatus }))).status).toBe(400);
    expect(start).not.toHaveBeenCalled();
  },
);
it("does not reveal whether an unowned case exists", async () => {
  h.owned = false;
  expect((await POST(request())).status).toBe(404);
  expect(start).not.toHaveBeenCalled();
});
it.each([
  ["guidance_required", 409],
  ["purchase_unavailable", 409],
  ["unavailable", 503],
])("maps %s to its actionable status", async (code, status) => {
  h.error = String(code);
  const response = await POST(request());
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error: code });
});
