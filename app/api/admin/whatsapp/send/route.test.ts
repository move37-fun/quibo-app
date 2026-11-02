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
      variables: { "1": "Dave" } as Record<string, string>,
    },
  ],
  templatesOk: true,
  inserted: null as Record<string, unknown> | null,
  insertFails: false,
  /** Rows the mocked `leads` select returns — the opt-in lookup reads these. */
  leadRows: [] as {
    id: string;
    mobile: string | null;
    whatsapp_opt_in: boolean | null;
  }[],
  /** When set, the mocked `leads` select fails instead of returning leadRows. */
  leadsError: null as { message: string } | null,
  isTestLead: false,
  /**
   * Newest-first consent events for the contact, feeding the suppression half of the
   * opt-in lookup. Empty by default: these tests cover the `leads`-backed half.
   */
  consentEvents: [] as { new_state: boolean | null }[],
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
    from: (table: string) => {
      if (table === "leads") {
        // `select(...)` is awaited directly (no filter — lead mobiles are free text, so
        // matching happens in code), hence a thenable rather than a plain object.
        return {
          select: (columns: string) =>
            columns === "is_test"
              ? {
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: { is_test: state.isTestLead },
                      error: state.leadsError,
                    }),
                  }),
                }
              : {
                  // biome-ignore lint/suspicious/noThenProperty: mimics Supabase's thenable query builder, which is what the route's unfiltered select awaits.
                  then: (resolve: (v: unknown) => unknown) =>
                    resolve(
                      state.leadsError
                        ? { data: null, error: state.leadsError }
                        : { data: state.leadRows, error: null },
                    ),
                },
        };
      }
      if (table === "whatsapp_consent_events") {
        // The suppression lookup: newest consent event for this number. Empty here —
        // these tests exercise the `leads`-backed half of the rule. The number-only
        // suppression path has its own coverage in lib/whatsapp/opt-in-lookup.test.ts.
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: async () => ({ data: state.consentEvents, error: null }),
              }),
            }),
          }),
        };
      }
      return {
        insert: (row: Record<string, unknown>) => {
          state.inserted = row;
          return {
            select: () => ({
              single: async () =>
                state.insertFails
                  ? { data: null, error: { message: "offline" } }
                  : { data: { id: "m1", ...row }, error: null },
            }),
          };
        },
      };
    },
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
const sendSmsMessage = vi.fn(async () => ({
  ok: true,
  sid: "SM2",
  status: "queued",
}));
vi.mock("@/lib/whatsapp/send", () => ({
  sendWhatsAppTemplate: (...a: unknown[]) => sendWhatsAppTemplate(...(a as [])),
  sendWhatsAppMessage: (...a: unknown[]) => sendWhatsAppMessage(...(a as [])),
  sendSmsMessage: (...a: unknown[]) => sendSmsMessage(...(a as [])),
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
  state.templates = [
    {
      sid: SID,
      name: "statements_reminder_day2",
      language: "en_GB",
      body: "Hi {{1}}, it's Gabriel at Quibo.",
      variables: { "1": "Dave" },
    },
  ];
  state.templatesOk = true;
  state.inserted = null;
  state.insertFails = false;
  state.leadRows = [];
  state.leadsError = null;
  state.isTestLead = false;
  logAdminAction.mockClear();
  sendWhatsAppTemplate.mockClear();
  sendWhatsAppMessage.mockClear();
  sendSmsMessage.mockClear();
});

describe("template sends and the 24h window", () => {
  it("refuses an approved template with a fixed Quibo URL that cannot be tracked", async () => {
    state.templates = [
      {
        sid: SID,
        name: "fixed_link",
        language: "en_GB",
        body: "Continue at https://quibo.co.uk/upload/private",
        variables: {},
      },
    ];
    const res = await POST(
      req({ to: CONTACT, contentSid: SID, variables: {} }),
    );
    expect(res.status).toBe(400);
    expect(sendWhatsAppTemplate).not.toHaveBeenCalled();
  });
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
  it("stores the tracked body and preassigned id for a staff WhatsApp link", async () => {
    sendWhatsAppMessage.mockResolvedValueOnce({
      ok: true,
      sid: "SM-tracked",
      status: "queued",
      body: "Visit https://quibo.co.uk/go/opaque",
      trackingMessageId: "22222222-2222-4222-8222-222222222222",
    } as never);
    const response = await POST(
      req({ to: CONTACT, body: "Visit https://quibo.co.uk/upload/private" }),
    );
    expect(state.inserted).toEqual(
      expect.objectContaining({
        id: "22222222-2222-4222-8222-222222222222",
        body: "Visit https://quibo.co.uk/go/opaque",
      }),
    );
    expect((await response.json()).message.linkClickStatus).toBe(
      "no_click_recorded",
    );
  });
  it("audits the tracking UUID when staff history persistence fails", async () => {
    state.insertFails = true;
    sendWhatsAppMessage.mockResolvedValueOnce({
      ok: true,
      sid: "SM-tracked",
      status: "queued",
      body: "Visit https://quibo.co.uk/go/opaque",
      trackingMessageId: "22222222-2222-4222-8222-222222222222",
    } as never);
    const response = await POST(
      req({ to: CONTACT, body: "Visit https://quibo.co.uk/upload/private" }),
    );
    expect(response.status).toBe(200);
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        subjectId: "22222222-2222-4222-8222-222222222222",
        metadata: expect.objectContaining({
          trackingMessageId: "22222222-2222-4222-8222-222222222222",
          twilioSid: "SM-tracked",
          persisted: false,
        }),
      }),
    );
  });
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

/**
 * THE CONSENT GATE. Before this, the route consulted no consent state whatsoever — admin
 * auth, the 24h window and template approval were the only guards. The rule refuses ONLY
 * an explicit decline, so every legacy lead (opt-in null) keeps working.
 */
describe("the WhatsApp opt-in gate", () => {
  it("never sends WhatsApp or SMS against a test lead", async () => {
    state.isTestLead = true;
    const leadId = "11111111-1111-4111-8111-111111111111";
    for (const channel of ["whatsapp", "sms"]) {
      const res = await POST(
        req({ to: CONTACT, body: "hello", leadId, channel }),
      );
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({
        error: "test_case_contact_forbidden",
      });
    }
    expect(sendWhatsAppMessage).not.toHaveBeenCalled();
    expect(sendSmsMessage).not.toHaveBeenCalled();
  });
  it("refuses a WhatsApp send to a lead who declined, and audits the denial", async () => {
    // Exercises the ID path IN ISOLATION: the matched row's mobile is deliberately a
    // DIFFERENT number from the request's `to`, so this only passes if the id branch
    // itself is doing the work — a phone-number fallback could not rescue it.
    const LEAD_ID = "11111111-1111-4111-8111-111111111111";
    state.leadRows = [
      { id: LEAD_ID, mobile: "07911 000111", whatsapp_opt_in: false },
    ];
    const res = await POST(
      req({ to: CONTACT, body: "hello", leadId: LEAD_ID }),
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      error: "whatsapp_opt_in_declined",
    });
    // Nothing was sent, and the refusal is on the record.
    expect(state.inserted).toBeNull();
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "denied",
        metadata: expect.objectContaining({
          reason: "whatsapp_opt_in_declined",
        }),
      }),
    );
  });

  it("allows a WhatsApp send to a lead who opted in", async () => {
    state.leadRows = [{ id: "lead-1", mobile: CONTACT, whatsapp_opt_in: true }];
    const res = await POST(req({ to: CONTACT, body: "hello" }));
    expect(res.status).toBe(200);
  });

  it("allows a WhatsApp send to a lead who was never asked", async () => {
    state.leadRows = [{ id: "lead-1", mobile: CONTACT, whatsapp_opt_in: null }];
    const res = await POST(req({ to: CONTACT, body: "hello" }));
    expect(res.status).toBe(200);
  });

  it("allows a WhatsApp send when no lead matches the number", async () => {
    state.leadRows = [];
    const res = await POST(req({ to: CONTACT, body: "hello" }));
    expect(res.status).toBe(200);
  });

  it("matches a declined lead whose mobile is stored as free text", async () => {
    // leads.mobile is whatever the subbie typed. A raw compare would miss this row and
    // silently message someone who said no.
    // NB: a real-format UK mobile (07911…), not the 07700 900xxx Ofcom "drama" range —
    // that range parses but is isValid()=false (see lib/admin/phone.test.ts), so it
    // would (correctly) fail to normalise and defeat the very match this test proves.
    state.leadRows = [
      { id: "lead-1", mobile: "07911 123456", whatsapp_opt_in: false },
    ];
    const res = await POST(req({ to: "+447911123456", body: "hello" }));
    expect(res.status).toBe(403);
  });

  it("still TEXTS a lead who declined WhatsApp", async () => {
    // The main consent statement covers "phone, text or email". A WhatsApp refusal must
    // not withdraw a consent the subbie never withdrew.
    state.leadRows = [
      { id: "lead-1", mobile: CONTACT, whatsapp_opt_in: false },
    ];
    const res = await POST(req({ to: CONTACT, body: "hello", channel: "sms" }));
    expect(res.status).toBe(200);
  });

  it("refuses a TEMPLATE send to a lead who declined", async () => {
    // A template is deliverable outside the 24h window, so without this the gate would
    // be bypassable by exactly the nudge it most needs to stop.
    state.leadRows = [
      { id: "lead-1", mobile: CONTACT, whatsapp_opt_in: false },
    ];
    const res = await POST(
      req({ to: CONTACT, contentSid: SID, variables: { "1": "Dave" } }),
    );
    expect(res.status).toBe(403);
  });

  it("refuses when a stale leadId matches no row but the number belongs to a lead who declined", async () => {
    // THE BYPASS THIS FIX CLOSES. A leadId that resolves to nothing (stale, deleted,
    // duplicate) must not let a decline recorded against the SAME PHONE NUMBER, on a
    // different row, go unheard. Preferring the id and stopping there — as the first
    // version of this guard did — would return `undefined` (no record either way) and
    // allow, for exactly the person who said no.
    const STALE_LEAD_ID = "99999999-9999-4999-8999-999999999999";
    state.leadRows = [
      { id: "lead-real", mobile: CONTACT, whatsapp_opt_in: false },
    ];
    const res = await POST(
      req({ to: CONTACT, body: "hello", leadId: STALE_LEAD_ID }),
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      error: "whatsapp_opt_in_declined",
    });
    // The denial must be attributable to the lead who actually declined, not to the
    // stale id from the request body (which points at nothing) — otherwise this refusal
    // is invisible on every lead detail page, including the one it should appear on.
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        leadId: "lead-real",
        outcome: "denied",
      }),
    );
  });

  it("allows the send but marks the audit row when the opt-in lookup itself fails", async () => {
    // A Supabase error is "we don't know", not "no record" — the send still goes ahead
    // (fail open, same as a genuine no-match), but the audit trail must be able to tell
    // the two apart rather than reading identically to an ordinary allowed send.
    state.leadsError = { message: "connection reset" };
    const res = await POST(req({ to: CONTACT, body: "hello" }));
    expect(res.status).toBe(200);
    const entry = logAdminAction.mock.calls.at(-1)?.[0] as {
      metadata?: Record<string, unknown>;
    };
    expect(entry.metadata?.optInLookupFailed).toBe(true);
  });
});
