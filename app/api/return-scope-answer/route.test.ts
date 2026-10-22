import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  resolve: vi.fn(),
  append: vi.fn(),
  latest: vi.fn(),
  store: vi.fn(),
}));
vi.mock("@/config/paper-post", () => ({ PAPER_POST_FLOW_ENABLED: true }));
// Existing paid token access must remain usable even when new stepped journeys are off.
vi.mock("@/config/token-journey", () => ({ TOKEN_JOURNEY_STEPPED: false }));
vi.mock("@/lib/return-scope/access", () => ({ resolveScopeAccess: h.resolve }));
vi.mock("@/lib/return-scope/store", () => ({ getReturnScopeStore: h.store }));

import { POST } from "./route";

const id = "11111111-1111-4111-8111-111111111111";
const context = {
  leadId: "verified",
  authorizationId: "purchased",
  taxYear: "2025/26",
  profileId: null,
  actorKind: "token",
};
const saved = { id, answer: "no", seq: 1, submittedAt: "2026-10-21T12:00:00Z" };
beforeEach(() => {
  vi.resetAllMocks();
  h.resolve.mockResolvedValue(context);
  h.append.mockResolvedValue({ status: "saved", record: saved });
  h.latest.mockResolvedValue(saved);
  h.store.mockReturnValue({ append: h.append, latest: h.latest });
});
function request(body: Record<string, unknown> = {}) {
  return new Request("http://localhost/api/return-scope-answer", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "record",
      proof: { kind: "token", token: "private" },
      id,
      answer: "no",
      questionVersion: "1",
      ...body,
    }),
  });
}
it("records only the server-verified case and returns the current head after append", async () => {
  const latest = { ...saved, id: "newer", seq: 2, answer: "yes" };
  h.latest.mockResolvedValue(latest);
  const response = await POST(
    request({ leadId: "attacker", submittedAt: "1900-01-01", prompt: "fake" }),
  );
  expect(response.status).toBe(200);
  expect(h.append).toHaveBeenCalledWith({
    ...context,
    id,
    answer: "no",
    questionVersion: "1",
  });
  expect(await response.json()).toMatchObject({
    ok: true,
    acknowledgedId: id,
    latest,
  });
});
it("reads the saved head without appending another answer", async () => {
  const response = await POST(request({ action: "read" }));
  expect(response.status).toBe(200);
  expect(h.append).not.toHaveBeenCalled();
});

it.each(["unknown", "__proto__"])(
  "rejects an unknown displayed question version %s before writing",
  async (questionVersion) => {
    expect((await POST(request({ questionVersion }))).status).toBe(409);
    expect(h.append).not.toHaveBeenCalled();
  },
);
it.each([
  { answer: true },
  { answer: "maybe" },
  { id: "invalid" },
  { action: "delete" },
  { proof: { kind: "receipt", token: "invalid" } },
])("refuses invalid input %j", async (input) => {
  expect((await POST(request(input))).status).toBe(400);
  expect(h.append).not.toHaveBeenCalled();
});
it("refuses missing ownership and propagates MFA before storage", async () => {
  h.resolve.mockResolvedValue(null);
  expect((await POST(request())).status).toBe(404);
  h.resolve.mockResolvedValue(new Response(null, { status: 403 }));
  expect((await POST(request())).status).toBe(403);
  expect(h.append).not.toHaveBeenCalled();
});
it.each(["conflict", "unavailable"])(
  "does not acknowledge a %s write",
  async (status) => {
    h.append.mockResolvedValue({ status });
    expect((await POST(request())).status).toBe(
      status === "conflict" ? 409 : 503,
    );
  },
);
it("fails closed when the database or latest-head read is unavailable", async () => {
  h.store.mockReturnValue(null);
  expect((await POST(request())).status).toBe(503);
  h.store.mockReturnValue({ append: h.append, latest: h.latest });
  h.latest.mockResolvedValue("unavailable");
  expect((await POST(request())).status).toBe(503);
});
