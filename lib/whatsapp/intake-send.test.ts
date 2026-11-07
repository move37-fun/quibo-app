import { beforeEach, expect, it, vi } from "vitest";
import { declaredEstimateFrom } from "@/lib/estimate/declared-estimate";
import { intakeTemplateFor } from "@/lib/lead-form/intake-template";

const h = vi.hoisted(() => ({
  env: {} as Record<string, string>,
  allowed: true,
  send: vi.fn(),
  insert: vi.fn(),
  insertFails: false,
  audit: vi.fn(),
}));
vi.mock("@/lib/env", () => ({ readEnv: (key: string) => h.env[key] }));
vi.mock("@/lib/whatsapp/send", () => ({
  sendWhatsAppTemplate: (...args: unknown[]) => h.send(...args),
  sendWhatsAppMessage: vi.fn(async () => ({ ok: true })),
  senderE164: () => "+447700900001",
}));
vi.mock("@/lib/whatsapp/opt-in-lookup", () => ({
  whatsAppOptInFor: async () => ({ state: h.allowed, matchedLeadId: "lead-1" }),
}));
vi.mock("@/lib/admin/audit", () => ({ logAdminAction: h.audit }));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: () => ({
      insert: (row: unknown) => {
        h.insert(row);
        return {
          select: () => ({
            single: async () =>
              h.insertFails
                ? { data: null, error: { message: "offline" } }
                : { data: { id: "msg-1" }, error: null },
          }),
        };
      },
    }),
  }),
}));

import { sendIntakeLink } from "./intake-send";

const input = {
  leadId: "lead-1",
  mobile: "+447700900002",
  name: "Dave Smith",
  declaredMonthlyPay: "3000",
  link: "https://example.com/estimate/synthetic-token",
  whatsappNamedInConsent: true,
  source: "web_capture" as const,
};

beforeEach(() => {
  vi.clearAllMocks();
  h.allowed = true;
  h.insertFails = false;
  h.env = {
    LEAD_FORM_TEMPLATE_SID: "HX_facebook",
    LEAD_FORM_ESTIMATE_TEMPLATE_SID: "HX_facebook_estimate",
    CALCULATOR_TEMPLATE_SID: "HX_calculator",
    CALCULATOR_ESTIMATE_TEMPLATE_SID: "HX_calculator_estimate",
  };
  h.send.mockResolvedValue({ ok: true, sid: "SM1", body: "Rendered template" });
  h.audit.mockResolvedValue(true);
});

it("sends calculator signups their estimate using only the calculator template", async () => {
  await expect(sendIntakeLink(input)).resolves.toEqual({ messageSent: true });
  const choice = intakeTemplateFor(declaredEstimateFrom("3000"), {
    firstName: "Dave",
    link: input.link,
    estimateSid: "HX_calculator_estimate",
  });
  expect(h.send).toHaveBeenCalledExactlyOnceWith(
    input.mobile,
    "HX_calculator_estimate",
    choice?.variables,
  );
  expect(h.audit).toHaveBeenCalledWith(
    expect.objectContaining({
      metadata: expect.objectContaining({
        templateSid: "HX_calculator_estimate",
        via: "web_capture_automation",
      }),
    }),
  );
});

it.each(["", "6000", "not entered"])(
  "uses calculator figure-free wording for unquotable pay %s",
  async (declaredMonthlyPay) => {
    await sendIntakeLink({ ...input, declaredMonthlyPay });
    expect(h.send).toHaveBeenCalledExactlyOnceWith(
      input.mobile,
      "HX_calculator",
      { "1": "Dave", "2": input.link },
    );
  },
);

it("never falls back to a Facebook template when calculator templates are unconfigured", async () => {
  delete h.env.CALCULATOR_TEMPLATE_SID;
  delete h.env.CALCULATOR_ESTIMATE_TEMPLATE_SID;
  await expect(sendIntakeLink(input)).resolves.toEqual({ messageSent: false });
  expect(h.send).not.toHaveBeenCalled();
});

it("retains Facebook template selection for Facebook submissions", async () => {
  await sendIntakeLink({ ...input, source: "lead_form" });
  expect(h.send.mock.calls[0][1]).toBe("HX_facebook_estimate");
});

it("uses the selected ad's estimate template when one is configured", async () => {
  await sendIntakeLink({
    ...input,
    source: "lead_form",
    adTemplates: {
      fallbackSid: "HX_ad_1",
      estimateSid: "HX_ad_1_estimate",
    },
  });
  expect(h.send.mock.calls[0][1]).toBe("HX_ad_1_estimate");
});

it("uses the default Facebook template when an estimate-only ad has no quotable range", async () => {
  h.env = {
    WHATSAPP_PROVIDER: "meta",
    BASE_URL: "http://localhost:3100",
    META_WHATSAPP_INTAKE_TEMPLATE: "meta:lead_form_intake:en_GB",
  };
  await sendIntakeLink({
    ...input,
    source: "lead_form",
    declaredMonthlyPay: "not entered",
    adTemplates: { estimateSid: "meta:lead_form_intake_refund_99_v1:en" },
  });
  expect(h.send).toHaveBeenCalledExactlyOnceWith(
    input.mobile,
    "meta:lead_form_intake:en_GB",
    { "1": "Dave", "2": input.link },
  );
});

it("uses the selected ad's figure-free template for every outcome without an ad estimate template", async () => {
  await sendIntakeLink({
    ...input,
    source: "lead_form",
    adTemplates: { fallbackSid: "HX_ad_2" },
  });
  expect(h.send).toHaveBeenCalledExactlyOnceWith(input.mobile, "HX_ad_2", {
    "1": "Dave",
    "2": input.link,
  });
});

it("keeps the STOP gate on an ad-specific send", async () => {
  h.allowed = false;
  await expect(
    sendIntakeLink({
      ...input,
      source: "lead_form",
      adTemplates: { fallbackSid: "HX_ad_2" },
    }),
  ).resolves.toEqual({ messageSent: false });
  expect(h.send).not.toHaveBeenCalled();
});

it("uses the approved ad template even when staging session intake is enabled", async () => {
  h.env.META_WHATSAPP_SESSION_INTAKE = "true";
  await sendIntakeLink({
    ...input,
    source: "lead_form",
    adTemplates: { fallbackSid: "HX_ad_2" },
  });
  expect(h.send.mock.calls[0][1]).toBe("HX_ad_2");
});

it("selects the dedicated calculator template for direct Meta", async () => {
  h.env = {
    WHATSAPP_PROVIDER: "meta",
    BASE_URL: "http://localhost:3100",
    META_WHATSAPP_CALCULATOR_ESTIMATE_TEMPLATE:
      "meta:calculator_intake_refund_v1:en_GB",
  };
  await sendIntakeLink(input);
  expect(h.send).toHaveBeenCalledWith(
    input.mobile,
    "meta:calculator_intake_refund_v1:en_GB",
    expect.any(Object),
  );
});

it("withholds calculator messages after STOP", async () => {
  h.allowed = false;
  await expect(sendIntakeLink(input)).resolves.toEqual({ messageSent: false });
  expect(h.send).not.toHaveBeenCalled();
});

it("keeps calculator wording even when Facebook staging session mode is enabled", async () => {
  h.env = {
    WHATSAPP_PROVIDER: "meta",
    BASE_URL: "http://localhost:3100",
    META_WHATSAPP_SESSION_INTAKE: "true",
    META_WHATSAPP_CALCULATOR_ESTIMATE_TEMPLATE:
      "meta:calculator_intake_refund_v1:en_GB",
  };
  await sendIntakeLink(input);
  expect(h.send).toHaveBeenCalledWith(
    input.mobile,
    "meta:calculator_intake_refund_v1:en_GB",
    expect.any(Object),
  );
});

it("withholds calculator messages when consent did not name WhatsApp", async () => {
  await expect(
    sendIntakeLink({ ...input, whatsappNamedInConsent: false }),
  ).resolves.toEqual({ messageSent: false });
  expect(h.send).not.toHaveBeenCalled();
});

it("does not record an outbound message when the provider refuses it", async () => {
  h.send.mockResolvedValue({ ok: false, error: "Unavailable" });
  await expect(sendIntakeLink(input)).resolves.toEqual({ messageSent: false });
  expect(h.insert).not.toHaveBeenCalled();
  expect(h.audit).not.toHaveBeenCalled();
});

// Returning customers must use the same consent, transport and inbox persistence.
it("sends returning customers the dedicated template and records the message", async () => {
  h.env.RETURN_LINK_TEMPLATE_SID = "HX_return";
  await expect(
    sendIntakeLink({ ...input, source: "returning" }),
  ).resolves.toEqual({ messageSent: true });
  expect(h.send).toHaveBeenCalledExactlyOnceWith(input.mobile, "HX_return", {
    "1": input.link,
  });
  expect(h.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      lead_id: input.leadId,
      channel: "whatsapp",
      twilio_sid: "SM1",
    }),
  );
  expect(h.audit).toHaveBeenCalledWith(
    expect.objectContaining({
      metadata: expect.objectContaining({
        via: "return_link_automation",
        templateSid: "HX_return",
      }),
    }),
  );
});

it("stores the preassigned tracking message id for an automated link", async () => {
  h.send.mockResolvedValueOnce({
    ok: true,
    sid: "SM-tracked",
    body: "Continue: https://quibo.co.uk/go/opaque",
    trackingMessageId: "11111111-1111-4111-8111-111111111111",
  });
  await sendIntakeLink(input);
  expect(h.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      id: "11111111-1111-4111-8111-111111111111",
      body: "Continue: https://quibo.co.uk/go/opaque",
    }),
  );
});
it("keeps the tracking UUID in the audit trail if automated history insert fails", async () => {
  h.insertFails = true;
  h.send.mockResolvedValueOnce({
    ok: true,
    sid: "SM-tracked",
    body: "Tracked link",
    trackingMessageId: "11111111-1111-4111-8111-111111111111",
  });
  await sendIntakeLink(input);
  expect(h.audit).toHaveBeenCalledWith(
    expect.objectContaining({
      subjectId: "11111111-1111-4111-8111-111111111111",
      metadata: expect.objectContaining({
        trackingMessageId: "11111111-1111-4111-8111-111111111111",
        twilioSid: "SM-tracked",
        persisted: false,
      }),
    }),
  );
});
it("honours STOP for returning customers", async () => {
  h.env.RETURN_LINK_TEMPLATE_SID = "HX_return";
  h.allowed = false;
  await expect(
    sendIntakeLink({ ...input, source: "returning" }),
  ).resolves.toEqual({ messageSent: false });
  expect(h.send).not.toHaveBeenCalled();
});
it("does not substitute signup wording when the returning template is unavailable", async () => {
  await expect(
    sendIntakeLink({ ...input, source: "returning" }),
  ).resolves.toEqual({ messageSent: false });
  expect(h.send).not.toHaveBeenCalled();
});
it("selects the returning template on direct Meta", async () => {
  h.env = {
    WHATSAPP_PROVIDER: "meta",
    BASE_URL: "http://localhost:3100",
    META_WHATSAPP_RETURN_TEMPLATE: "meta:returning_case_link_v1:en_GB",
  };
  await sendIntakeLink({ ...input, source: "returning" });
  expect(h.send).toHaveBeenCalledExactlyOnceWith(
    input.mobile,
    "meta:returning_case_link_v1:en_GB",
    { "1": input.link },
  );
});

it("never logs provider errors containing a returning customer's number or private link", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  h.env.RETURN_LINK_TEMPLATE_SID = "HX_return";
  h.send.mockResolvedValue({
    ok: false,
    error: `Refused ${input.mobile} ${input.link}`,
  });
  try {
    await expect(
      sendIntakeLink({ ...input, source: "returning" }),
    ).resolves.toEqual({ messageSent: false });
    expect(errors).toHaveBeenCalled();
    const logged = JSON.stringify(errors.mock.calls);
    expect(logged).not.toContain(input.mobile);
    expect(logged).not.toContain(input.link);
    expect(logged).toContain("lead-1");
  } finally {
    errors.mockRestore();
  }
});
