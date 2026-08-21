import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * First tests for the admin send route. The invariant they exist to pin is the one this
 * change introduced and the one easiest to regress by "tidying" the guard:
 *
 *   THE 24-HOUR WINDOW GOVERNS FREE-FORM TEXT ONLY. An approved template is deliverable
 *   with the window CLOSED — that is the entire reason the template path exists, since a
 *   day-2 or day-3 nudge is by definition outside the window.
 *
 * Restoring the guard to "all WhatsApp sends" would look like a harmless simplification
 * and would silently make the reminders unsendable again, which is the state this route
 * was in for a month.
 */
const state = vi.hoisted(() => ({
  windowOpen: true,
  templates: [
    {
      sid: "HX0cff24ada5987b37a488fc16fd54eccf",
      name: "statements_reminder_day2",
      language: "en_GB",
      body: "Hi {{1}}, it's Gabriel at Quibo.",
      variables: { "1": "Dave" },
    },
  ],
  templatesOk: true,
  inserted: null as Record<string, unknown> | null,
}));

const PROFILE = { id: "u-1", email: "gabriel@move37.fun", role: "admin" };

vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () => ({
    ok: true,
    session: { userId: PROFILE.id, profile: PROFILE },
  }),
}));

const logAdminAction = vi.fn(async (_entry: unknown) => true);
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => logAdminAction(entry),
}));

vi.mock("@/lib/admin/data", () => ({
  getAdminSupabase: () => ({
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        state.inserted = row;
        return {
          select: () => ({
            single: async () => ({ data: { id: "m1", ...row }, error: null }),
          }),
        };
      },
    }),
  }),
}));

vi.mock("@/lib/whatsapp/conversations", () => ({
  getAllMessages: async () => [],
  threadFor: () => [],
  isWindowOpen: () => state.windowOpen,
}));

const sendWhatsAppTemplate = vi.fn(async () => ({
  ok: true,
  sid: "MM1",
  status: "queued",
  body: "Hi Dave, it's Gabriel at Quibo.",
}));
const sendWhatsAppMessage = vi.fn(async () => ({
  ok: true,
  sid: "SM1",
  status: "queued",
  body: "typed text",
}));
vi.mock("@/lib/whatsapp/send", () => ({
  sendWhatsAppTemplate: (...a: unknown[]) => sendWhatsAppTemplate(...(a as [])),
  sendWhatsAppMessage: (...a: unknown[]) => sendWhatsAppMessage(...(a as [])),
  sendSmsMessage: async () => ({ ok: true, sid: "SM2", status: "queued" }),
  senderE164: () => "+447728327316",
  smsSenderE164: () => "+447728327316",
}));

vi.mock("@/lib/whatsapp/templates", async () => {
  const real = await import("@/lib/whatsapp/template-render");
  return {
    fetchSendableTemplates: async () =>
      state.templatesOk
        ? { ok: true, templates: state.templates }
        : { ok: false, error: "Could not reach Twilio." },
    renderTemplateBody: real.renderTemplateBody,
  };
});

import { POST } from "./route";

const CONTACT = "+33695409569";
const SID = "HX0cff24ada5987b37a488fc16fd54eccf";

function req(body: unknown) {
  return { json: async () => body } as unknown as NextRequest;
}

beforeEach(() => {
  state.windowOpen = true;
  state.templatesOk = true;
  state.inserted = null;
  logAdminAction.mockClear();
  sendWhatsAppTemplate.mockClear();
  sendWhatsAppMessage.mockClear();
});

describe("template sends and the 24h window", () => {
  it("SENDS A TEMPLATE WITH THE WINDOW CLOSED — the whole point", async () => {
    state.windowOpen = false;
    const res = await POST(
      req({ to: CONTACT, contentSid: SID, variables: { "1": "Dave" } }),
    );
    expect(res.status).toBe(200);
    expect(sendWhatsAppTemplate).toHaveBeenCalledWith(CONTACT, SID, {
      "1": "Dave",
    });
  });

  it("still refuses FREE-FORM text with the window closed", async () => {
    state.windowOpen = false;
    const res = await POST(req({ to: CONTACT, body: "hello" }));
    expect(res.status).toBe(409);
    expect(sendWhatsAppMessage).not.toHaveBeenCalled();
  });

  it("does not consult the window at all for a template", async () => {
    // A template is permitted either side of it, so an open window must not be a
    // precondition the template path accidentally inherits.
    state.windowOpen = true;
    const res = await POST(
      req({ to: CONTACT, contentSid: SID, variables: {} }),
    );
    expect(res.status).toBe(200);
  });
});

describe("server-side re-validation of the template", () => {
  it("REFUSES a sid that is not in the approved list", async () => {
    // An admin-authenticated caller must not be able to name its own sid — that would
    // reach the MARKETING templates fetchSendableTemplates deliberately excludes.
    const res = await POST(
      req({ to: CONTACT, contentSid: "HXdeadbeef", variables: {} }),
    );
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: "template_not_sendable",
    });
    expect(sendWhatsAppTemplate).not.toHaveBeenCalled();
  });

  it("audits the refusal as a denial", async () => {
    await POST(req({ to: CONTACT, contentSid: "HXdeadbeef", variables: {} }));
    const entry = logAdminAction.mock.calls[0]?.[0] as {
      outcome?: string;
      metadata?: Record<string, unknown>;
    };
    expect(entry.outcome).toBe("denied");
    expect(entry.metadata?.reason).toBe("template_not_sendable");
  });

  it("502s when Twilio can't be asked, rather than treating it as not-approved", async () => {
    // Otherwise a Twilio outage reads to the operator as "that template is not allowed".
    state.templatesOk = false;
    const res = await POST(
      req({ to: CONTACT, contentSid: SID, variables: {} }),
    );
    expect(res.status).toBe(502);
  });

  it("rejects a template over SMS", async () => {
    const res = await POST(
      req({ to: CONTACT, contentSid: SID, variables: {}, channel: "sms" }),
    );
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: "template_sms_unsupported",
    });
  });

  it("does not require a body for a template send", async () => {
    // `empty_body` must not fire — the template carries its own wording.
    const res = await POST(
      req({ to: CONTACT, contentSid: SID, variables: {} }),
    );
    expect(res.status).toBe(200);
  });
});

describe("what gets recorded", () => {
  it("stores the body Twilio rendered, not an empty string", async () => {
    state.windowOpen = false;
    await POST(
      req({ to: CONTACT, contentSid: SID, variables: { "1": "Dave" } }),
    );
    expect(state.inserted?.body).toBe("Hi Dave, it's Gabriel at Quibo.");
    expect(state.inserted?.channel).toBe("whatsapp");
  });

  it("falls back to a local render when Twilio omits the body", async () => {
    // whatsapp_messages.body is the durable record of what a customer was told — the
    // audit row keeps only its length — so it must never be null for a delivered message.
    sendWhatsAppTemplate.mockResolvedValueOnce({
      ok: true,
      sid: "MM2",
      status: "queued",
    } as never);
    await POST(
      req({ to: CONTACT, contentSid: SID, variables: { "1": "Sam" } }),
    );
    expect(state.inserted?.body).toBe("Hi Sam, it's Gabriel at Quibo.");
  });

  it("records WHICH template was sent", async () => {
    // The wording lives in Twilio's Console where no PR reviews it, so the name and sid
    // are the only durable pointer back to what was actually said.
    await POST(
      req({ to: CONTACT, contentSid: SID, variables: { "1": "Dave" } }),
    );
    const entry = logAdminAction.mock.calls.at(-1)?.[0] as {
      metadata?: Record<string, unknown>;
    };
    expect(entry.metadata?.templateSid).toBe(SID);
    expect(entry.metadata?.templateName).toBe("statements_reminder_day2");
  });

  it("leaves a free-form send's audit metadata without template fields", async () => {
    await POST(req({ to: CONTACT, body: "hello" }));
    const entry = logAdminAction.mock.calls.at(-1)?.[0] as {
      metadata?: Record<string, unknown>;
    };
    expect(entry.metadata).not.toHaveProperty("templateSid");
  });
});
