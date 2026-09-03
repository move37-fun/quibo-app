import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * First tests for the inbound Twilio webhook. The invariants they pin:
 *
 *  1. A STOP is HONOURED — the permission is written and the sender is told. Nothing else
 *     in the system does this: no Messaging Service is configured, so Twilio intercepts
 *     no opt-out on our behalf.
 *  2. The message is recorded BEFORE any of that, so a STOP is visible in the thread even
 *     when a later step fails.
 *  3. Scope is WhatsApp only. An SMS "STOP" must not silently withdraw WhatsApp — the
 *     column governs one channel and the consent statement covers the others.
 *  4. A failed permission write returns 500 so Twilio retries; a failed acknowledgement
 *     does NOT, because retrying would message someone twice after they asked us to stop.
 */

const state = vi.hoisted(() => ({
  signatureValid: true,
  upsertError: null as { message: string } | null,
  applied: {
    changedLeadIds: [] as string[],
    writeFailed: false,
  },
  sendResult: {
    ok: true,
    sid: "SMack",
    status: "queued",
    body: undefined as string | undefined,
  },
  /** Every whatsapp_messages upsert/insert, in order. */
  messageWrites: [] as {
    op: "upsert" | "insert";
    row: Record<string, unknown>;
  }[],
  applyCalls: [] as { keyword: string; contact: string; sid: string | null }[],
  sendCalls: [] as { to: string; body: string }[],
}));

vi.mock("@/lib/env", () => ({
  readEnv: (name: string) =>
    name === "TWILIO_AUTH_TOKEN"
      ? "token"
      : name === "BASE_URL"
        ? "https://quibo.co.uk"
        : undefined,
}));

vi.mock("@/lib/whatsapp/incoming", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/whatsapp/incoming")>();
  return {
    ...actual,
    // The signature maths has its own unit tests; here it is a switch, so the routing
    // behaviour can be exercised without hand-computing HMACs.
    validateTwilioSignature: async () => state.signatureValid,
  };
});

vi.mock("@/lib/admin/data", () => ({
  getAdminSupabase: () => ({
    from: (table: string) => {
      if (table === "leads") {
        return {
          select: () => ({
            // biome-ignore lint/suspicious/noThenProperty: mimics Supabase's thenable query builder.
            then: (resolve: (v: unknown) => unknown) =>
              resolve({
                data: [
                  {
                    id: "lead-1",
                    mobile: "+447911123456",
                  },
                ],
                error: null,
              }),
          }),
        };
      }
      return {
        upsert: async (row: Record<string, unknown>) => {
          state.messageWrites.push({ op: "upsert", row });
          return { error: state.upsertError };
        },
        insert: async (row: Record<string, unknown>) => {
          state.messageWrites.push({ op: "insert", row });
          return { error: null };
        },
      };
    },
  }),
}));

vi.mock("@/lib/whatsapp/apply-opt-out", () => ({
  applyOptOutKeyword: async (
    _client: unknown,
    keyword: string,
    contact: string,
    sid: string | null,
  ) => {
    state.applyCalls.push({ keyword, contact, sid });
    return state.applied;
  },
}));

vi.mock("@/lib/whatsapp/send", () => ({
  sendWhatsAppMessage: async (to: string, body: string) => {
    state.sendCalls.push({ to, body });
    return state.sendResult;
  },
  senderE164: () => "+447728327316",
}));

import { POST } from "./route";

function request(params: Record<string, string>): Request {
  return new Request("https://quibo.co.uk/api/twilio/incoming", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-twilio-signature": "sig",
    },
    body: new URLSearchParams(params).toString(),
  });
}

const WHATSAPP_STOP = {
  MessageSid: "SM1",
  From: "whatsapp:+447911123456",
  To: "whatsapp:+447728327316",
  Body: "STOP",
};

beforeEach(() => {
  state.signatureValid = true;
  state.upsertError = null;
  state.applied = { changedLeadIds: ["lead-1"], writeFailed: false };
  state.sendResult = {
    ok: true,
    sid: "SMack",
    status: "queued",
    body: undefined,
  };
  state.messageWrites = [];
  state.applyCalls = [];
  state.sendCalls = [];
});

describe("POST /api/twilio/incoming", () => {
  it("rejects a bad signature without writing anything", async () => {
    state.signatureValid = false;

    const response = await POST(request(WHATSAPP_STOP));

    expect(response.status).toBe(403);
    expect(state.messageWrites).toEqual([]);
    expect(state.applyCalls).toEqual([]);
  });

  it("records an ordinary message and changes no permission", async () => {
    const response = await POST(
      request({ ...WHATSAPP_STOP, Body: "when will my refund land?" }),
    );

    expect(response.status).toBe(200);
    expect(state.messageWrites).toHaveLength(1);
    expect(state.applyCalls).toEqual([]);
    expect(state.sendCalls).toEqual([]);
  });

  it("honours a STOP and acknowledges it", async () => {
    const response = await POST(request(WHATSAPP_STOP));

    expect(response.status).toBe(200);
    expect(state.applyCalls).toEqual([
      { keyword: "stop", contact: "+447911123456", sid: "SM1" },
    ]);
    expect(state.sendCalls).toHaveLength(1);
    expect(state.sendCalls[0].to).toBe("+447911123456");
    expect(state.sendCalls[0].body).toContain("unsubscribed");
    expect(state.sendCalls[0].body).toContain("START");
  });

  it("records the inbound message before acting on it", async () => {
    await POST(request(WHATSAPP_STOP));

    // The inbound upsert is first, so a STOP is in the thread even if a later step fails.
    expect(state.messageWrites[0].op).toBe("upsert");
    expect(state.messageWrites[0].row).toMatchObject({
      direction: "inbound",
      body: "STOP",
    });
  });

  it("stores the acknowledgement as an outbound message on the thread", async () => {
    await POST(request(WHATSAPP_STOP));

    const outbound = state.messageWrites.find((w) => w.op === "insert");
    expect(outbound?.row).toMatchObject({
      direction: "outbound",
      channel: "whatsapp",
      to_number: "+447911123456",
      twilio_sid: "SMack",
      lead_id: "lead-1",
    });
  });

  it("honours a START", async () => {
    await POST(request({ ...WHATSAPP_STOP, Body: "start" }));

    expect(state.applyCalls[0].keyword).toBe("start");
    expect(state.sendCalls[0].body).toContain("subscribed");
  });

  // Scope decision: leads.whatsapp_opt_in governs WhatsApp only, and the main consent
  // statement separately covers phone/text/email.
  it("ignores a STOP that arrived over SMS", async () => {
    const response = await POST(
      request({
        MessageSid: "SM2",
        From: "+447911123456",
        To: "+447728327316",
        Body: "STOP",
      }),
    );

    expect(response.status).toBe(200);
    expect(state.applyCalls).toEqual([]);
    expect(state.sendCalls).toEqual([]);
  });

  it("returns 500 so Twilio retries when the permission write fails", async () => {
    state.applied = { changedLeadIds: [], writeFailed: true };

    const response = await POST(request(WHATSAPP_STOP));

    expect(response.status).toBe(500);
    // Nothing was sent — the customer is not told we honoured something we did not.
    expect(state.sendCalls).toEqual([]);
  });

  // The opposite of the case above, and the reason it is not symmetric: retrying here
  // would send a SECOND message to someone who just asked us to stop messaging them.
  it("still returns 200 when only the acknowledgement fails", async () => {
    state.sendResult = {
      ok: false,
      sid: undefined as unknown as string,
      status: undefined as unknown as string,
      body: undefined,
    };

    const response = await POST(request(WHATSAPP_STOP));

    expect(response.status).toBe(200);
    expect(state.applyCalls).toHaveLength(1);
  });

  it("returns 500 when the inbound message itself cannot be recorded", async () => {
    state.upsertError = { message: "boom" };

    const response = await POST(request(WHATSAPP_STOP));

    expect(response.status).toBe(500);
    expect(state.applyCalls).toEqual([]);
  });
});
