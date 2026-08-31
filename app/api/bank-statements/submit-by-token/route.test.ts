import { beforeEach, describe, expect, it, vi } from "vitest";

const submitStatementsByToken = vi.fn(async (_i: unknown) => ({
  ok: true,
  id: "bsu_1",
}));
// The session door, mocked only so a test can prove this route never calls it.
const submitStatements = vi.fn(async (_i: unknown) => ({ ok: true, id: "no" }));

vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({
    submitStatements: (i: unknown) => submitStatements(i),
    submitStatementsByToken: (i: unknown) => submitStatementsByToken(i),
  }),
}));

// Used to resolve the leadId the ops alert is fired for, since SubmitStatementsResult
// carries only the batch id.
const findLeadForUnexpiredToken = vi.fn(
  async (_token: string): Promise<string | null> => "lead-1",
);
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findLeadForUnexpiredToken: (token: string) =>
      findLeadForUnexpiredToken(token),
  }),
}));

const notifyOpsDocumentsReceived = vi.fn(
  async (_leadId: string, _kind: string) => undefined,
);
vi.mock("@/lib/ops/notify", () => ({
  notifyOpsDocumentsReceived: (leadId: string, kind: string) =>
    notifyOpsDocumentsReceived(leadId, kind),
}));

import { POST } from "./route";

function post(fields: Record<string, string>, files: File[] = []): Request {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  for (const f of files) body.append("files", f);
  return new Request("http://localhost/api/bank-statements/submit-by-token", {
    method: "POST",
    body,
  });
}

const pdf = () =>
  new File([new Uint8Array([1, 2, 3])], "statement.pdf", {
    type: "application/pdf",
  });

beforeEach(() => {
  submitStatementsByToken.mockClear();
  submitStatements.mockClear();
  findLeadForUnexpiredToken.mockClear().mockResolvedValue("lead-1");
  notifyOpsDocumentsReceived.mockClear().mockResolvedValue(undefined);
});

describe("POST /api/bank-statements/submit-by-token", () => {
  it("passes the token through and returns 201 on success", async () => {
    const res = await POST(
      post({ token: "tok-123", consent: "true" }, [pdf()]),
    );
    expect(res.status).toBe(201);
    const arg = submitStatementsByToken.mock.calls[0]?.[0] as {
      token: string;
    };
    expect(arg.token).toBe("tok-123");
  });

  it("NEVER forwards a lead id, even when the body supplies one", async () => {
    // The property this route exists to hold. The token is the ownership proof and
    // resolves server-side; honouring a client-supplied lead id would turn an
    // unguessable-secret binding into whatever the caller typed.
    await POST(
      post(
        { token: "tok-123", leadId: "someone-elses-lead", consent: "true" },
        [pdf()],
      ),
    );
    const arg = submitStatementsByToken.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(arg).not.toHaveProperty("leadId");
    expect(Object.values(arg)).not.toContain("someone-elses-lead");
  });

  it("never reaches the session door", async () => {
    await POST(post({ token: "tok-123", consent: "true" }, [pdf()]));
    expect(submitStatements).not.toHaveBeenCalled();
  });

  it("400s with no token, without touching the store", async () => {
    const res = await POST(post({ consent: "true" }, [pdf()]));
    expect(res.status).toBe(400);
    expect(submitStatementsByToken).not.toHaveBeenCalled();
  });

  it("server-stamps consentAt rather than reading it from the client", async () => {
    await POST(
      post(
        {
          token: "tok-123",
          consent: "true",
          // A client trying to backdate its own consent record.
          consentAt: "1999-01-01T00:00:00.000Z",
        },
        [pdf()],
      ),
    );
    const arg = submitStatementsByToken.mock.calls[0]?.[0] as {
      consentAt: string;
    };
    expect(arg.consentAt).not.toBe("1999-01-01T00:00:00.000Z");
    expect(Number.isNaN(Date.parse(arg.consentAt))).toBe(false);
  });

  it("passes consent:false straight through for the store to refuse", async () => {
    // The route does not short-circuit consent — the store is the authority, so the
    // rule lives in one place rather than two that could disagree.
    await POST(post({ token: "tok-123", consent: "false" }, [pdf()]));
    const arg = submitStatementsByToken.mock.calls[0]?.[0] as {
      consent: boolean;
    };
    expect(arg.consent).toBe(false);
  });

  it("400s on a rejected file before reading any bytes", async () => {
    const exe = new File([new Uint8Array([1])], "virus.exe", {
      type: "application/x-msdownload",
    });
    const res = await POST(post({ token: "tok-123", consent: "true" }, [exe]));
    expect(res.status).toBe(400);
    expect(submitStatementsByToken).not.toHaveBeenCalled();
  });

  it("fires the ops alert for the resolved lead after a successful submission", async () => {
    await POST(post({ token: "tok-123", consent: "true" }, [pdf()]));
    expect(notifyOpsDocumentsReceived).toHaveBeenCalledWith("lead-1", "bank");
  });

  it("still returns 201 when the ops alert rejects — a failed alert must never turn an already-successful upload into a failed response", async () => {
    notifyOpsDocumentsReceived.mockRejectedValueOnce(new Error("twilio down"));
    const res = await POST(
      post({ token: "tok-123", consent: "true" }, [pdf()]),
    );
    expect(res.status).toBe(201);
  });

  it("still returns 201, and never fires the alert, when the lead lookup comes back null", async () => {
    // e.g. the token was revoked in the narrow window between the submission
    // succeeding and this lookup running. The `if (leadId)` guard in the route must
    // hold even though the submission itself already succeeded.
    findLeadForUnexpiredToken.mockResolvedValueOnce(null);
    const res = await POST(
      post({ token: "tok-123", consent: "true" }, [pdf()]),
    );
    expect(res.status).toBe(201);
    expect(notifyOpsDocumentsReceived).not.toHaveBeenCalled();
  });
});
