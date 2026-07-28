import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Three collaborators are mocked — the gate, the audit writer, and the minting function
 * (which needs a service-role Supabase client). What's left under test is the route's own
 * ordering and its fail-closed contract, which is the part with a security argument
 * behind it.
 */
const state = vi.hoisted(() => ({
  gateOk: true,
  recorded: true,
  mint: {
    ok: true,
    link: "https://quibo.co.uk/auth/callback?token_hash=abc&type=magiclink",
    email: "aaron@example.com",
    role: "admin",
  } as
    | { ok: true; link: string; email: string; role: string }
    | { ok: false; error: string; reason?: "not_found" },
}));

const FORBIDDEN = { status: 403 } as const;
const PROFILE = { id: "u-1", email: "gabriel@move37.fun", role: "admin" };
const TARGET = "11111111-2222-3333-4444-555555555555";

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

const createLoginLink = vi.fn(async (_id: string) => state.mint);
vi.mock("@/lib/admin/admins", () => ({
  createLoginLink: (id: string) => createLoginLink(id),
}));

import { POST } from "./route";

function post(body: unknown): NextRequest {
  // The handler only calls request.json(); a plain Request is sufficient.
  return new Request("http://localhost/api/admin/login-link", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

beforeEach(() => {
  state.gateOk = true;
  state.recorded = true;
  state.mint = {
    ok: true,
    link: "https://quibo.co.uk/auth/callback?token_hash=abc&type=magiclink",
    email: "aaron@example.com",
    role: "admin",
  };
  logAdminAction.mockClear();
  createLoginLink.mockClear();
});

describe("POST /api/admin/login-link", () => {
  it("returns the link and records it against the acting admin", async () => {
    const res = await POST(post({ id: TARGET }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      link: "https://quibo.co.uk/auth/callback?token_hash=abc&type=magiclink",
      email: "aaron@example.com",
    });
    expect(createLoginLink).toHaveBeenCalledWith(TARGET);
    expect(logAdminAction).toHaveBeenCalledTimes(1);
    expect(logAdminAction).toHaveBeenCalledWith({
      action: "login_link_generated",
      actor: PROFILE,
      subjectType: "profile",
      subjectId: TARGET,
      metadata: { role: "admin" },
    });
  });

  it("never puts the credential in the audit metadata", async () => {
    // The credential rule in lib/admin/audit.ts: a trail holding a live sign-in link is a
    // way in, not a record of one. Asserted separately because it is the kind of thing a
    // well-meaning "log more detail" edit would quietly break.
    await POST(post({ id: TARGET }));

    const entry = logAdminAction.mock.calls[0]?.[0] as { metadata: unknown };
    const serialised = JSON.stringify(entry.metadata);
    expect(serialised).not.toContain("token_hash");
    expect(serialised).not.toContain("abc");
    expect(serialised).not.toContain("aaron@example.com");
  });

  it("withholds the link when the audit row could not be written", async () => {
    // The fail-closed contract, and the assertion that pins it: a 503 with no link in the
    // body, not a link with a missing row.
    state.recorded = false;
    const res = await POST(post({ id: TARGET }));

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({ error: "audit_unavailable" });
    expect(JSON.stringify(body)).not.toContain("token_hash");
  });

  it("rejects an id that isn't a uuid without minting anything", async () => {
    const res = await POST(post({ id: "not-a-uuid" }));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "bad_request" });
    expect(createLoginLink).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("rejects a body that isn't JSON at all", async () => {
    const res = await POST(
      new Request("http://localhost/api/admin/login-link", {
        method: "POST",
        body: "not json",
      }) as unknown as NextRequest,
    );

    expect(res.status).toBe(400);
    expect(createLoginLink).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("404s an unknown profile and logs nothing", async () => {
    state.mint = {
      ok: false,
      error: "No matching profile.",
      reason: "not_found",
    };
    const res = await POST(post({ id: TARGET }));

    expect(res.status).toBe(404);
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("400s other minting failures", async () => {
    state.mint = { ok: false, error: "Login links aren't configured." };
    const res = await POST(post({ id: TARGET }));

    expect(res.status).toBe(400);
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("defers to the admin gate and mints nothing when refused", async () => {
    state.gateOk = false;
    const res = await POST(post({ id: TARGET }));

    expect(res.status).toBe(403);
    expect(createLoginLink).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
  });
});
