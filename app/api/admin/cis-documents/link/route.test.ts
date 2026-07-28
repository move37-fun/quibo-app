import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UPLOAD_TOKEN_TTL_HOURS } from "@/config/uploads";
import type { CreateLinkResult } from "@/lib/cis-documents/store";

/**
 * Three collaborators are mocked — the gate, the audit writer and the store — because each
 * is the thing a case needs to steer. isUuid stays real: the 400 case exists to prove the
 * route rejects a non-uuid before anything else runs, and mocking the check would make that
 * assertion vacuous.
 *
 * The load-bearing case is the last one. This route is fail-closed, so an unwritable audit
 * row must withhold the link, and "withhold" is asserted by the ABSENCE of `link` in the
 * body rather than trusted from the status code alone.
 */
const state = vi.hoisted(() => ({
  gateOk: true,
  recorded: true,
  linkResult: { ok: true, link: "https://quibo.co.uk/upload/tok-1" } as
    | CreateLinkResult
    | undefined,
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

const createUploadLink = vi.fn(async (_leadId: string) => state.linkResult);
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ createUploadLink }),
}));

import { POST } from "./route";

function post(body: unknown): NextRequest {
  return new Request("http://localhost/api/admin/cis-documents/link", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

beforeEach(() => {
  state.gateOk = true;
  state.recorded = true;
  state.linkResult = { ok: true, link: "https://quibo.co.uk/upload/tok-1" };
  logAdminAction.mockClear();
  createUploadLink.mockClear();
});

describe("POST /api/admin/cis-documents/link", () => {
  it("mints the link and records it against the acting admin", async () => {
    const res = await POST(post({ leadId: LEAD_ID }));

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({
      link: "https://quibo.co.uk/upload/tok-1",
    });
    expect(createUploadLink).toHaveBeenCalledWith(LEAD_ID);
    expect(logAdminAction).toHaveBeenCalledTimes(1);
    expect(logAdminAction).toHaveBeenCalledWith({
      action: "upload_link_generated",
      actor: PROFILE,
      subjectType: "lead",
      subjectId: LEAD_ID,
      leadId: LEAD_ID,
      metadata: { ttlHours: UPLOAD_TOKEN_TTL_HOURS },
    });
  });

  it("keeps the token and the link out of the audit metadata", async () => {
    // The PII rule, asserted rather than trusted: an audit row that carried the credential
    // would make the trail itself a way in.
    await POST(post({ leadId: LEAD_ID }));

    const entry = JSON.stringify(logAdminAction.mock.calls[0]?.[0]);
    expect(entry).not.toContain("tok-1");
    expect(entry).not.toContain("/upload/");
  });

  it("mints nothing when the lead id isn't a uuid", async () => {
    // Guard before work: a non-uuid reaching admin_audit_log.lead_id fails the whole INSERT
    // with 22P02 and loses the row silently.
    const res = await POST(post({ leadId: "not-a-uuid" }));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "bad_request" });
    expect(createUploadLink).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("mints nothing when the body isn't JSON at all", async () => {
    const res = await POST(
      new Request("http://localhost/api/admin/cis-documents/link", {
        method: "POST",
        body: "not json",
      }) as unknown as NextRequest,
    );

    expect(res.status).toBe(400);
    expect(createUploadLink).not.toHaveBeenCalled();
  });

  it("maps an unknown lead to 404 by reason, not by message text", async () => {
    state.linkResult = {
      ok: false,
      error: "No matching lead.",
      reason: "not_found",
    };
    const res = await POST(post({ leadId: LEAD_ID }));

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("maps a missing BASE_URL to 503 so the UI can name the misconfiguration", async () => {
    state.linkResult = {
      ok: false,
      error: "Upload links aren't configured. Please try again later.",
      reason: "not_configured",
    };
    const res = await POST(post({ leadId: LEAD_ID }));

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "not_configured" });
  });

  it("maps any other store failure to 400", async () => {
    state.linkResult = {
      ok: false,
      error: "Could not create the link. Please try again.",
      reason: "failed",
    };
    const res = await POST(post({ leadId: LEAD_ID }));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "failed" });
  });

  it("withholds the link when the audit row could not be written", async () => {
    // Fail-closed, unlike export-log's best-effort logging: this response hands back a
    // credential, so no row means no link.
    state.recorded = false;
    const res = await POST(post({ leadId: LEAD_ID }));

    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ error: "audit_unavailable" });
    expect(body.link).toBeUndefined();
  });

  it("defers to the admin gate and mints nothing when refused", async () => {
    state.gateOk = false;
    const res = await POST(post({ leadId: LEAD_ID }));

    expect(res.status).toBe(403);
    expect(createUploadLink).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
  });
});
