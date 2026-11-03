import type { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ enabled: true, admin: true }));
const review = vi.hoisted(() => vi.fn());
const recover = vi.hoisted(() => vi.fn());
vi.mock("@/config/bank-prompt-recovery", () => ({
  isBankPromptRecoveryEnabled: () => state.enabled,
}));
vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () =>
    state.admin
      ? { ok: true, session: { profile: { id: "server-admin" } } }
      : { ok: false, response: new Response(null, { status: 403 }) },
}));
vi.mock("@/lib/bank-statements/prompt-recovery", () => ({
  reviewBankPromptRecovery: review,
  recoverBankPrompt: recover,
}));

import { GET, POST } from "./route";

const id = "11111111-1111-4111-8111-111111111111";
const context = { params: Promise.resolve({ batchId: id }) };
const body = {
  oldPromptId: id,
  newPromptId: "22222222-2222-4222-8222-222222222222",
  manifest: [{ id, sha256: "a".repeat(64) }],
  reason: "Reviewed failed extraction evidence",
};
const request = (value: unknown) =>
  new Request("https://example.test/recover", {
    method: "POST",
    body: JSON.stringify(value),
  }) as NextRequest;
beforeEach(() => {
  state.enabled = true;
  state.admin = true;
  review.mockReset().mockResolvedValue({ kind: "eligible" });
  recover
    .mockReset()
    .mockResolvedValue({ kind: "recovered", generation: 1, auditId: id });
});
it("requires an administrator before reading or changing recovery", async () => {
  state.admin = false;
  expect((await GET(request(null), context)).status).toBe(403);
  expect((await POST(request(body), context)).status).toBe(403);
  expect(review).not.toHaveBeenCalled();
  expect(recover).not.toHaveBeenCalled();
});
it("returns 404 while the recovery gate is closed", async () => {
  state.enabled = false;
  expect((await GET(request(null), context)).status).toBe(404);
  expect((await POST(request(body), context)).status).toBe(404);
  expect(recover).not.toHaveBeenCalled();
});
it("uses only the server administrator identity", async () => {
  expect(
    (await POST(request({ ...body, actorId: "forged" }), context)).status,
  ).toBe(200);
  expect(recover).toHaveBeenCalledWith({
    ...body,
    batchId: id,
    actorId: "server-admin",
  });
});
for (const invalid of [
  null,
  {},
  { ...body, reason: "short" },
  { ...body, manifest: [] },
  { ...body, manifest: [{ id, sha256: "bad" }] },
  { ...body, oldPromptId: "bad" },
]) {
  it("rejects incomplete reviewed evidence", async () => {
    expect((await POST(request(invalid), context)).status).toBe(400);
    expect(recover).not.toHaveBeenCalled();
  });
}
it("returns changed eligibility as a conflict and missing persistence as unavailable", async () => {
  recover.mockResolvedValueOnce({ kind: "refused", reason: "review_changed" });
  expect((await POST(request(body), context)).status).toBe(409);
  recover.mockResolvedValueOnce(null);
  expect((await POST(request(body), context)).status).toBe(503);
  review.mockResolvedValueOnce(null);
  expect((await GET(request(null), context)).status).toBe(503);
});
