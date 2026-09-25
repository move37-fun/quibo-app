import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  env: { sid: "HXlaunch" },
  send: vi.fn(),
  lookup: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("@/lib/env", () => ({
  readEnv: (key: string) =>
    key === "WAITLIST_LAUNCH_TEMPLATE_SID" ? h.env.sid : undefined,
}));
vi.mock("@/lib/whatsapp/opt-in-lookup", () => ({ whatsAppOptInFor: h.lookup }));
vi.mock("@/lib/whatsapp/send", () => ({
  sendWhatsAppTemplate: h.send,
  senderE164: () => "+447700900123",
}));
vi.mock("@/lib/admin/audit", () => ({ logAdminAction: h.audit }));
vi.mock("@/lib/admin/audit-fields", () => ({
  sendAuditMetadata: () => ({ bodyLength: 10 }),
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: () => ({
      insert: () => ({
        select: () => ({
          single: async () => ({ data: { id: "msg-1" }, error: null }),
        }),
      }),
    }),
  }),
}));

import { sendIntakeLink } from "./intake-send";

const input = {
  leadId: "lead-1",
  mobile: "07700900123",
  name: "Sam Smith",
  declaredMonthlyPay: "3000",
  link: "https://quibo.co.uk/estimate/opaque",
  source: "waitlist_launch" as const,
  whatsappNamedInConsent: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  h.env.sid = "HXlaunch";
  h.lookup.mockResolvedValue({
    state: true,
    matchedLeadId: "lead-1",
    lookupFailed: false,
  });
  h.send.mockResolvedValue({
    ok: true,
    sid: "SMone",
    status: "queued",
    body: "Welcome",
  });
  h.audit.mockResolvedValue(true);
});

describe("waitlist launch WhatsApp source", () => {
  it("sends the approved launch template with name and private estimate link, returning SID", async () => {
    expect(await sendIntakeLink(input)).toEqual({
      messageSent: true,
      messageSid: "SMone",
    });
    expect(h.send).toHaveBeenCalledWith("07700900123", "HXlaunch", {
      "1": "Sam",
      "2": "https://quibo.co.uk/estimate/opaque",
    });
  });

  it("never sends when the opt-out lookup is unavailable or a STOP is recorded", async () => {
    h.lookup.mockResolvedValue({
      state: undefined,
      matchedLeadId: null,
      lookupFailed: true,
    });
    expect((await sendIntakeLink(input)).messageSent).toBe(false);
    h.lookup.mockResolvedValue({
      state: false,
      matchedLeadId: "lead-1",
      lookupFailed: false,
    });
    expect((await sendIntakeLink(input)).messageSent).toBe(false);
    expect(h.send).not.toHaveBeenCalled();
  });
});
