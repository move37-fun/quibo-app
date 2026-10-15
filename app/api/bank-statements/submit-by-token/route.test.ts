const paymentState = vi.hoisted(() => ({ paid: false }));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    successfulPaymentForLead: async () =>
      paymentState.paid ? { id: "paid" } : null,
  }),
}));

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

import { POST } from "./route";

function post(
  fields: Record<string, string>,
  files: File[] = [],
  cardFiles: File[] = [],
): Request {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  for (const f of files) body.append("files", f);
  for (const f of cardFiles) body.append("cardFiles", f);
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
  paymentState.paid = false;
  submitStatementsByToken.mockClear();
  submitStatements.mockClear();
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

  /**
   * ⚠️ THIS DOOR TOOK BANK FILES ONLY UNTIL 10 Sep 2026. The journey now sends every
   * captured subbie here, retiring the calculator's session door for the web path —
   * and that session door was the ONLY surface accepting credit-card statements. So
   * without these, "upload all your documents" would be false.
   */
  describe("credit-card statements", () => {
    const card = () =>
      new File([new Uint8Array([4, 5, 6])], "card-march.pdf", {
        type: "application/pdf",
      });

    it("stores card files tagged credit_card, alongside the bank ones", async () => {
      const res = await POST(
        post({ token: "tok-123", consent: "true" }, [pdf()], [card()]),
      );

      expect(res.status).toBe(201);
      const arg = submitStatementsByToken.mock.calls[0]?.[0] as {
        files: { name: string; sourceType: string }[];
      };
      expect(arg.files).toHaveLength(2);
      expect(
        arg.files.find((f) => f.name === "card-march.pdf")?.sourceType,
      ).toBe("credit_card");
      expect(
        arg.files.find((f) => f.name === "statement.pdf")?.sourceType,
      ).toBe("bank");
    });

    it("accepts a card-only submission", async () => {
      // Rich, 2026-09-04: "also/instead". A card statement stands alone, so the
      // emptiness check must span BOTH fields rather than requiring `files`.
      const res = await POST(
        post({ token: "tok-123", consent: "true" }, [], [card()]),
      );

      expect(res.status).toBe(201);
    });

    it("still refuses a submission with neither zone filled", async () => {
      const res = await POST(post({ token: "tok-123", consent: "true" }));

      expect(res.status).toBe(400);
      expect(submitStatementsByToken).not.toHaveBeenCalled();
    });

    it("rejects a bad card file the same way it rejects a bad bank file", async () => {
      const exe = new File([new Uint8Array([1])], "virus.exe", {
        type: "application/x-msdownload",
      });
      const res = await POST(
        post({ token: "tok-123", consent: "true" }, [pdf()], [exe]),
      );

      expect(res.status).toBe(400);
      expect(submitStatementsByToken).not.toHaveBeenCalled();
    });
  });
});

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findLeadForUnexpiredToken: async () => "owned-lead",
  }),
}));

it("rejects a paid upload before handing files to the store", async () => {
  paymentState.paid = true;
  const response = await POST(
    post({ token: "tok-123", consent: "true" }, [pdf()]),
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: "contact_support" });
  expect(submitStatementsByToken).not.toHaveBeenCalled();
});
