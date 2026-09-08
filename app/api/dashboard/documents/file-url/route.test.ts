import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A customer reading their OWN private documents. Two things are being proved:
 *
 *  1. the ownership rule — a lead id in the body is a claim, re-checked against the
 *     session's verified email, and a group belonging to another case is refused even
 *     when paired with a lead id this session does own; and
 *  2. fail-closed audit — the signed URL is withheld when the trail cannot record the
 *     disclosure, matching POST /api/admin/file-url.
 *
 * Every refusal must be an indistinguishable 404, or the route becomes an enumeration
 * oracle for lead and batch ids.
 */

const flags = vi.hoisted(() => ({ customerDashboardEnabled: true }));
vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return flags.customerDashboardEnabled;
  },
}));

const state = vi.hoisted(() => ({
  profile: { id: "profile-1", email: "subbie@example.com", role: "user" } as {
    id: string;
    email: string | null;
    role: string;
  } | null,
  mfaRefuses: false,
  /** What the session's email actually owns. */
  cases: [{ leadId: "lead-1" }] as { leadId: string }[],
  /** getBatch's answer, including whose lead the batch belongs to. */
  batch: {
    id: "batch-1",
    leadId: "lead-1",
    files: [{ path: "lead-1/batch-1/a.pdf" }],
  } as { id: string; leadId: string | null; files: { path: string }[] } | null,
  /** cis_documents row for the CIS branch. */
  cisRow: {
    lead_id: "lead-1",
    upload_token: "tok-1",
    submitted_at: "2026-08-01T10:00:00Z",
  } as Record<string, unknown> | null,
  cisFiles: [{ name: "cis.pdf", path: "lead-1/tok-1/cis.pdf" }] as {
    name: string;
    path: string;
  }[],
  signedUrl: "https://signed.example/a.pdf" as string | null,
  auditRecorded: true,
}));

const auditCalls = vi.hoisted(() => ({
  entries: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: async () => {
    if (!state.profile) return { status: "signed-out" };
    if (state.mfaRefuses) {
      const { NextResponse } = await import("next/server");
      return {
        status: "mfa-required",
        response: NextResponse.json({ error: "mfa_required" }, { status: 403 }),
      };
    }
    return { status: "ok", profile: state.profile };
  },
}));

vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () => state.cases,
}));

vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({ getBatch: async () => state.batch }),
}));

vi.mock("@/lib/admin/files", () => ({
  createSignedUrl: async () => state.signedUrl,
  listCisFiles: async () => state.cisFiles,
}));

vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: async (entry: Record<string, unknown>) => {
    auditCalls.entries.push(entry);
    return state.auditRecorded;
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: state.cisRow, error: null }),
        }),
      }),
    }),
  }),
}));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(
    new Request("https://quibo.co.uk/api/dashboard/documents/file-url", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

const validStatement = {
  leadId: "lead-1",
  kind: "statement",
  groupId: "batch-1",
  index: 0,
};

beforeEach(() => {
  flags.customerDashboardEnabled = true;
  state.profile = {
    id: "profile-1",
    email: "subbie@example.com",
    role: "user",
  };
  state.mfaRefuses = false;
  state.cases = [{ leadId: "lead-1" }];
  state.batch = {
    id: "batch-1",
    leadId: "lead-1",
    files: [{ path: "lead-1/batch-1/a.pdf" }],
  };
  state.cisRow = {
    lead_id: "lead-1",
    upload_token: "tok-1",
    submitted_at: "2026-08-01T10:00:00Z",
    statements_received_at: null,
  };
  state.cisFiles = [{ name: "cis.pdf", path: "lead-1/tok-1/cis.pdf" }];
  state.signedUrl = "https://signed.example/a.pdf";
  state.auditRecorded = true;
  auditCalls.entries = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/dashboard/documents/file-url", () => {
  it("mints a signed URL for the caller's own statement", async () => {
    const res = await post(validStatement);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      url: "https://signed.example/a.pdf",
    });
  });

  it("audits the disclosure against the CUSTOMER, marked as the dashboard", async () => {
    await post(validStatement);

    const entry = auditCalls.entries.at(-1);
    expect(entry).toMatchObject({
      action: "file_opened",
      subjectType: "file",
      subjectId: "bank-statements/lead-1/batch-1/a.pdf",
      leadId: "lead-1",
    });
    // The actor is the customer, and `via` is what stops the admin trail reading a
    // subbie opening their own statement as staff access.
    expect((entry?.actor as { email?: string })?.email).toBe(
      "subbie@example.com",
    );
    expect(entry?.metadata).toMatchObject({ via: "customer_dashboard" });
  });

  it("WITHHOLDS the URL when the audit row cannot be written", async () => {
    state.auditRecorded = false;

    const res = await post(validStatement);

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      ok: false,
      error: "audit_unavailable",
    });
  });

  it("404s a lead id the session does not own", async () => {
    const res = await post({ ...validStatement, leadId: "lead-someone-else" });

    expect(res.status).toBe(404);
    // 404 and not 403: a 403 would confirm the id names a real case.
    expect(await res.json()).toEqual({ ok: false, error: "Not found." });
  });

  it("404s a batch belonging to ANOTHER case, even with an owned lead id", async () => {
    // The shape the ownership check alone cannot see: a real batch id from someone
    // else's case, paired with this session's own lead id.
    state.batch = {
      id: "batch-1",
      leadId: "lead-2",
      files: [{ path: "lead-2/batch-1/a.pdf" }],
    };

    const res = await post(validStatement);

    expect(res.status).toBe(404);
    // Nothing was disclosed, so nothing may be minted.
    expect(auditCalls.entries).toHaveLength(0);
  });

  it("404s an index past the end of the batch", async () => {
    const res = await post({ ...validStatement, index: 7 });
    expect(res.status).toBe(404);
  });

  it("rejects a non-integer index rather than coercing it", async () => {
    for (const index of ["0", 1.5, -1, null]) {
      const res = await post({ ...validStatement, index });
      expect(res.status).toBe(400);
    }
  });

  it("serves a CIS file, resolving the token server-side", async () => {
    const res = await post({
      leadId: "lead-1",
      kind: "cis",
      groupId: "cis-1",
      index: 0,
    });

    expect(res.status).toBe(200);
    const entry = auditCalls.entries.at(-1);
    expect(entry).toMatchObject({
      subjectId: "cis-statements/lead-1/tok-1/cis.pdf",
    });
    // The upload token IS the WhatsApp upload link — it must never appear in a
    // response body.
    expect(JSON.stringify(await res.json())).not.toContain("tok-1");
  });

  it("serves a files-only CIS batch, where the token was never claimed", async () => {
    // The in-calculator door stamps `statements_received_at` and leaves
    // `submitted_at` NULL. Gate this route on `submitted_at` alone and every
    // download of a page-4 upload 404s while the dashboard still lists the files.
    state.cisRow = {
      lead_id: "lead-1",
      upload_token: "tok-1",
      submitted_at: null,
      statements_received_at: "2026-09-07T10:00:00Z",
    };

    const res = await post({
      leadId: "lead-1",
      kind: "cis",
      groupId: "cis-1",
      index: 0,
    });

    expect(res.status).toBe(200);
  });

  it("404s a CIS row where NEITHER arrival marker is set", async () => {
    // A minted-but-unused link: the row exists, no document ever arrived on it.
    state.cisRow = {
      lead_id: "lead-1",
      upload_token: "tok-1",
      submitted_at: null,
      statements_received_at: null,
    };

    const res = await post({
      leadId: "lead-1",
      kind: "cis",
      groupId: "cis-1",
      index: 0,
    });

    expect(res.status).toBe(404);
  });

  it("404s a CIS row belonging to another case", async () => {
    state.cisRow = {
      lead_id: "lead-2",
      upload_token: "tok-1",
      submitted_at: "2026-08-01T10:00:00Z",
    };

    const res = await post({
      leadId: "lead-1",
      kind: "cis",
      groupId: "cis-1",
      index: 0,
    });

    expect(res.status).toBe(404);
  });

  it("rejects an unknown kind", async () => {
    const res = await post({ ...validStatement, kind: "payslip" });
    expect(res.status).toBe(400);
  });

  it("404s when the customer dashboard is dark", async () => {
    flags.customerDashboardEnabled = false;
    const res = await post(validStatement);
    expect(res.status).toBe(404);
  });

  it("401s a signed-out caller", async () => {
    state.profile = null;
    const res = await post(validStatement);
    expect(res.status).toBe(401);
  });

  it("403s when a second factor is required but not presented", async () => {
    state.mfaRefuses = true;
    const res = await post(validStatement);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "mfa_required" });
  });

  it("records a FAILED attempt when the URL could not be minted", async () => {
    state.signedUrl = null;

    const res = await post(validStatement);

    expect(res.status).toBe(404);
    expect(auditCalls.entries.at(-1)).toMatchObject({
      action: "file_opened",
      outcome: "failed",
    });
  });
});
