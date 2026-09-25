import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  gateOk: true,
  ready: false,
  reasons: ["launch_price_unset"],
}));
const profile = { id: "staff", email: "staff@example.com", role: "admin" };
const sendWaitlistBatch = vi.fn(async (_limit: number) => ({
  sent: 3,
  held: 1,
}));
const logAdminAction = vi.fn(async (_entry: unknown) => true);
vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () =>
    state.gateOk
      ? { ok: true, session: { profile } }
      : { ok: false, response: new Response("forbidden", { status: 403 }) },
}));
vi.mock("@/lib/waitlist/launch", () => ({
  launchReadiness: async () => ({ ready: state.ready, reasons: state.reasons }),
  sendWaitlistBatch: (limit: number) => sendWaitlistBatch(limit),
}));
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => logAdminAction(entry),
}));

import { POST } from "./route";

beforeEach(() => {
  state.gateOk = true;
  state.ready = false;
  state.reasons = ["launch_price_unset"];
  sendWaitlistBatch.mockClear();
  logAdminAction.mockClear();
});

describe("staff waitlist batch", () => {
  it("requires an admin before any launch checks", async () => {
    state.gateOk = false;
    expect((await POST()).status).toBe(403);
    expect(sendWaitlistBatch).not.toHaveBeenCalled();
  });

  it("refuses a batch while launch configuration is incomplete", async () => {
    const result = await POST();
    expect(result.status).toBe(409);
    expect(await result.json()).toEqual({
      error: "launch_not_ready",
      reasons: ["launch_price_unset"],
    });
    expect(sendWaitlistBatch).not.toHaveBeenCalled();
  });

  it("runs one bounded batch and audits actor and counts", async () => {
    state.ready = true;
    state.reasons = [];
    const result = await POST();
    expect(result.status).toBe(200);
    expect(sendWaitlistBatch).toHaveBeenCalledOnce();
    expect(sendWaitlistBatch).toHaveBeenCalledWith(20);
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "waitlist_launch_batch",
        actor: profile,
        metadata: { sent: 3, held: 1 },
      }),
    );
  });
});
