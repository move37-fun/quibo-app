import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * First tests for the Twilio send path — it had none, and this change gave it a second
 * kind of message to build, which is exactly where an untested payload builder goes
 * wrong silently: Twilio IGNORES `Body` when `ContentSid` is present, so a call that
 * wrongly sent both would deliver the template while the code (and the stored row) said
 * it sent the text.
 *
 * `readEnv` is mocked so the sender numbers can be set per case; fetch is stubbed to
 * capture the encoded form Twilio would receive.
 */
const state = vi.hoisted(() => ({
  env: {} as Record<string, string | undefined>,
  trackedRows: [] as Record<string, string>[],
  templateBody: "Hi {{1}}, your link is ready.",
}));

vi.mock("@/lib/whatsapp/templates", () => ({
  fetchTwilioTemplateBody: async () => state.templateBody,
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => state.env[key],
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: () => ({
      insert: async (rows: Record<string, string>[]) => {
        state.trackedRows.push(...rows);
        return { error: null };
      },
    }),
  }),
}));

import {
  sendSmsMessage,
  sendWhatsAppMessage,
  sendWhatsAppTemplate,
} from "@/lib/whatsapp/send";

/** The form Twilio was POSTed, decoded back into a plain object. */
function capturedForm(fetchMock: ReturnType<typeof vi.fn>) {
  const init = fetchMock.mock.calls[0]?.[1] as { body: URLSearchParams };
  return Object.fromEntries(init.body.entries());
}

function stubTwilio(json: Record<string, unknown> = {}) {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 201,
    json: async () => ({ sid: "MM1", status: "queued", ...json }),
  }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.unstubAllGlobals();
  state.trackedRows = [];
  state.templateBody = "Hi {{1}}, your link is ready.";
  state.env = {
    TWILIO_ACCOUNT_SID: "AC1",
    TWILIO_AUTH_TOKEN: "tok",
    TWILIO_WHATSAPP_FROM: "whatsapp:+447728327316",
    TWILIO_SMS_FROM: "+447728327316",
    BASE_URL: "https://quibo.co.uk",
  };
});

describe("sendWhatsAppTemplate", () => {
  it("refuses an automated template with a fixed Quibo URL before provider submission", async () => {
    state.templateBody = "Visit https://quibo.co.uk/upload/fixed";
    const fetchMock = stubTwilio();
    const result = await sendWhatsAppTemplate("+33695409569", "HXabc", {});
    expect(result).toMatchObject({ ok: false, submission: "not_submitted" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.trackedRows).toHaveLength(0);
  });
  it("replaces a Quibo link variable before Twilio sends and returns its message id", async () => {
    const fetchMock = stubTwilio();
    const result = await sendWhatsAppTemplate("+33695409569", "HXabc", {
      "1": "https://quibo.co.uk/upload/private-token",
    });
    const variables = JSON.parse(capturedForm(fetchMock).ContentVariables);
    expect(variables["1"]).toMatch(
      /^https:\/\/quibo\.co\.uk\/go\/[a-f0-9]{48}$/,
    );
    expect(result.trackingMessageId).toMatch(/^[0-9a-f-]{36}$/);
    expect(state.trackedRows[0].destination_url).toBe(
      "https://quibo.co.uk/upload/private-token",
    );
  });
  it("sends ContentSid and ContentVariables, and NO Body", () => {
    const fetchMock = stubTwilio();
    return sendWhatsAppTemplate("+33695409569", "HXabc", { "1": "Dave" }).then(
      () => {
        const form = capturedForm(fetchMock);
        expect(form.ContentSid).toBe("HXabc");
        expect(form.ContentVariables).toBe(JSON.stringify({ "1": "Dave" }));
        // The load-bearing assertion — see the file header.
        expect(form.Body).toBeUndefined();
        expect(form.From).toBe("whatsapp:+447728327316");
        expect(form.To).toBe("whatsapp:+33695409569");
      },
    );
  });

  it("always sends ContentVariables, even with no variables", async () => {
    // Keeps the call's shape invariant rather than conditionally omitting a param.
    const fetchMock = stubTwilio();
    await sendWhatsAppTemplate("+33695409569", "HXabc", {});
    expect(capturedForm(fetchMock).ContentVariables).toBe("{}");
  });

  it("returns the body Twilio RENDERED, which is what gets stored", async () => {
    // This is why the template path needed no migration and no second copy of the
    // wording: Twilio hands back the final text.
    stubTwilio({ body: "Hi Dave, it's Gabriel at Quibo." });
    const result = await sendWhatsAppTemplate("+33695409569", "HXabc", {
      "1": "Dave",
    });
    expect(result.ok).toBe(true);
    expect(result.body).toBe("Hi Dave, it's Gabriel at Quibo.");
  });

  it("still sets the per-message StatusCallback", async () => {
    // Delivery status is the only way a failure shows up in the inbox rather than being
    // silently swallowed, so a template send must not lose it.
    const fetchMock = stubTwilio();
    await sendWhatsAppTemplate("+33695409569", "HXabc", {});
    expect(capturedForm(fetchMock).StatusCallback).toContain(
      "/api/twilio/status",
    );
  });

  it("refuses when no WhatsApp sender is configured", async () => {
    state.env.TWILIO_WHATSAPP_FROM = undefined;
    const fetchMock = stubTwilio();
    const result = await sendWhatsAppTemplate("+33695409569", "HXabc", {});
    expect(result.ok).toBe(false);
    expect(result.submission).toBe("not_submitted");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("free-form sends still build the old payload", () => {
  it("still sends a link-free reply when BASE_URL is absent", async () => {
    state.env.BASE_URL = undefined;
    const fetchMock = stubTwilio();
    const result = await sendWhatsAppMessage("+33695409569", "hello");
    expect(result.ok).toBe(true);
    expect(capturedForm(fetchMock).Body).toBe("hello");
  });
  it("returns the tracked body actually sent to Twilio", async () => {
    const fetchMock = stubTwilio();
    const result = await sendWhatsAppMessage(
      "+33695409569",
      "Visit https://quibo.co.uk/guide",
    );
    expect(capturedForm(fetchMock).Body).toMatch(
      /^Visit https:\/\/quibo\.co\.uk\/go\/[a-f0-9]{48}$/,
    );
    expect(result.body).toBe(capturedForm(fetchMock).Body);
  });
  it("sends Body and no ContentSid over WhatsApp", async () => {
    const fetchMock = stubTwilio();
    await sendWhatsAppMessage("+33695409569", "hello");
    const form = capturedForm(fetchMock);
    expect(form.Body).toBe("hello");
    expect(form.ContentSid).toBeUndefined();
    expect(form.ContentVariables).toBeUndefined();
  });

  it("sends Body over SMS with a bare E.164 on both ends", async () => {
    const fetchMock = stubTwilio();
    await sendSmsMessage("whatsapp:+33695409569", "hello");
    const form = capturedForm(fetchMock);
    expect(form.Body).toBe("hello");
    expect(form.From).toBe("+447728327316");
    expect(form.To).toBe("+33695409569");
  });
});

describe("network failure resolves rather than throws", () => {
  it("a fetch rejection (DNS/timeout) resolves to { ok: false }, never throws", async () => {
    // The contract every caller (return-link, ops notify, the admin send
    // route, the authorise-code route) relies on: sendSmsMessage/
    // sendWhatsAppMessage return SendResult, they never reject.
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("getaddrinfo ENOTFOUND"))),
    );
    const result = await sendSmsMessage("+33695409569", "hello");
    expect(result.ok).toBe(false);
    // Never the destination number or the raw fetch error text — Twilio's own
    // error strings quote the `To` number, which is the thing this guards.
    expect(result.error).not.toContain("+33695409569");
    expect(result.error).not.toContain("ENOTFOUND");
    expect(result.submission).toBeUndefined();
  });
});
