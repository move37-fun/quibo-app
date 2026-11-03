import type { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ admin: true, enabled: true }));
const resume = vi.hoisted(() => vi.fn());
vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () =>
    state.admin
      ? { ok: true, session: { profile: { id: "server-admin" } } }
      : { ok: false, response: new Response(null, { status: 403 }) },
}));
vi.mock("@/config/bank-source-validation", () => ({
  isBankSourceValidationEnabled: () => state.enabled,
}));
vi.mock("@/lib/bank-statements/source-resume", () => ({
  resumeBankSourceValidation: resume,
}));

import { POST } from "./route";

const batchId = "11111111-1111-4111-8111-111111111111";
const context = { params: Promise.resolve({ batchId }) };
const request = () =>
  new Request("https://example.test/resume-source", {
    method: "POST",
    body: JSON.stringify({ actorId: "forged", approved: true }),
  }) as NextRequest;
beforeEach(() => {
  state.admin = true;
  state.enabled = true;
  resume.mockReset().mockResolvedValue({ kind: "queued" });
});
it("requires admin and the source flag", async () => {
  state.admin = false;
  expect((await POST(request(), context)).status).toBe(403);
  state.admin = true;
  state.enabled = false;
  expect((await POST(request(), context)).status).toBe(404);
  expect(resume).not.toHaveBeenCalled();
});
it("uses server identity and ignores client verdicts", async () => {
  expect((await POST(request(), context)).status).toBe(202);
  expect(resume).toHaveBeenCalledWith({ batchId, actorId: "server-admin" });
});
it("reports refusal instead of claiming work was queued", async () => {
  resume.mockResolvedValue({ kind: "refused" });
  expect((await POST(request(), context)).status).toBe(409);
});
