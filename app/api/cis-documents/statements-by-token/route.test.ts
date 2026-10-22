const paymentState = vi.hoisted(() => ({ paid: false }));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    successfulPaymentForLead: async () =>
      paymentState.paid ? { id: "paid" } : null,
  }),
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

const recordStatementsByToken = vi.fn(async (_i: unknown) => ({
  ok: true,
  leadId: "lead-from-token",
}));
// The session door, mocked only so a test can prove this route never reaches it.
const recordStatements = vi.fn(async (_i: unknown) => ({ ok: true }));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findLeadForUnexpiredToken: async () => "owned-lead",
    recordStatements: (i: unknown) => recordStatements(i),
    recordStatementsByToken: (i: unknown) => recordStatementsByToken(i),
  }),
}));

import { POST } from "./route";

function post(fields: Record<string, string>, files: File[] = []): Request {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  for (const f of files) body.append("files", f);
  return new Request("http://localhost/api/cis-documents/statements-by-token", {
    method: "POST",
    body,
  });
}

const pdf = () =>
  new File([new Uint8Array([1, 2, 3])], "cis-01.pdf", {
    type: "application/pdf",
  });

beforeEach(() => {
  paymentState.paid = false;
  recordStatementsByToken.mockClear();
  recordStatements.mockClear();
  recordStatementsByToken.mockResolvedValue({
    ok: true,
    leadId: "lead-from-token",
  });
});

/**
 * The files-only CIS door for a subbie proved by their upload token.
 *
 * ⚠️ Exists because the tokenised page stopped leading with the identity-bearing form:
 * identity moved to prepare-return, after payment, so CIS statements need a way in that
 * asks nothing about who you are.
 */
describe("POST /api/cis-documents/statements-by-token", () => {
  it("passes the token through and returns 201", async () => {
    const res = await POST(
      post({ token: "tok-123", consent: "true" }, [pdf()]),
    );

    expect(res.status).toBe(201);
    const arg = recordStatementsByToken.mock.calls[0]?.[0] as {
      token: string;
      files: { name: string }[];
    };
    expect(arg.token).toBe("tok-123");
    expect(arg.files).toHaveLength(1);
  });

  it("never reaches the session door", async () => {
    await POST(post({ token: "tok-123", consent: "true" }, [pdf()]));

    expect(recordStatements).not.toHaveBeenCalled();
  });

  it("⛔ ignores a client-supplied leadId entirely", async () => {
    // The rule that keeps this from becoming a case-enumeration door: the token is the
    // ownership proof and resolves server-side. An id in the body is not merely
    // overridden — it is never read.
    await POST(
      post({ token: "tok-123", consent: "true", leadId: "attacker-chosen" }, [
        pdf(),
      ]),
    );

    const arg = recordStatementsByToken.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(arg).not.toHaveProperty("leadId");
  });

  it("collects no identity fields, even when posted", async () => {
    // Data minimisation means the server DECLINES the field, not merely stops asking.
    await POST(
      post(
        {
          token: "tok-123",
          consent: "true",
          utr: "9174023865",
          ni: "QQ123456C",
        },
        [pdf()],
      ),
    );

    const arg = recordStatementsByToken.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(arg).not.toHaveProperty("utr");
    expect(arg).not.toHaveProperty("ni");
  });

  it("refuses an empty token", async () => {
    const res = await POST(post({ token: "", consent: "true" }, [pdf()]));

    expect(res.status).toBe(400);
    expect(recordStatementsByToken).not.toHaveBeenCalled();
  });

  it("refuses without consent, before reading any bytes", async () => {
    const res = await POST(
      post({ token: "tok-123", consent: "false" }, [pdf()]),
    );

    expect(res.status).toBe(400);
    expect(recordStatementsByToken).not.toHaveBeenCalled();
  });

  it("400s on a rejected file before reading any bytes", async () => {
    const exe = new File([new Uint8Array([1])], "virus.exe", {
      type: "application/x-msdownload",
    });

    const res = await POST(post({ token: "tok-123", consent: "true" }, [exe]));

    expect(res.status).toBe(400);
    expect(recordStatementsByToken).not.toHaveBeenCalled();
  });

  it("400s when the write failed", async () => {
    recordStatementsByToken.mockResolvedValue({
      ok: false,
      error: "This link has expired. Ask Quibo for a fresh one.",
    } as never);

    const res = await POST(
      post({ token: "tok-123", consent: "true" }, [pdf()]),
    );

    expect(res.status).toBe(400);
  });
});

it("rejects a paid upload before handing files to the store", async () => {
  paymentState.paid = true;
  const response = await POST(
    post({ token: "tok-123", consent: "true" }, [pdf()]),
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: "contact_support" });
  expect(recordStatementsByToken).not.toHaveBeenCalled();
});
