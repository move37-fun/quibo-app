import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Only the ops-alert wiring is under test here (Task 12) — proving the property that
 * actually matters: an alert failure must never turn an already-successful submission
 * into a failed response. lib/ops/notify.test.ts proves the helper itself never rejects;
 * this proves the route's belt-and-braces .catch() holds even if it did.
 */
const submitCisDocuments = vi.fn(
  async (_i: unknown): Promise<{ ok: boolean; error?: string }> => ({
    ok: true,
  }),
);
const findLeadForUnexpiredToken = vi.fn(
  async (_token: string): Promise<string | null> => "lead-1",
);

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    submitCisDocuments: (i: unknown) => submitCisDocuments(i),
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
  return new Request("http://localhost/api/cis-documents/submit", {
    method: "POST",
    body,
  });
}

const pdf = () =>
  new File([new Uint8Array([1, 2, 3])], "statement.pdf", {
    type: "application/pdf",
  });

beforeEach(() => {
  submitCisDocuments.mockClear().mockResolvedValue({ ok: true });
  findLeadForUnexpiredToken.mockClear().mockResolvedValue("lead-1");
  notifyOpsDocumentsReceived.mockClear().mockResolvedValue(undefined);
});

describe("POST /api/cis-documents/submit", () => {
  it("fires the ops alert for the resolved lead after a successful submission", async () => {
    await POST(post({ token: "tok-123", consent: "true" }, [pdf()]));
    expect(notifyOpsDocumentsReceived).toHaveBeenCalledWith("lead-1", "cis");
  });

  it("still returns 201 when the ops alert rejects — a failed alert must never turn an already-successful upload into a failed response", async () => {
    notifyOpsDocumentsReceived.mockRejectedValueOnce(new Error("twilio down"));
    const res = await POST(
      post({ token: "tok-123", consent: "true" }, [pdf()]),
    );
    expect(res.status).toBe(201);
  });

  it("never fires the alert when the submission itself fails", async () => {
    submitCisDocuments.mockResolvedValueOnce({
      ok: false,
      error: "That UTR doesn't look right — it should be 10 digits.",
    });
    const res = await POST(
      post({ token: "tok-123", consent: "true" }, [pdf()]),
    );
    expect(res.status).toBe(400);
    expect(notifyOpsDocumentsReceived).not.toHaveBeenCalled();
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
