import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * This route is thin by design: auth, parsing, the batch-level consent lookup, and
 * response mapping. Everything it hands off to is mocked — `runLeadFormIntake`
 * (Task 6, tested on its own in lib/lead-form/intake.test.ts) and `loadImportBatch`
 * — so what's under test here is the route's OWN contract:
 *
 *   1. unset/wrong secret locks the door (unset means locked, not open);
 *   2. required fields are validated, INCLUDING an all-whitespace name and a malformed
 *      email;
 *   3. an unparseable mobile is refused rather than handed to Twilio as junk;
 *   4. `leadgenId` reaches the intake sequence VERBATIM (no `l:` stripping);
 *   5. `whatsappNamedInConsent` comes from the BATCH's stored declaration, never the
 *      body; an unknown batch is a 400 (permanent), a FAILED lookup is a 503
 *      (retryable) — the two must not collapse into one response;
 *   6. `consentAt` is passed through only when it parses, normalised to UTC;
 *   7. `refused` is mapped from `result.retryable` (set by the intake sequence, NEVER
 *      inferred here from `reason`): retryable → 5xx, not retryable → 200 with
 *      `ok: false` — a retry-unsafe refusal must NEVER become a 5xx that makes n8n
 *      retry into a silent `duplicate` "success". `duplicate` itself is always 200.
 */
const h = vi.hoisted(() => ({
  env: {} as Record<string, string | undefined>,
  batchLookup: {
    batch: {
      id: "batch-1",
      consentStatement: "WhatsApp",
      whatsappNamedInConsent: true as boolean | null,
    } as {
      id: string;
      consentStatement: string | null;
      whatsappNamedInConsent: boolean | null;
    } | null,
    lookupFailed: false,
  },
  runLeadFormIntake: vi.fn(),
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => h.env[key],
}));

vi.mock("@/lib/lead-form/import-batch", () => ({
  loadImportBatch: async (_batchId: string) => h.batchLookup,
}));

vi.mock("@/lib/lead-form/intake", () => ({
  runLeadFormIntake: (input: unknown) => h.runLeadFormIntake(input),
}));

import { POST } from "./route";

describe("form-based intake without import batches", () => {
  it("passes only the trusted templates for a known ad", async () => {
    h.env.LEAD_FORM_CONSENT_CONFIG = JSON.stringify({
      version: "v1",
      forms: {
        "f:1": {
          statement: "We will contact you on WhatsApp about your claim.",
          statementSource: "meta_form_definition",
          whatsappNamedInConsent: true,
        },
      },
    });
    h.env.LEAD_FORM_AD_TEMPLATES = JSON.stringify({
      ads: { "101": { fallbackSid: "HX_ad_1" } },
    });
    h.env.LEAD_FORM_AD_FORM_ID = "f:1";
    const res = await POST(
      authed(
        SECRET,
        validBody({
          batchId: undefined,
          formId: "f:1",
          adId: "101",
          templateSid: "HX_untrusted",
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.objectContaining({
        adTemplates: { fallbackSid: "HX_ad_1" },
      }),
    );
  });

  it("passes a £99 presentation marker only from the trusted Ad1 map", async () => {
    h.env.LEAD_FORM_CONSENT_CONFIG = JSON.stringify({
      version: "v1",
      forms: {
        "f:1": {
          statement: "WhatsApp about your claim.",
          statementSource: "meta_form_definition",
          whatsappNamedInConsent: true,
        },
      },
    });
    h.env.LEAD_FORM_AD_FORM_ID = "f:1";
    h.env.LEAD_FORM_AD_TEMPLATES = JSON.stringify({
      ads: {
        "101": {
          estimateSid: "meta:lead_form_intake_refund_99_v1:en",
          marketingOffer: "when_ready_99",
        },
      },
    });
    const res = await POST(
      authed(
        SECRET,
        validBody({ batchId: undefined, formId: "f:1", adId: "101" }),
      ),
    );
    expect(res.status).toBe(200);
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.objectContaining({
        marketingOffer: "when_ready_99",
        offer: undefined,
      }),
    );
  });

  it("derives the paid offer from the exact ad map", async () => {
    h.env.LEAD_FORM_CONSENT_CONFIG = JSON.stringify({
      version: "v1",
      forms: {
        "f:1": {
          statement: "WhatsApp about your claim.",
          statementSource: "meta_form_definition",
          whatsappNamedInConsent: true,
        },
      },
    });
    h.env.LEAD_FORM_AD_FORM_ID = "f:1";
    h.env.LEAD_FORM_AD_TEMPLATES = JSON.stringify({
      ads: {
        "102": {
          estimateSid: "meta:lead_form_intake_refund_49_v1:en",
          offer: "upfront_49",
        },
      },
    });
    const res = await POST(
      authed(
        SECRET,
        validBody({ batchId: undefined, formId: "f:1", adId: "102" }),
      ),
    );
    expect(res.status).toBe(200);
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.objectContaining({
        offer: "upfront_49",
        adTemplates: {
          estimateSid: "meta:lead_form_intake_refund_49_v1:en",
          offer: "upfront_49",
        },
      }),
    );
  });

  it.each(["999", "", "not-an-id", null])(
    "uses the existing template for unmapped ad ID %s",
    async (adId) => {
      h.env.LEAD_FORM_CONSENT_CONFIG = JSON.stringify({
        version: "v1",
        forms: {
          "f:1": {
            statement: "WhatsApp about your claim.",
            statementSource: "meta_form_definition",
            whatsappNamedInConsent: true,
          },
        },
      });
      h.env.LEAD_FORM_AD_TEMPLATES = JSON.stringify({
        ads: { "101": { fallbackSid: "HX_ad_1" } },
      });
      h.env.LEAD_FORM_AD_FORM_ID = "f:1";
      const res = await POST(
        authed(SECRET, validBody({ batchId: undefined, formId: "f:1", adId })),
      );
      expect(res.status).toBe(200);
      expect(h.runLeadFormIntake).toHaveBeenCalledWith(
        expect.not.objectContaining({ adTemplates: expect.anything() }),
      );
    },
  );

  it("keeps an unknown ad on the default journey even if a stale offer is supplied", async () => {
    h.env.LEAD_FORM_CONSENT_CONFIG = JSON.stringify({
      version: "v1",
      forms: {
        "f:1": {
          statement: "WhatsApp about your claim.",
          statementSource: "meta_form_definition",
          whatsappNamedInConsent: true,
        },
      },
    });
    h.env.LEAD_FORM_AD_FORM_ID = "f:1";
    h.env.LEAD_FORM_AD_TEMPLATES = JSON.stringify({
      ads: {
        "102": {
          estimateSid: "meta:lead_form_intake_refund_49_v1:en",
          offer: "upfront_49",
        },
      },
    });
    const res = await POST(
      authed(
        SECRET,
        validBody({
          batchId: undefined,
          formId: "f:1",
          adId: "999",
          offer: "upfront_49",
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.objectContaining({ offer: undefined }),
    );
  });

  it("refuses an ad ID when its template map is absent", async () => {
    h.env.LEAD_FORM_AD_FORM_ID = "f:1";
    h.env.LEAD_FORM_CONSENT_CONFIG = JSON.stringify({
      version: "v1",
      forms: {
        "f:1": {
          statement: "WhatsApp about your claim.",
          statementSource: "meta_form_definition",
          whatsappNamedInConsent: true,
        },
      },
    });
    const res = await POST(
      authed(
        SECRET,
        validBody({ batchId: undefined, formId: "f:1", adId: "101" }),
      ),
    );
    expect(res.status).toBe(503);
    expect(h.runLeadFormIntake).not.toHaveBeenCalled();
  });

  it("uses the existing template when adId is missing", async () => {
    h.env.LEAD_FORM_CONSENT_CONFIG = JSON.stringify({
      version: "v1",
      forms: {
        "f:1": {
          statement: "WhatsApp about your claim.",
          statementSource: "meta_form_definition",
          whatsappNamedInConsent: true,
        },
      },
    });
    h.env.LEAD_FORM_AD_TEMPLATES = JSON.stringify({
      ads: { "101": { fallbackSid: "HX_ad_1" } },
    });
    h.env.LEAD_FORM_AD_FORM_ID = "f:1";
    const res = await POST(
      authed(SECRET, validBody({ batchId: undefined, formId: "f:1" })),
    );
    expect(res.status).toBe(200);
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.not.objectContaining({ adTemplates: expect.anything() }),
    );
  });

  it("rejects a numeric ad ID before it can be rounded by JavaScript", async () => {
    const res = await POST(
      authed(
        SECRET,
        validBody({
          batchId: undefined,
          formId: "f:1",
          adId: 1234567890123456,
        }),
      ),
    );
    expect(res.status).toBe(400);
    expect(h.runLeadFormIntake).not.toHaveBeenCalled();
  });

  it("keeps an unrelated form working if the ad map is malformed", async () => {
    h.env.LEAD_FORM_CONSENT_CONFIG = JSON.stringify({
      version: "v1",
      forms: {
        "f:legacy": {
          statement: "WhatsApp about your claim.",
          statementSource: "meta_form_definition",
          whatsappNamedInConsent: true,
        },
      },
    });
    h.env.LEAD_FORM_AD_FORM_ID = "f:campaign-3";
    h.env.LEAD_FORM_AD_TEMPLATES = "{";
    const res = await POST(
      authed(SECRET, validBody({ batchId: undefined, formId: "f:legacy" })),
    );
    expect(res.status).toBe(200);
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.not.objectContaining({ adTemplates: expect.anything() }),
    );
  });

  it("passes a validated upfront offer to intake", async () => {
    const res = await POST(authed(SECRET, validBody({ offer: "upfront_49" })));
    expect(res.status).toBe(200);
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.objectContaining({ offer: "upfront_49" }),
    );
  });
  it("rejects an unknown offer before creating a lead", async () => {
    const res = await POST(authed(SECRET, validBody({ offer: "upfront_99" })));
    expect(res.status).toBe(400);
    expect(h.runLeadFormIntake).not.toHaveBeenCalled();
  });
  it.each([true, false, null])(
    "uses trusted form permission %s instead of the payload",
    async (permission) => {
      h.env.LEAD_FORM_CONSENT_CONFIG = JSON.stringify({
        version: "v1",
        forms: {
          "f:1": {
            statement: "Contact about the claim.",
            statementSource: "meta_form_definition",
            whatsappNamedInConsent: permission,
          },
        },
      });
      const res = await POST(
        authed(
          SECRET,
          validBody({
            batchId: undefined,
            formId: "f:1",
            whatsappNamedInConsent: true,
          }),
        ),
      );
      expect(res.status).toBe(200);
      expect(h.runLeadFormIntake).toHaveBeenCalledWith(
        expect.objectContaining({
          whatsappNamedInConsent: permission === true,
          consentProvenance: expect.objectContaining({
            formId: "f:1",
            whatsappNamedInConsent: permission,
          }),
        }),
      );
    },
  );
  it("rejects an unknown form before creating a lead", async () => {
    const res = await POST(
      authed(SECRET, validBody({ batchId: undefined, formId: "unknown" })),
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(h.runLeadFormIntake).not.toHaveBeenCalled();
  });
  it("rejects ambiguous legacy and new identifiers", async () => {
    const res = await POST(authed(SECRET, validBody({ formId: "f:1" })));
    expect(res.status).toBe(400);
    expect(h.runLeadFormIntake).not.toHaveBeenCalled();
  });
});

const SECRET = "s3cret";
const URL = "http://localhost/api/leads/from-lead-form";

/** A complete, valid submission; each test overrides just the field under test. */
function validBody(overrides: Record<string, unknown> = {}) {
  return {
    leadgenId: "l:1234567890",
    name: "Dave Plumber",
    // A genuinely valid UK mobile — NOT Ofcom's reserved 07700 900xxx "drama" range,
    // which normalizeE164 correctly rejects and would make this fixture pass vacuously.
    mobile: "+447911123456",
    email: "dave@example.com",
    batchId: "batch-1",
    ...overrides,
  };
}

function authed(
  token: string | undefined,
  body: Record<string, unknown> = validBody(),
): Request {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token !== undefined) headers.authorization = `Bearer ${token}`;
  return new Request(URL, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  h.env = { LEAD_FORM_TOKEN: SECRET };
  h.batchLookup = {
    batch: {
      id: "batch-1",
      consentStatement: "…phone, text, email or WhatsApp.",
      whatsappNamedInConsent: true,
    },
    lookupFailed: false,
  };
  h.runLeadFormIntake.mockReset().mockResolvedValue({
    status: "created",
    leadId: "lead-1",
    link: "https://quibo.co.uk/upload/tok-1",
    messageSent: true,
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/leads/from-lead-form — auth", () => {
  it("refuses when the secret is unset (unset means locked, not open)", async () => {
    h.env.LEAD_FORM_TOKEN = undefined;
    const res = await POST(authed("anything"));
    expect(res.status).toBe(401);
    expect(h.runLeadFormIntake).not.toHaveBeenCalled();
  });

  it("refuses a wrong secret", async () => {
    const res = await POST(authed("wrong"));
    expect(res.status).toBe(401);
    expect(h.runLeadFormIntake).not.toHaveBeenCalled();
  });

  it("refuses a request with no Authorization header at all", async () => {
    const res = await POST(authed(undefined));
    expect(res.status).toBe(401);
  });

  it("accepts the right secret", async () => {
    const res = await POST(authed(SECRET));
    expect(res.status).toBe(200);
  });
});

describe("POST /api/leads/from-lead-form — parsing", () => {
  it("400s on invalid JSON", async () => {
    const res = await POST(
      new Request(URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${SECRET}`,
          "Content-Type": "application/json",
        },
        body: "{not json",
      }),
    );
    expect(res.status).toBe(400);
  });

  it.each(["leadgenId", "name", "mobile", "email", "batchId"])(
    "400s when %s is missing",
    async (field) => {
      const body: Record<string, unknown> = validBody();
      delete body[field];
      const res = await POST(authed(SECRET, body));
      expect(res.status).toBe(400);
      expect(h.runLeadFormIntake).not.toHaveBeenCalled();
    },
  );

  it("400s on a NUMERIC mobile, and says it is a type problem rather than a missing one", async () => {
    // What a Google Sheets cell produces when a leading "+" is parsed as a formula:
    // `+33639980000` becomes the number 33639980000 and n8n posts a JSON number. The
    // old message said "mobile is required" for a field the sheet plainly contained,
    // which sent the operator hunting for a value that was right there.
    const res = await POST(
      authed(SECRET, validBody({ mobile: 33639980000 as unknown as string })),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("must be text");
    expect(body.error).not.toContain("is required");
    expect(h.runLeadFormIntake).not.toHaveBeenCalled();
  });

  it("still says 'is required' when a field is genuinely absent or blank", async () => {
    // The wrong-type message must not swallow the ordinary case: an absent field and an
    // empty string are both missing, not mistyped.
    for (const value of [undefined, ""]) {
      const res = await POST(authed(SECRET, validBody({ mobile: value })));
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("mobile is required.");
    }
    expect(h.runLeadFormIntake).not.toHaveBeenCalled();
  });

  it("400s when name is whitespace-only (would greet the subbie with nothing)", async () => {
    const res = await POST(authed(SECRET, validBody({ name: "   " })));
    expect(res.status).toBe(400);
    expect(h.runLeadFormIntake).not.toHaveBeenCalled();
  });

  it("400s on a malformed email — a bad address would silently break sign-in later", async () => {
    const res = await POST(
      authed(SECRET, validBody({ email: "not-an-email" })),
    );
    expect(res.status).toBe(400);
    expect(h.runLeadFormIntake).not.toHaveBeenCalled();
  });

  it("400s on a mobile that doesn't parse (Ofcom's reserved drama range)", async () => {
    const res = await POST(
      authed(SECRET, validBody({ mobile: "07700 900123" })),
    );
    expect(res.status).toBe(400);
    expect(h.runLeadFormIntake).not.toHaveBeenCalled();
  });

  it("normalises a valid mobile to E.164 before handing it to the intake sequence", async () => {
    await POST(authed(SECRET, validBody({ mobile: "07911 123456" })));
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.objectContaining({ mobile: "+447911123456" }),
    );
  });
});

describe("POST /api/leads/from-lead-form — leadgenId is the idempotency key", () => {
  it("passes leadgenId through VERBATIM, l: tag included", async () => {
    await POST(authed(SECRET, validBody({ leadgenId: "l:998877665544" })));
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.objectContaining({ leadgenId: "l:998877665544" }),
    );
  });
});

describe("POST /api/leads/from-lead-form — consent comes from the batch, not the body", () => {
  it("400s on a genuinely unknown batch — permanent, not retryable", async () => {
    h.batchLookup = { batch: null, lookupFailed: false };
    const res = await POST(authed(SECRET));
    expect(res.status).toBe(400);
    expect(h.runLeadFormIntake).not.toHaveBeenCalled();
  });

  it("503s when the batch lookup itself fails — retryable, NOT the same as unknown", async () => {
    h.batchLookup = { batch: null, lookupFailed: true };
    const res = await POST(authed(SECRET));
    expect(res.status).toBe(503);
    expect(h.runLeadFormIntake).not.toHaveBeenCalled();
  });

  // ---- The WhatsApp send decision -----------------------------------------
  //
  // READ from the batch, never re-derived from the wording. Two generations of regex
  // tried to infer it and both shipped defects in the unrecoverable direction, so the
  // operator declares it once per campaign when they mint the batch. These three tests
  // are the whole rule: true sends, false does not, NULL does not.

  it("passes the operator's TRUE declaration through, so the send can happen", async () => {
    h.batchLookup = {
      batch: {
        id: "batch-1",
        consentStatement: "…contact you by WhatsApp.",
        whatsappNamedInConsent: true,
      },
      lookupFailed: false,
    };
    await POST(authed(SECRET));
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.objectContaining({ whatsappNamedInConsent: true }),
    );
  });

  it("does NOT send when the operator declared false", async () => {
    // They read the form and it does not name WhatsApp. Note the statement below DOES
    // contain the word, and reads as an inbound offer — which is exactly the shape both
    // regex matchers got wrong, and exactly why nothing parses it any more.
    h.batchLookup = {
      batch: {
        id: "batch-1",
        consentStatement:
          "You can message us on WhatsApp if you have any questions.",
        whatsappNamedInConsent: false,
      },
      lookupFailed: false,
    };
    await POST(authed(SECRET));
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.objectContaining({ whatsappNamedInConsent: false }),
    );
  });

  it("does NOT send when the declaration is NULL — never asked means do not send", async () => {
    // The common case, and the one that must fail safe: a batch minted before the
    // column existed, or a CSV import, which is never asked. NULL is a different fact
    // from an explicit false, which is why the column stays three-state — but both
    // collapse to "no send" here.
    h.batchLookup = {
      batch: {
        id: "batch-1",
        consentStatement: "…phone, text, email or WhatsApp.",
        whatsappNamedInConsent: null,
      },
      lookupFailed: false,
    };
    await POST(authed(SECRET));
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.objectContaining({ whatsappNamedInConsent: false }),
    );
  });

  it("ignores any whatsappNamedInConsent the caller tries to assert in the body", async () => {
    h.batchLookup = {
      batch: {
        id: "batch-1",
        consentStatement: "email only",
        whatsappNamedInConsent: false,
      },
      lookupFailed: false,
    };
    // Deliberately probing that a caller-supplied value is ignored — validBody's
    // overrides are untyped (Record<string, unknown>), so this is not a type error.
    await POST(authed(SECRET, validBody({ whatsappNamedInConsent: true })));
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.objectContaining({ whatsappNamedInConsent: false }),
    );
  });
});

describe("POST /api/leads/from-lead-form — consentAt", () => {
  it("passes a parseable timestamp through, normalised to UTC", async () => {
    await POST(
      authed(SECRET, validBody({ consentAt: "2026-08-20T10:15:00+02:00" })),
    );
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.objectContaining({ consentAt: "2026-08-20T08:15:00.000Z" }),
    );
  });

  it("omits an unparseable consentAt rather than passing junk through", async () => {
    await POST(authed(SECRET, validBody({ consentAt: "not-a-date" })));
    const call = h.runLeadFormIntake.mock.calls[0][0];
    expect(call.consentAt).toBeUndefined();
  });

  it("omits consentAt when the sheet doesn't provide one", async () => {
    await POST(authed(SECRET, validBody()));
    const call = h.runLeadFormIntake.mock.calls[0][0];
    expect(call.consentAt).toBeUndefined();
  });
});

describe("POST /api/leads/from-lead-form — response mapping", () => {
  it("200s a fresh capture", async () => {
    const res = await POST(authed(SECRET));
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json).toEqual({
      ok: true,
      status: "created",
      leadId: "lead-1",
      link: "https://quibo.co.uk/upload/tok-1",
      messageSent: true,
    });
  });

  it("200s a duplicate, so n8n does not treat a retry as a failure", async () => {
    h.runLeadFormIntake.mockResolvedValue({
      status: "duplicate",
      leadId: "lead-1",
    });
    const res = await POST(authed(SECRET));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      status: "duplicate",
      leadId: "lead-1",
    });
  });

  // retryable comes from runLeadFormIntake, NEVER inferred here from `reason` — these
  // four cases hold the reason constant across both retryable values (well, as far as
  // `failed` is concerned) so a route that started reading `reason` instead of
  // `retryable` would still pass the naive cases and only fail here.
  it("500s a retryable refusal (n8n retrying is safe — no row was inserted yet)", async () => {
    h.runLeadFormIntake.mockResolvedValue({
      status: "refused",
      reason: "failed",
      retryable: true,
    });
    const res = await POST(authed(SECRET));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ ok: false, error: "failed" });
  });

  it("200s audit_unavailable when NOT retryable — the lead row already exists", async () => {
    h.runLeadFormIntake.mockResolvedValue({
      status: "refused",
      reason: "audit_unavailable",
      retryable: false,
    });
    const res = await POST(authed(SECRET));
    // NOT a 5xx: that would make n8n retry, hit the duplicate branch, and record a
    // silent "success" while nobody was ever messaged — see the route's comment.
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: false,
      error: "audit_unavailable",
    });
  });

  it("200s not_configured when NOT retryable — same reasoning, different reason string", async () => {
    h.runLeadFormIntake.mockResolvedValue({
      status: "refused",
      reason: "not_configured",
      retryable: false,
    });
    const res = await POST(authed(SECRET));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: false, error: "not_configured" });
  });

  it("200s a non-retryable generic failure (the unreadable-duplicate case)", async () => {
    h.runLeadFormIntake.mockResolvedValue({
      status: "refused",
      reason: "failed",
      retryable: false,
    });
    const res = await POST(authed(SECRET));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: false, error: "failed" });
  });
});

describe("POST /api/leads/from-lead-form — declared monthly pay", () => {
  it("passes a declared figure through to the intake sequence", async () => {
    const res = await POST(authed(SECRET, validBody({ monthlyPay: "3,000" })));
    expect(res.status).toBe(200);
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.objectContaining({ declaredMonthlyPay: 3000 }),
    );
  });

  it("accepts a JSON number, unlike `mobile`", async () => {
    // A numeric money cell has lost NOTHING (3000 and "3,000" are the same figure),
    // whereas a numeric phone cell has already lost its leading "+" in the sheet.
    // That asymmetry is why this field accepts what that one refuses.
    const res = await POST(authed(SECRET, validBody({ monthlyPay: 3000 })));
    expect(res.status).toBe(200);
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.objectContaining({ declaredMonthlyPay: 3000 }),
    );
  });

  it("leaves the figure undefined when the form did not ask", async () => {
    // The earnings question is newer than this route, so an absent value is normal and
    // must not block a real lead. Undefined, not 0 — the intake sequence reads it as
    // "never asked" and sends the upload link.
    for (const body of [
      validBody(),
      validBody({ monthlyPay: "" }),
      validBody({ monthlyPay: null }),
    ]) {
      h.runLeadFormIntake.mockClear();
      const res = await POST(authed(SECRET, body));
      expect(res.status).toBe(200);
      const input = h.runLeadFormIntake.mock.calls[0]?.[0] as {
        declaredMonthlyPay?: number;
      };
      expect(input.declaredMonthlyPay).toBeUndefined();
    }
  });

  it("refuses a present-but-unusable figure rather than dropping it", async () => {
    // Dropping it would capture the lead, message them, and silently say nothing about
    // money — the entire premise of the campaign — with nothing reporting it. Refusing
    // is retry-safe because nothing has been inserted at this point.
    for (const bad of ["not a number", true, {}, "0", "-500", 0, -1]) {
      h.runLeadFormIntake.mockClear();
      const res = await POST(authed(SECRET, validBody({ monthlyPay: bad })));
      expect(res.status).toBe(400);
      expect(h.runLeadFormIntake).not.toHaveBeenCalled();
    }
  });

  it("does not refuse a figure that merely trips the VAT gate", async () => {
    // £8,000/month grosses past £90k, which is a HANDLED outcome on the estimate page
    // (it shows the gate and offers a human), not a bad submission. A ceiling here
    // would throw away a real lead over a figure the product knows what to do with.
    const res = await POST(authed(SECRET, validBody({ monthlyPay: 8000 })));
    expect(res.status).toBe(200);
    expect(h.runLeadFormIntake).toHaveBeenCalledWith(
      expect.objectContaining({ declaredMonthlyPay: 8000 }),
    );
  });
});
