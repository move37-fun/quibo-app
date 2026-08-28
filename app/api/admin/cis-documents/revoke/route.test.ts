import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Mirrors app/api/admin/cis-documents/link/route.test.ts: the gate, the audit writer and
 * the store are mocked because each is the thing a case needs to steer; isUuid stays real
 * so the 400 case actually exercises the guard.
 *
 * The load-bearing case here is the INVERSE of the link route's: this route is NOT
 * fail-closed on audit, because it withdraws a credential rather than minting one. An
 * unwritable audit row must still revoke — withholding the revocation would leave a live
 * link open during an audit outage, which is the harm this endpoint exists to prevent.
 */
const state = vi.hoisted(() => ({
  gateOk: true,
  recorded: true,
  revokeResult: { ok: true, revoked: 2 } as { ok: boolean; revoked: number },
}));

const LEAD_ID = "3f2a9c10-5b7e-4d21-8a6f-1c9b0e4d7a52";
const FORBIDDEN = { status: 403 } as const;
const PROFILE = { id: "u-1", email: "gabriel@move37.fun", role: "admin" };

vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () =>
    state.gateOk
      ? { ok: true, session: { userId: PROFILE.id, profile: PROFILE } }
      : { ok: false, response: new Response("forbidden", FORBIDDEN) },
}));

const logAdminAction = vi.fn(async (_entry: unknown) => state.recorded);
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => logAdminAction(entry),
}));

const revokeUploadLink = vi.fn(async (_leadId: string) => state.revokeResult);
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ revokeUploadLink }),
}));

import { POST } from "./route";

function request(body: unknown): NextRequest {
  return new Request("http://localhost/api/admin/cis-documents/revoke", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

beforeEach(() => {
  state.gateOk = true;
  state.recorded = true;
  state.revokeResult = { ok: true, revoked: 2 };
  logAdminAction.mockClear();
  revokeUploadLink.mockClear();
});

describe("POST /api/admin/cis-documents/revoke", () => {
  it("revokes every live link for the lead and records it against the acting admin", async () => {
    const res = await POST(request({ leadId: LEAD_ID }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: 2, auditRecorded: true });
    expect(revokeUploadLink).toHaveBeenCalledWith(LEAD_ID);
    expect(logAdminAction).toHaveBeenCalledTimes(1);
    expect(logAdminAction).toHaveBeenCalledWith({
      action: "upload_link_revoked",
      actor: PROFILE,
      subjectType: "lead",
      subjectId: LEAD_ID,
      leadId: LEAD_ID,
      metadata: { revoked: 2 },
    });
  });

  it("revokes nothing when the lead id isn't a uuid", async () => {
    const res = await POST(request({ leadId: "not-a-uuid" }));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "bad_request" });
    expect(revokeUploadLink).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("revokes nothing when the body isn't JSON at all", async () => {
    const res = await POST(
      new Request("http://localhost/api/admin/cis-documents/revoke", {
        method: "POST",
        body: "not json",
      }) as unknown as NextRequest,
    );

    expect(res.status).toBe(400);
    expect(revokeUploadLink).not.toHaveBeenCalled();
  });

  it("maps a store failure to 500", async () => {
    state.revokeResult = { ok: false, revoked: 0 };
    const res = await POST(request({ leadId: LEAD_ID }));

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "failed" });
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("still revokes when the audit row cannot be written, and says so", async () => {
    state.recorded = false;
    const res = await POST(request({ leadId: LEAD_ID }));

    // INVERTED relative to link minting on purpose: withholding a REVOCATION on an
    // audit failure would leave a live link open, which is the harm the endpoint
    // exists to stop. Revoke first, report the audit gap loudly.
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ auditRecorded: false });
    expect(revokeUploadLink).toHaveBeenCalledWith(LEAD_ID);
  });

  it("defers to the admin gate and revokes nothing when refused", async () => {
    state.gateOk = false;
    const res = await POST(request({ leadId: LEAD_ID }));

    expect(res.status).toBe(403);
    expect(revokeUploadLink).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
  });
});
