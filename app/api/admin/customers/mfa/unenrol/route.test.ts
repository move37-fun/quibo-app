import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The recovery route, and the one property that matters most: it is FAIL-CLOSED
 * on the audit row.
 *
 * This route is an MFA bypass — afterwards an emailed magic link on its own
 * re-opens the customer's claim — so an untraced one must not exist. The order
 * is therefore log → delete, which INVERTS login-link's mint → log: that route
 * can re-mint a withheld link for free, whereas this deletion cannot be undone
 * (the customer has to re-enrol). A row describing a removal that was then
 * blocked is recoverable confusion; a removal with no row is the untraceable
 * bypass the policy exists to prevent.
 */

const state = vi.hoisted(() => ({
  adminOk: true,
  auditOk: true,
  deleteError: null as { message: string } | null,
  deleted: null as { id: string; userId: string } | null,
  logged: null as {
    action: string;
    subjectId?: string | null;
    metadata?: Record<string, unknown> | null;
  } | null,
}));

vi.mock("@/lib/admin/api-guard", async () => {
  const { NextResponse } = await import("next/server");
  return {
    requireAdminApi: async () =>
      state.adminOk
        ? {
            ok: true,
            session: {
              userId: "admin-1",
              profile: {
                id: "admin-1",
                email: "staff@quibo.co.uk",
                role: "admin",
                display_name: null,
                avatar_url: null,
              },
            },
          }
        : {
            ok: false,
            response: NextResponse.json(
              { error: "forbidden" },
              { status: 403 },
            ),
          },
  };
});

vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: async (entry: {
    action: string;
    subjectId?: string | null;
    metadata?: Record<string, unknown> | null;
  }) => {
    state.logged = entry;
    return state.auditOk;
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    auth: {
      admin: {
        mfa: {
          deleteFactor: async (args: { id: string; userId: string }) => {
            state.deleted = args;
            return { data: null, error: state.deleteError };
          },
        },
      },
    },
  }),
}));

import { POST } from "./route";

const USER_ID = "11111111-1111-1111-1111-111111111111";
const FACTOR_ID = "22222222-2222-2222-2222-222222222222";

function post(body: unknown): Request {
  return new Request("https://quibo.co.uk/api/admin/customers/mfa/unenrol", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  state.adminOk = true;
  state.auditOk = true;
  state.deleteError = null;
  state.deleted = null;
  state.logged = null;
});

describe("POST /api/admin/customers/mfa/unenrol", () => {
  it("refuses a non-admin before touching the factor", async () => {
    state.adminOk = false;
    const res = await POST(post({ userId: USER_ID, factorId: FACTOR_ID }));
    expect(res.status).toBe(403);
    expect(state.deleted).toBeNull();
    expect(state.logged).toBeNull();
  });

  // A non-uuid would fail the audit insert with 22P02 and lose the row
  // silently, so guard before doing any work — as login-link does.
  it("400s a malformed id rather than losing the audit row", async () => {
    const res = await POST(post({ userId: "not-a-uuid", factorId: FACTOR_ID }));
    expect(res.status).toBe(400);
    expect(state.deleted).toBeNull();
    expect(state.logged).toBeNull();
  });

  it("400s a missing factor id too", async () => {
    const res = await POST(post({ userId: USER_ID }));
    expect(res.status).toBe(400);
    expect(state.deleted).toBeNull();
  });

  it("400s a body that isn't JSON at all", async () => {
    const res = await POST(
      new Request("https://quibo.co.uk/api/admin/customers/mfa/unenrol", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "not json",
      }),
    );
    expect(res.status).toBe(400);
    expect(state.deleted).toBeNull();
  });

  it("clears the factor and records which admin vouched for it", async () => {
    const res = await POST(post({ userId: USER_ID, factorId: FACTOR_ID }));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ removed: true });
    expect(state.deleted).toEqual({ id: FACTOR_ID, userId: USER_ID });
    expect(state.logged?.action).toBe("customer_mfa_unenrolled");
    expect(state.logged?.subjectId).toBe(USER_ID);
  });

  // The metadata PII rule: the factor id identifies WHAT was removed; the
  // customer's email is already on their profile row and is not copied here.
  it("records the factor id and no contact details", async () => {
    await POST(post({ userId: USER_ID, factorId: FACTOR_ID }));
    expect(state.logged?.metadata).toEqual({ factorId: FACTOR_ID });
  });

  it("withholds the unenrolment when the audit row cannot be written", async () => {
    state.auditOk = false;
    const res = await POST(post({ userId: USER_ID, factorId: FACTOR_ID }));
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({ error: "audit_unavailable" });
    // The whole point: nothing was deleted.
    expect(state.deleted).toBeNull();
  });

  it("404s when Supabase does not know that factor", async () => {
    state.deleteError = { message: "Factor not found" };
    const res = await POST(post({ userId: USER_ID, factorId: FACTOR_ID }));
    expect(res.status).toBe(404);
  });
});
