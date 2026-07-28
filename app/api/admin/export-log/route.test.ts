import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The gate and the audit writer are the two collaborators; everything else the route
 * touches (parseExportLogRequest) is real, so this exercises the route's own ordering
 * and its best-effort contract rather than re-testing the validator.
 */
const state = vi.hoisted(() => ({
  gateOk: true,
  recorded: true,
}));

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

import { POST } from "./route";

function post(body: unknown): NextRequest {
  // The handler only calls request.json(); a plain Request is sufficient.
  return new Request("http://localhost/api/admin/export-log", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    table: "leads",
    rowCount: 42,
    columns: ["name", "email"],
    filtered: false,
    ...overrides,
  };
}

beforeEach(() => {
  state.gateOk = true;
  state.recorded = true;
  logAdminAction.mockClear();
});

describe("POST /api/admin/export-log", () => {
  it("records an export against the acting admin", async () => {
    const res = await POST(post(validBody()));

    expect(res.status).toBe(200);
    expect(logAdminAction).toHaveBeenCalledTimes(1);
    expect(logAdminAction).toHaveBeenCalledWith({
      action: "table_exported",
      actor: PROFILE,
      subjectType: "table",
      subjectId: "leads",
      metadata: { rowCount: 42, columns: ["name", "email"], filtered: false },
    });
  });

  it("writes nothing when the body fails validation", async () => {
    // An unrecoverable row in an append-only table: reject before writing, not after.
    const res = await POST(post(validBody({ table: "'; drop --" })));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "bad_request" });
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("writes nothing when the body isn't JSON at all", async () => {
    const res = await POST(
      new Request("http://localhost/api/admin/export-log", {
        method: "POST",
        body: "not json",
      }) as unknown as NextRequest,
    );

    expect(res.status).toBe(400);
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("still succeeds when the audit row could not be written", async () => {
    // The best-effort contract: the file is already in the admin's browser, so a
    // logging blip must not present as a failure.
    state.recorded = false;
    const res = await POST(post(validBody()));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: false });
  });

  it("defers to the admin gate and logs nothing when refused", async () => {
    state.gateOk = false;
    const res = await POST(post(validBody()));

    expect(res.status).toBe(403);
    expect(logAdminAction).not.toHaveBeenCalled();
  });
});
