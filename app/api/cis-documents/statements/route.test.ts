import { beforeEach, describe, expect, it, vi } from "vitest";

const h = {
  recordStatements: vi.fn(),
  notify: vi.fn(),
};

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ recordStatements: h.recordStatements }),
}));

vi.mock("@/lib/ops/notify", () => ({
  notifyOpsDocumentsReceived: (leadId: string, kind: string) =>
    h.notify(leadId, kind),
}));

const { POST } = await import("./route");

/** A multipart request with the given fields; `files` may repeat. */
function req(fields: Record<string, string>, files: File[] = []): Request {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  for (const f of files) body.append("files", f);
  return new Request("http://localhost/api/cis-documents/statements", {
    method: "POST",
    body,
  });
}

const pdf = () =>
  new File([new Uint8Array([1, 2, 3])], "cis-april.pdf", {
    type: "application/pdf",
  });

const valid = { leadId: "lead-1", sessionId: "sid-1", consent: "true" };

beforeEach(() => {
  h.recordStatements.mockReset().mockResolvedValue({ ok: true });
  h.notify.mockReset().mockResolvedValue(undefined);
});

describe("POST /api/cis-documents/statements", () => {
  it("stores a batch and returns 201", async () => {
    const res = await POST(req(valid, [pdf()]));
    expect(res.status).toBe(201);
    expect(h.recordStatements).toHaveBeenCalledTimes(1);
  });

  it("refuses a missing session id without reaching the store", async () => {
    const res = await POST(
      req({ leadId: "lead-1", sessionId: "", consent: "true" }, [pdf()]),
    );
    expect(res.status).toBe(400);
    expect(h.recordStatements).not.toHaveBeenCalled();
  });

  it("refuses an empty file set without reaching the store", async () => {
    const res = await POST(req(valid, []));
    expect(res.status).toBe(400);
    expect(h.recordStatements).not.toHaveBeenCalled();
  });

  it("server-stamps consentAt rather than reading it from the client", async () => {
    await POST(
      req({ ...valid, consentAt: "1999-01-01T00:00:00.000Z" }, [pdf()]),
    );
    const arg = h.recordStatements.mock.calls[0][0];
    expect(arg.consentAt).not.toBe("1999-01-01T00:00:00.000Z");
    expect(Number.isNaN(Date.parse(arg.consentAt))).toBe(false);
  });

  it("passes NO identity field to the store, even when the client sends one", async () => {
    // The client cannot opt this step into collecting PII.
    await POST(req({ ...valid, utr: "1234567890", ni: "QQ123456C" }, [pdf()]));
    const arg = h.recordStatements.mock.calls[0][0];
    expect("utr" in arg).toBe(false);
    expect("ni" in arg).toBe(false);
  });

  it("tells ops the CIS documents arrived", async () => {
    await POST(req(valid, [pdf()]));
    expect(h.notify).toHaveBeenCalledWith("lead-1", "cis");
  });

  it("does not tell ops anything when the store refused", async () => {
    h.recordStatements.mockResolvedValue({ ok: false, error: "nope" });
    const res = await POST(req(valid, [pdf()]));
    expect(res.status).toBe(400);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("still returns 201 when the ops alert rejects — a failed alert must never turn an already-successful upload into a failed response", async () => {
    h.notify.mockRejectedValueOnce(new Error("twilio down"));
    const res = await POST(req(valid, [pdf()]));
    expect(res.status).toBe(201);
  });

  it("refuses an unticked consent box WITHOUT reading any file bytes, and reaches neither the store nor ops", async () => {
    const res = await POST(req({ ...valid, consent: "false" }, [pdf()]));
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.error).toBe(
      "Please tick the box so we can store and check your statements.",
    );
    expect(h.recordStatements).not.toHaveBeenCalled();
    expect(h.notify).not.toHaveBeenCalled();
  });
});
