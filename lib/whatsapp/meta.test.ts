import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  env: {} as Record<string, string>,
  client: null as unknown,
}));
vi.mock("@/lib/env", () => ({ readEnv: (key: string) => state.env[key] }));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => state.client,
}));

import { fetchMetaTemplates, metaTemplates, verifyMetaSignature } from "./meta";
import { sendWhatsAppMessage, sendWhatsAppTemplate } from "./send";
import { fetchSendableTemplates } from "./templates";

const template = {
  name: "intake",
  language: "en_GB",
  status: "APPROVED",
  category: "UTILITY",
  components: [{ type: "BODY", text: "Hi {{1}}, your link: {{2}}" }],
};
beforeEach(() => {
  state.env = {
    WHATSAPP_PROVIDER: "meta",
    BASE_URL: "http://localhost:3000",
    META_WHATSAPP_ACCESS_TOKEN: "test-secret",
    META_WHATSAPP_PHONE_NUMBER_ID: "123",
    META_WHATSAPP_BUSINESS_ACCOUNT_ID: "456",
    META_WHATSAPP_FROM: "+15555550100",
    META_WHATSAPP_GRAPH_VERSION: "v23.0",
    META_WHATSAPP_TEST_RECIPIENTS: "+33695409569",
  };
  state.client = null;
  vi.unstubAllGlobals();
});

it("reports missing credentials without exposing their values", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  delete state.env.META_WHATSAPP_ACCESS_TOKEN;
  expect((await fetchMetaTemplates()).ok).toBe(false);
  expect(logged).toHaveBeenCalledWith({
    event: "meta_graph_configuration_failed",
    baseConfigured: true,
    tokenConfigured: false,
  });
  logged.mockRestore();
});

it("classifies transport failures without logging exception text", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new TypeError("test-secret")),
  );
  expect((await fetchMetaTemplates()).ok).toBe(false);
  expect(logged).toHaveBeenCalledWith({
    event: "meta_graph_transport_failed",
    kind: "TypeError",
  });
  expect(JSON.stringify(logged.mock.calls)).not.toContain("test-secret");
  logged.mockRestore();
});

it("sends an approved Meta utility template and preserves rendered history", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ data: [template] }))
    .mockResolvedValueOnce(Response.json({ messages: [{ id: "wamid.1" }] }));
  vi.stubGlobal("fetch", fetcher);
  expect(
    await sendWhatsAppTemplate("+33695409569", "meta:intake:en_GB", {
      "1": "Test",
      "2": "https://staging.quibo.co.uk/upload/token",
    }),
  ).toEqual({
    ok: true,
    sid: "meta:wamid.1",
    status: "accepted",
    body: "Hi Test, your link: https://staging.quibo.co.uk/upload/token",
  });
  const [url, init] = fetcher.mock.calls[1];
  expect(init.redirect).toBe("manual");
  expect(url).toBe("https://graph.facebook.com/v23.0/123/messages");
  expect(JSON.parse(init.body)).toMatchObject({
    messaging_product: "whatsapp",
    messaging_account_id: "456",
    to: "33695409569",
    type: "template",
    template: {
      name: "intake",
      language: { code: "en_GB" },
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: "Test" },
            { type: "text", text: "https://staging.quibo.co.uk/upload/token" },
          ],
        },
      ],
    },
  });
  expect(init.headers.Authorization).toBe("Bearer test-secret");
});

it("sends a refund template with a dynamic private-link button", async () => {
  const refund = {
    name: "lead_form_intake_refund_99_v1",
    language: "en",
    status: "APPROVED",
    category: "UTILITY",
    components: [
      { type: "HEADER", format: "TEXT", text: "Your estimate is ready" },
      { type: "BODY", text: "Hi {{1}}, your estimate is {{2}}." },
      { type: "FOOTER", text: "Reply STOP" },
      {
        type: "BUTTONS",
        buttons: [
          {
            type: "URL",
            text: "Upload my statements",
            url: "https://quibo.co.uk/{{1}}",
          },
        ],
      },
    ],
  };
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ data: [refund] }))
    .mockResolvedValueOnce(
      Response.json({ messages: [{ id: "wamid.refund" }] }),
    );
  vi.stubGlobal("fetch", fetcher);
  const choice = metaTemplates({ data: [refund] });
  expect(choice).toMatchObject([
    {
      sid: "meta:lead_form_intake_refund_99_v1:en",
      variables: { "1": "", "2": "", "3": "" },
    },
  ]);
  expect(
    await sendWhatsAppTemplate(
      "+33695409569",
      "meta:lead_form_intake_refund_99_v1:en",
      {
        "1": "Test",
        "2": "£2,000 - £3,000",
        "3": "https://quibo.co.uk/upload/private-token/documents",
      },
    ),
  ).toMatchObject({
    ok: true,
    body: "Hi Test, your estimate is £2,000 - £3,000.",
  });
  expect(JSON.parse(fetcher.mock.calls[1][1].body).template.components).toEqual(
    [
      {
        type: "body",
        parameters: [
          { type: "text", text: "Test" },
          { type: "text", text: "£2,000 - £3,000" },
        ],
      },
      {
        type: "button",
        sub_type: "url",
        index: "0",
        parameters: [{ type: "text", text: "upload/private-token/documents" }],
      },
    ],
  );
});

it("refuses a refund button link outside the template's approved origin", async () => {
  const refund = {
    ...template,
    components: [
      { type: "BODY", text: "Hi {{1}}, estimate {{2}}" },
      {
        type: "BUTTONS",
        buttons: [
          { type: "URL", text: "Continue", url: "https://quibo.co.uk/{{1}}" },
        ],
      },
    ],
  };
  const fetcher = vi.fn().mockResolvedValue(Response.json({ data: [refund] }));
  vi.stubGlobal("fetch", fetcher);
  expect(
    await sendWhatsAppTemplate("+33695409569", "meta:intake:en_GB", {
      "1": "Test",
      "2": "£2,000 - £3,000",
      "3": "https://quibo.co.uk.evil.test/upload/private-token",
    }),
  ).toMatchObject({ ok: false, submission: "not_submitted" });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("refuses an automated Meta template with a fixed Quibo URL", async () => {
  const fixed = {
    ...template,
    components: [
      { type: "BODY", text: "Open https://quibo.co.uk/upload/fixed" },
    ],
  };
  const fetcher = vi.fn().mockResolvedValue(Response.json({ data: [fixed] }));
  vi.stubGlobal("fetch", fetcher);
  const result = await sendWhatsAppTemplate(
    "+33695409569",
    "meta:intake:en_GB",
    {},
  );
  expect(result).toMatchObject({ ok: false, submission: "not_submitted" });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("refuses a send without an explicit messaging account before contacting Meta", async () => {
  delete state.env.META_WHATSAPP_BUSINESS_ACCOUNT_ID;
  // An open service window would otherwise allow text without fetching templates.
  const chain = {
    select: () => chain,
    eq: () => chain,
    like: () => chain,
    gte: () => chain,
    lte: () => chain,
    limit: async () => ({
      data: [{ sent_at: new Date().toISOString() }],
      error: null,
    }),
  };
  state.client = { from: () => chain };
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  expect((await sendWhatsAppMessage("+33695409569", "Your link")).ok).toBe(
    false,
  );
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(["https://quibo.co.uk", "https://staging.quibo.co.uk.evil.test"])(
  "refuses Meta on %s without fallback",
  async (origin) => {
    state.env.BASE_URL = origin;
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect((await sendWhatsAppMessage("+33695409569", "hello")).ok).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  },
);

it("refuses recipients outside the explicit allowlist", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  expect(
    (await sendWhatsAppTemplate("+447700900001", "meta:intake:en_GB", {})).ok,
  ).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
});

it("refuses text without a verified inbound customer-service window", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  expect((await sendWhatsAppMessage("+33695409569", "hello")).ok).toBe(false);
  expect(fetcher).not.toHaveBeenCalled();
});

it("rejects marketing, richer templates and named or gapped placeholders", () => {
  expect(
    metaTemplates({
      data: [
        template,
        { ...template, category: "MARKETING" },
        {
          ...template,
          components: [...template.components, { type: "BUTTONS" }],
        },
        { ...template, components: [{ type: "BODY", text: "{{name}}" }] },
        { ...template, components: [{ type: "BODY", text: "{{2}}" }] },
      ],
    }),
  ).toHaveLength(1);
});

it("rejects missing or extra template variables before sending", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(Response.json({ data: [template] }));
  vi.stubGlobal("fetch", fetcher);
  expect(
    (
      await sendWhatsAppTemplate("+33695409569", "meta:intake:en_GB", {
        "1": "Test",
      })
    ).ok,
  ).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  [
    "https://staging.quibo.co.uk",
    "1156673040873524",
    "+447414145403",
    "jrfyfzmvrepjnlefimwm",
  ],
  [
    "https://quibo.co.uk",
    "1283969978125193",
    "+447728327316",
    "symmsokstcriudmhjdna",
  ],
])(
  "sends the configured intake image from the correct real sender on %s",
  async (origin, phone, from, project) => {
    Object.assign(state.env, {
      BASE_URL: origin,
      SUPABASE_URL: `https://${project}.supabase.co`,
      META_WHATSAPP_PHONE_NUMBER_ID: phone,
      META_WHATSAPP_FROM: from,
      META_WHATSAPP_BUSINESS_ACCOUNT_ID: "1140247398511626",
      META_WHATSAPP_INTAKE_TEMPLATE: "meta:intake:en_GB",
    });
    // A same-origin private link must be stored before either provider sends it.
    state.client = {
      from: (table: string) => {
        if (table !== "whatsapp_tracked_links") throw new Error("wrong table");
        return { insert: async () => ({ error: null }) };
      },
    };
    const media = {
      ...template,
      components: [{ type: "HEADER", format: "IMAGE" }, ...template.components],
    };
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ data: [media] }))
      .mockResolvedValueOnce(
        Response.json({ messages: [{ id: "wamid.real" }] }),
      );
    vi.stubGlobal("fetch", fetcher);
    expect(
      (
        await sendWhatsAppTemplate("+33695409569", "meta:intake:en_GB", {
          "1": "Test",
          "2": `${origin}/upload/token`,
        })
      ).ok,
    ).toBe(true);
    expect(fetcher.mock.calls[1][0]).toBe(
      `https://graph.facebook.com/v23.0/${phone}/messages`,
    );
    expect(
      JSON.parse(fetcher.mock.calls[1][1].body).template.components,
    ).toEqual([
      {
        type: "header",
        parameters: [
          {
            type: "image",
            image: { link: `${origin}/whatsapp/what-to-send.png` },
          },
        ],
      },
      {
        type: "body",
        parameters: [
          { type: "text", text: "Test" },
          { type: "text", text: expect.stringMatching(/\/go\/[a-f0-9]{48}$/) },
        ],
      },
    ]);
  },
);

it("refuses image headers on an unconfigured template", async () => {
  const media = {
    ...template,
    components: [{ type: "HEADER", format: "IMAGE" }, ...template.components],
  };
  const fetcher = vi.fn().mockResolvedValue(Response.json({ data: [media] }));
  vi.stubGlobal("fetch", fetcher);
  expect(
    (
      await sendWhatsAppTemplate("+33695409569", "meta:intake:en_GB", {
        "1": "Test",
        "2": "link",
      })
    ).ok,
  ).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("keeps automated image templates out of the text-only staff picker", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        data: [
          template,
          {
            ...template,
            name: "media_intake",
            components: [
              { type: "HEADER", format: "IMAGE" },
              ...template.components,
            ],
          },
        ],
      }),
    ),
  );
  expect(await fetchSendableTemplates()).toMatchObject({
    ok: true,
    templates: [{ name: "intake" }],
  });
});

it("verifies the raw body HMAC and rejects tampering", async () => {
  const raw = new TextEncoder().encode('{"entry":[]}');
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode("secret"),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, raw);
  const signature = `sha256=${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")}`;
  expect(await verifyMetaSignature(raw, signature, "secret")).toBe(true);
  expect(
    await verifyMetaSignature(
      new TextEncoder().encode("tampered"),
      signature,
      "secret",
    ),
  ).toBe(false);
  expect(await verifyMetaSignature(raw, null, "secret")).toBe(false);
});

it("sends session text only from the current Meta sender after a received inbound", async () => {
  const predicates: [string, unknown][] = [];
  const chain = {
    select: () => chain,
    eq: (key: string, value: unknown) => {
      predicates.push([key, value]);
      return chain;
    },
    like: (key: string, value: unknown) => {
      predicates.push([key, value]);
      return chain;
    },
    gte: () => chain,
    lte: () => chain,
    limit: async () => ({
      data: [{ sent_at: new Date().toISOString() }],
      error: null,
    }),
  };
  state.client = { from: () => chain };
  const fetcher = vi
    .fn()
    .mockResolvedValue(Response.json({ messages: [{ id: "wamid.reply" }] }));
  vi.stubGlobal("fetch", fetcher);
  expect(await sendWhatsAppMessage("+33695409569", "Your link")).toMatchObject({
    ok: true,
    sid: "meta:wamid.reply",
    body: "Your link",
  });
  expect(predicates).toEqual(
    expect.arrayContaining([
      ["direction", "inbound"],
      ["channel", "whatsapp"],
      ["status", "received"],
      ["to_number", "+15555550100"],
      ["twilio_sid", "meta:%"],
    ]),
  );
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({
    messaging_account_id: "456",
    type: "text",
    text: { body: "Your link" },
  });
});

it("scrubs Meta errors and never falls back to Twilio", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const fetcher = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        error: {
          code: 190,
          error_subcode: 463,
          message: "test-secret +33695409569",
        },
      }),
      { status: 401 },
    ),
  );
  vi.stubGlobal("fetch", fetcher);
  const result = await sendWhatsAppTemplate(
    "+33695409569",
    "meta:intake:en_GB",
    {},
  );
  expect(result.ok).toBe(false);
  expect(result.submission).toBe("not_submitted");
  expect(result.error).not.toContain("test-secret");
  expect(result.error).not.toContain("+33695409569");
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(logged).toHaveBeenCalledExactlyOnceWith({
    event: "meta_graph_request_failed",
    requestId: expect.any(String),
    status: 401,
    code: 190,
    subcode: 463,
  });
  expect(JSON.stringify(logged.mock.calls)).not.toContain("test-secret");
  expect(JSON.stringify(logged.mock.calls)).not.toContain("+33695409569");
  logged.mockRestore();
});

it("does not label a timeout during the message POST as safe to retry", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ data: [template] }))
    .mockRejectedValueOnce(new Error("timeout"));
  vi.stubGlobal("fetch", fetcher);
  const result = await sendWhatsAppTemplate(
    "+33695409569",
    "meta:intake:en_GB",
    { "1": "Test", "2": "link" },
  );
  expect(result.ok).toBe(false);
  expect(result.submission).toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("does not log provider strings disguised as diagnostic codes", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json(
        {
          error: { code: "test-secret", error_subcode: "+33695409569" },
        },
        { status: 403 },
      ),
    ),
  );
  expect((await fetchMetaTemplates()).ok).toBe(false);
  expect(logged).toHaveBeenCalledExactlyOnceWith({
    event: "meta_graph_request_failed",
    requestId: expect.any(String),
    status: 403,
    code: undefined,
    subcode: undefined,
  });
  logged.mockRestore();
});
