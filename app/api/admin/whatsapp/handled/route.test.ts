import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SetHandledResult } from "@/lib/whatsapp/handled";

/**
 * Three collaborators are mocked — the gate, the audit writer and setThreadHandled —
 * because each is the thing a case needs to steer, following the same shape as
 * app/api/admin/cis-documents/link/route.test.ts.
 *
 * The load-bearing cases are the audit-fail-open one (this route is deliberately NOT
 * fail-closed on audit — see the route header — so an unwritable audit row must still
 * return 200 rather than withholding anything, since there is no credential here to
 * withhold) and the `stale` → 409 one, which is the compare-and-swap this route exists
 * to enforce: a message arrived after the client rendered the thread, and the route must
 * neither write anything nor log anything for a dismissal that never happened.
 */
const state = vi.hoisted(() => ({
  gateOk: true,
  recorded: true,
  handledResult: {
    ok: true,
    messageId: "msg-1",
    leadId: "lead-1",
  } as SetHandledResult,
}));

const CONTACT = "+447911123456";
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

const setThreadHandled = vi.fn(
  async (
    _contact: string,
    _handled: boolean,
    _adminId: string | null,
    _expectedMessageId: string,
  ) => state.handledResult,
);
vi.mock("@/lib/whatsapp/handled", () => ({
  setThreadHandled: (
    contact: string,
    handled: boolean,
    adminId: string | null,
    expectedMessageId: string,
  ) => setThreadHandled(contact, handled, adminId, expectedMessageId),
}));

import { POST } from "./route";

function post(body: unknown): NextRequest {
  return new Request("http://localhost/api/admin/whatsapp/handled", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

beforeEach(() => {
  state.gateOk = true;
  state.recorded = true;
  state.handledResult = { ok: true, messageId: "msg-1", leadId: "lead-1" };
  logAdminAction.mockClear();
  setThreadHandled.mockClear();
});

describe("POST /api/admin/whatsapp/handled", () => {
  it("dismisses a thread and records exactly one audit row carrying the resolved lead id", async () => {
    const res = await POST(
      post({
        contact: CONTACT,
        handled: true,
        expectedMessageId: "msg-1",
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, handled: true });
    expect(setThreadHandled).toHaveBeenCalledWith(
      CONTACT,
      true,
      PROFILE.id,
      "msg-1",
    );
    expect(logAdminAction).toHaveBeenCalledTimes(1);
    expect(logAdminAction).toHaveBeenCalledWith({
      action: "thread_handled",
      actor: PROFILE,
      subjectType: "message",
      subjectId: "msg-1",
      leadId: "lead-1",
      metadata: { handled: true },
    });
  });

  it("undoes a dismissal, passing false through to setThreadHandled and the audit row", async () => {
    const res = await POST(
      post({
        contact: CONTACT,
        handled: false,
        expectedMessageId: "msg-1",
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, handled: false });
    expect(setThreadHandled).toHaveBeenCalledWith(
      CONTACT,
      false,
      PROFILE.id,
      "msg-1",
    );
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { handled: false } }),
    );
  });

  it("passes a null resolved leadId through unchanged (an unmatched thread)", async () => {
    state.handledResult = { ok: true, messageId: "msg-1", leadId: null };
    const res = await POST(
      post({
        contact: CONTACT,
        handled: true,
        expectedMessageId: "msg-1",
      }),
    );

    expect(res.status).toBe(200);
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({ leadId: null }),
    );
  });

  it("defers to the admin gate and writes nothing when refused", async () => {
    state.gateOk = false;
    const res = await POST(
      post({ contact: CONTACT, handled: true, expectedMessageId: "msg-1" }),
    );

    expect(res.status).toBe(403);
    expect(setThreadHandled).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("rejects a missing or non-boolean handled without picking a direction", async () => {
    const missing = await POST(
      post({ contact: CONTACT, expectedMessageId: "msg-1" }),
    );
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ error: "invalid_handled" });
    expect(setThreadHandled).not.toHaveBeenCalled();

    const wrongType = await POST(
      post({ contact: CONTACT, handled: "true", expectedMessageId: "msg-1" }),
    );
    expect(wrongType.status).toBe(400);
    expect(await wrongType.json()).toEqual({ error: "invalid_handled" });
    expect(setThreadHandled).not.toHaveBeenCalled();
  });

  it("rejects a malformed contact", async () => {
    const res = await POST(
      post({
        contact: "not-a-number",
        handled: true,
        expectedMessageId: "msg-1",
      }),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_contact" });
    expect(setThreadHandled).not.toHaveBeenCalled();
  });

  it("rejects a missing expectedMessageId — it is required, not optional", async () => {
    const res = await POST(post({ contact: CONTACT, handled: true }));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "invalid_expected_message_id",
    });
    expect(setThreadHandled).not.toHaveBeenCalled();
  });

  it("rejects a non-string expectedMessageId", async () => {
    const res = await POST(
      post({ contact: CONTACT, handled: true, expectedMessageId: 123 }),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "invalid_expected_message_id",
    });
    expect(setThreadHandled).not.toHaveBeenCalled();
  });

  it("maps no_inbound to 404 and writes no audit row", async () => {
    state.handledResult = { ok: false, reason: "no_inbound" };
    const res = await POST(
      post({ contact: CONTACT, handled: true, expectedMessageId: "msg-1" }),
    );

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "no_inbound" });
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("maps stale to 409 thread_moved_on and writes no audit row — nothing happened", async () => {
    state.handledResult = { ok: false, reason: "stale" };
    const res = await POST(
      post({ contact: CONTACT, handled: true, expectedMessageId: "msg-1" }),
    );

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "thread_moved_on" });
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("maps a read failure to 502 and writes no audit row", async () => {
    state.handledResult = { ok: false, reason: "read_failed" };
    const res = await POST(
      post({ contact: CONTACT, handled: true, expectedMessageId: "msg-1" }),
    );

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "read_failed" });
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("maps a write failure to 502 and writes no audit row", async () => {
    state.handledResult = { ok: false, reason: "write_failed" };
    const res = await POST(
      post({ contact: CONTACT, handled: true, expectedMessageId: "msg-1" }),
    );

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "write_failed" });
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("still returns 200 when the audit write fails — not fail-closed, unlike a credential route", async () => {
    state.recorded = false;
    const res = await POST(
      post({ contact: CONTACT, handled: true, expectedMessageId: "msg-1" }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, handled: true });
  });
});
