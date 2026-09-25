import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const LEAD_ID = "3f2a9c10-5b7e-4d21-8a6f-1c9b0e4d7a52";
const SID = `SM${"a".repeat(32)}`;
const profile = { id: "staff", email: "staff@example.com", role: "admin" };
const state = vi.hoisted(() => ({
  gateOk: true,
  auditOk: true,
  status: "held" as "held" | "sending",
  claimedAt: null as string | null,
}));
const releaseForRetry = vi.fn(async () => true);
const confirmSentAfterReview = vi.fn(async () => true);
const logAdminAction = vi.fn(async (_entry: unknown) => state.auditOk);
vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () =>
    state.gateOk
      ? { ok: true, session: { profile } }
      : { ok: false, response: new Response("forbidden", { status: 403 }) },
}));
vi.mock("@/lib/waitlist/store", () => ({
  getWaitlistStore: () => ({
    reviewCase: async (id: string) =>
      id === LEAD_ID
        ? { id, status: state.status, claimedAt: state.claimedAt }
        : null,
    releaseForRetry,
    confirmSentAfterReview,
  }),
}));
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => logAdminAction(entry),
}));

import { POST } from "./route";

function request(body: unknown): NextRequest {
  return new Request("http://localhost/api/admin/waitlist/review", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as NextRequest;
}

beforeEach(() => {
  state.gateOk = true;
  state.auditOk = true;
  state.status = "held";
  state.claimedAt = null;
  releaseForRetry.mockClear();
  confirmSentAfterReview.mockClear();
  logAdminAction.mockClear();
});

describe("staff review of uncertain launch invitations", () => {
  it("rejects visitors and cannot mutate a lead", async () => {
    state.gateOk = false;
    expect(
      (
        await POST(
          request({ leadId: LEAD_ID, action: "retry", confirmedNotSent: true }),
        )
      ).status,
    ).toBe(403);
    expect(releaseForRetry).not.toHaveBeenCalled();
  });
  it("requires explicit confirmation before returning a lead to pending", async () => {
    expect(
      (await POST(request({ leadId: LEAD_ID, action: "retry" }))).status,
    ).toBe(400);
    expect(releaseForRetry).not.toHaveBeenCalled();
  });
  it("holds mutation if the audit trail cannot be written", async () => {
    state.auditOk = false;
    expect(
      (
        await POST(
          request({ leadId: LEAD_ID, action: "retry", confirmedNotSent: true }),
        )
      ).status,
    ).toBe(503);
    expect(releaseForRetry).not.toHaveBeenCalled();
  });
  it("marks a delivered uncertain case sent with its checked SID", async () => {
    const result = await POST(
      request({ leadId: LEAD_ID, action: "confirm_sent", sid: SID }),
    );
    expect(result.status).toBe(200);
    expect(confirmSentAfterReview).toHaveBeenCalledWith(
      LEAD_ID,
      SID,
      expect.objectContaining({ id: LEAD_ID, status: "held" }),
    );
    expect(releaseForRetry).not.toHaveBeenCalled();
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "waitlist_invite_reviewed",
        actor: profile,
        metadata: {
          reviewAction: "confirm_sent",
          previousStatus: "held",
          sid: SID,
        },
      }),
    );
  });
  it("does not review an active sending claim", async () => {
    state.status = "sending";
    state.claimedAt = new Date().toISOString();
    expect(
      (
        await POST(
          request({ leadId: LEAD_ID, action: "retry", confirmedNotSent: true }),
        )
      ).status,
    ).toBe(409);
    expect(releaseForRetry).not.toHaveBeenCalled();
  });
  it("allows an old sending claim to return to pending only after staff verification", async () => {
    state.status = "sending";
    state.claimedAt = new Date(Date.now() - 11 * 60 * 1000).toISOString();
    const result = await POST(
      request({
        leadId: LEAD_ID,
        action: "retry",
        confirmedNotSent: true,
      }),
    );
    expect(result.status).toBe(200);
    expect(releaseForRetry).toHaveBeenCalledWith(
      LEAD_ID,
      expect.objectContaining({ id: LEAD_ID, status: "sending" }),
    );
  });
});
