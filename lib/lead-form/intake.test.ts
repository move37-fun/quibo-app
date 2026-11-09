import { beforeEach, describe, expect, it, vi } from "vitest";
import { TAX_YEAR } from "@/config/tax-rates";
import { UPLOAD_TOKEN_TTL_HOURS } from "@/config/uploads";
import { declaredEstimateFrom } from "@/lib/estimate/declared-estimate";
import { formatGBP } from "@/lib/format";
import { LEAD_FORM_PRODUCT } from "@/lib/lead-form/source";

/**
 * Every collaborator is mocked: this sequence talks to Supabase, Twilio and the audit
 * trail, and the properties worth testing are all about ORDER and BRANCHING, none of
 * which need a network.
 *
 * The load-bearing cases are the four invariants:
 *   1. a repeat leadgen id is recognised and NOT messaged again,
 *   2. an unwritable audit row withholds the link,
 *   3. a failed send still keeps the lead and the link, and
 *   4. an unmentioned WhatsApp channel leaves whatsappOptIn UNDEFINED (never false)
 *      AND sends nothing — `null` is allowed by the decline rule, so the stored
 *      column on its own would let the whole batch be messaged.
 */
const h = vi.hoisted(() => ({
  /** Environment the estimate-link builder reads BASE_URL from. */
  env: {} as Record<string, string | undefined>,
  account: { ok: true, userId: "user-1" } as {
    ok: boolean;
    userId?: string;
    reason?: "exists" | "not_configured" | "failed";
  },
  save: vi.fn(),
  createUploadLink: vi.fn(),
  createAdPaymentLink: vi.fn(),
  logAdminAction: vi.fn(),
  sendWhatsAppTemplate: vi.fn(),
  sendWhatsAppMessage: vi.fn(),
  templateSid: "HX_intake" as string | undefined,
  adPaymentTemplateSid: "HX_ad_payment" as string | undefined,
  /**
   * The three-variable template that quotes a refund range. UNDEFINED BY DEFAULT, so
   * every test that does not opt in asserts the pre-routing behaviour — which is what
   * pins the guarantee that an unset LEAD_FORM_ESTIMATE_TEMPLATE_SID changes nothing.
   */
  estimateTemplateSid: undefined as string | undefined,
  /** Rows the shared opt-in lookup sees — the real filter and merge run over them. */
  leadRows: [] as {
    id: string;
    mobile: string | null;
    whatsapp_opt_in: boolean | null;
  }[],
  /**
   * Newest-first consent events for the number, feeding the suppression half of the
   * opt-in lookup. Empty by default so these tests keep exercising the `leads` merge.
   */
  consentEvents: [] as { new_state: boolean | null }[],
  /** Captures the whatsapp_messages insert, and lets a test fail it. */
  messageInsert: vi.fn(),
  messageInsertResult: { data: { id: "msg-1" }, error: null } as {
    data: { id: string } | null;
    error: { message: string } | null;
  },
}));

vi.mock("@/lib/env", () => ({ readEnv: (key: string) => h.env[key] }));
vi.mock("@/lib/auth/customer-account", () => ({
  createCustomerAccount: async () => h.account,
}));
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({ save: h.save }),
}));
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({ createUploadLink: h.createUploadLink }),
}));
vi.mock("@/lib/billing/ad-payment-link", () => ({
  createAdPaymentLink: (...args: unknown[]) => h.createAdPaymentLink(...args),
}));
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => h.logAdminAction(entry),
}));
vi.mock("@/lib/whatsapp/send", () => ({
  sendWhatsAppTemplate: (...args: unknown[]) => h.sendWhatsAppTemplate(...args),
  sendWhatsAppMessage: (...args: unknown[]) => h.sendWhatsAppMessage(...args),
  senderE164: () => "+447700900000",
}));
vi.mock("@/config/lead-form", () => ({
  intakeTemplateSid: () => h.templateSid,
  adPaymentTemplateSid: () => h.adPaymentTemplateSid,
  estimateTemplateSid: () => h.estimateTemplateSid,
}));
// Only the CLIENT is faked: whatsAppOptInFor and whatsAppSendAllowed run for real, so
// the decline-wins merge is actually exercised rather than assumed.
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: (table: string) => {
      if (table === "whatsapp_messages") {
        return {
          insert: (row: unknown) => {
            h.messageInsert(row);
            return {
              select: () => ({ single: async () => h.messageInsertResult }),
            };
          },
        };
      }
      if (table === "whatsapp_consent_events") {
        // Suppression half of the opt-in lookup: newest consent event for the number.
        // Empty by default, so these tests keep exercising the `leads`-backed merge.
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: async () => ({ data: h.consentEvents, error: null }),
              }),
            }),
          }),
        };
      }
      return { select: async () => ({ data: h.leadRows, error: null }) };
    },
  }),
}));

import { type LeadFormIntakeInput, runLeadFormIntake } from "./intake";

const LEAD_ID = "3f2a9c10-5b7e-4d21-8a6f-1c9b0e4d7a52";
const LINK = "https://quibo.co.uk/upload/tok-1";
const DOCUMENTS_LINK = `${LINK}/documents`;

const input: LeadFormIntakeInput = {
  leadgenId: "l:1234567890",
  name: "Dave Plumber",
  mobile: "+447911123456",
  email: "dave@example.com",
  batchId: "batch-1",
  campaign: "Quibo_UK_Leads",
  ref: "fb",
  whatsappNamedInConsent: true,
};

beforeEach(() => {
  h.env = { BASE_URL: "https://quibo.co.uk" };
  h.account = { ok: true, userId: "user-1" };
  h.templateSid = "HX_intake";
  h.adPaymentTemplateSid = "HX_ad_payment";
  h.estimateTemplateSid = undefined;
  h.save.mockReset().mockResolvedValue({ ok: true, id: LEAD_ID });
  h.createUploadLink.mockReset().mockResolvedValue({ ok: true, link: LINK });
  h.createAdPaymentLink.mockReset().mockResolvedValue({
    token: "payment-token",
    url: "https://quibo.co.uk/cis-refund-upfront/payment-token",
  });
  h.logAdminAction.mockReset().mockResolvedValue(true);
  h.sendWhatsAppTemplate
    .mockReset()
    .mockResolvedValue({ ok: true, sid: "SM1" });
  // No row on file for this lead: "never asked", which allows.
  h.leadRows = [];
  h.messageInsert.mockReset();
  h.messageInsertResult = { data: { id: "msg-1" }, error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("runLeadFormIntake", () => {
  it("sends the £49 payment link and never mints an upload token before payment", async () => {
    const result = await runLeadFormIntake({ ...input, offer: "upfront_49" });
    expect(result).toMatchObject({
      status: "created",
      link: "https://quibo.co.uk/cis-refund-upfront/payment-token",
    });
    expect(h.save).toHaveBeenCalledWith(
      expect.objectContaining({ cohort: "ad-upfront-49" }),
    );
    expect(h.createUploadLink).not.toHaveBeenCalled();
    expect(h.createAdPaymentLink).toHaveBeenCalledWith(LEAD_ID, "upfront_49");
    expect(h.sendWhatsAppTemplate).toHaveBeenCalledWith(
      "+447911123456",
      "HX_ad_payment",
      {
        "1": "Dave",
        "2": "https://quibo.co.uk/cis-refund-upfront/payment-token",
      },
    );
  });

  it("sends the £49 ad's approved refund template with its payment link", async () => {
    const result = await runLeadFormIntake({
      ...input,
      offer: "upfront_49",
      declaredMonthlyPay: 3000,
      adTemplates: {
        estimateSid: "meta:lead_form_intake_refund_49_v1:en",
        offer: "upfront_49",
      },
    });
    expect(result.status).toBe("created");
    expect(h.sendWhatsAppTemplate).toHaveBeenCalledWith(
      input.mobile,
      "meta:lead_form_intake_refund_49_v1:en",
      {
        "1": "Dave",
        "2": expect.stringContaining("£"),
        "3": "https://quibo.co.uk/cis-refund-upfront/payment-token",
      },
    );
  });

  it("does not send a second £149 payment link for a repeated leadgen id", async () => {
    const first = await runLeadFormIntake({ ...input, offer: "guided_149" });
    expect(first.status).toBe("created");
    h.save.mockResolvedValueOnce({
      ok: false,
      duplicateEvidenceRef: true,
      id: LEAD_ID,
    });
    const second = await runLeadFormIntake({ ...input, offer: "guided_149" });
    expect(second).toEqual({ status: "duplicate", leadId: LEAD_ID });
    expect(h.createAdPaymentLink).toHaveBeenCalledTimes(1);
    expect(h.sendWhatsAppTemplate).toHaveBeenCalledTimes(1);
  });

  it("withholds a new payment link when its audit row cannot be saved", async () => {
    h.logAdminAction.mockResolvedValue(false);
    const result = await runLeadFormIntake({ ...input, offer: "upfront_49" });
    expect(result).toMatchObject({
      status: "refused",
      reason: "audit_unavailable",
      retryable: false,
    });
    expect(h.sendWhatsAppTemplate).not.toHaveBeenCalled();
  });
  it("captures the lead, mints a link, audits it, then sends", async () => {
    const result = await runLeadFormIntake(input);

    expect(result).toEqual({
      status: "created",
      leadId: LEAD_ID,
      link: DOCUMENTS_LINK,
      messageSent: true,
    });

    // Server-determined provenance — never taken from the caller, for the same reason
    // /api/leads hardcodes them: a caller able to name its own consent method could
    // claim its consent came from somewhere it didn't.
    expect(h.save).toHaveBeenCalledWith(
      expect.objectContaining({
        // "other", the value the imported Meta rows already carry: these subbies never
        // chose a trade. Asserted because it is the one value that departs from the plan.
        product: LEAD_FORM_PRODUCT,
        source: "meta_lead_ads",
        consentMethod: "meta_lead_form",
        consentEvidenceRef: "l:1234567890",
        importBatchId: "batch-1",
        campaign: "Quibo_UK_Leads",
        ref: "fb",
        consent: true,
        taxYear: TAX_YEAR,
        taxYearSource: "assumed",
      }),
    );

    expect(h.sendWhatsAppTemplate).toHaveBeenCalledWith(
      "+447911123456",
      "HX_intake",
      { "1": "Dave", "2": DOCUMENTS_LINK },
    );
  });

  it("stores a trusted presentation marker without assigning a paid billing cohort", async () => {
    await runLeadFormIntake({ ...input, marketingOffer: "when_ready_99" });
    expect(h.save).toHaveBeenCalledWith(
      expect.objectContaining({
        marketingOffer: "when_ready_99",
        cohort: undefined,
      }),
    );
  });

  // THE test of this task. The partial unique index leads_consent_evidence_ref_key
  // rejects the second insert; that rejection is the SIGNAL, not an error to paper over.
  it("does not message the same leadgen id twice", async () => {
    h.save.mockResolvedValueOnce({ ok: true, id: LEAD_ID });
    const first = await runLeadFormIntake(input);
    expect(first).toMatchObject({ status: "created", messageSent: true });

    h.save.mockResolvedValueOnce({
      ok: false,
      duplicateEvidenceRef: true,
      id: LEAD_ID,
    });
    const second = await runLeadFormIntake(input);

    expect(second).toEqual({ status: "duplicate", leadId: LEAD_ID });
    expect(h.sendWhatsAppTemplate).toHaveBeenCalledTimes(1);
    // Nor a second link: a duplicate must not leave a live credential behind either.
    expect(h.createUploadLink).toHaveBeenCalledTimes(1);
  });

  // A duplicate whose existing row could not be re-read still must not send. It is
  // reported as a refusal rather than a duplicate so `leadId` is never a lie.
  it("refuses rather than inventing a lead id for an unreadable duplicate", async () => {
    h.save.mockResolvedValue({ ok: false, duplicateEvidenceRef: true });

    // The row exists (this IS a duplicate) — a retry re-hits this same branch and
    // never sends, so it must NOT be marked retryable.
    expect(await runLeadFormIntake(input)).toEqual({
      status: "refused",
      reason: "failed",
      retryable: false,
    });
    expect(h.sendWhatsAppTemplate).not.toHaveBeenCalled();
  });

  // THE retryable=true case, and the ONLY one: no row was inserted, so a retry is a
  // normal, safe fresh attempt. Every other `refused` return happens after a row
  // exists and must be retryable: false — see the other cases in this block.
  it("marks a pre-insert save failure retryable — the one case where a retry can heal it", async () => {
    h.save.mockResolvedValue({ ok: false, error: "nope" });

    expect(await runLeadFormIntake(input)).toEqual({
      status: "refused",
      reason: "failed",
      retryable: true,
    });
    expect(h.createUploadLink).not.toHaveBeenCalled();
    expect(h.sendWhatsAppTemplate).not.toHaveBeenCalled();
  });

  it("reports an unconfigured link mint distinctly from a failed one, neither retryable", async () => {
    h.createUploadLink.mockResolvedValue({
      ok: false,
      reason: "not_configured",
    });
    // Both happen AFTER the insert (only the mint failed), so both are retryable:
    // false — a retry would re-hit the duplicate branch and never send.
    expect(await runLeadFormIntake(input)).toEqual({
      status: "refused",
      reason: "not_configured",
      retryable: false,
    });

    h.createUploadLink.mockResolvedValue({ ok: false, reason: "not_found" });
    expect(await runLeadFormIntake(input)).toEqual({
      status: "refused",
      reason: "failed",
      retryable: false,
    });

    expect(h.logAdminAction).not.toHaveBeenCalled();
    expect(h.sendWhatsAppTemplate).not.toHaveBeenCalled();
  });

  // Fail-closed, matching the three routes that hand out a credential (file-url,
  // login-link, cis-documents/link): no trail, no disclosure.
  it("withholds the link when the audit row cannot be written, not retryable", async () => {
    h.logAdminAction.mockResolvedValue(false);

    // The lead row already exists, so a retry re-hits the duplicate branch and never
    // sends — retryable: false.
    expect(await runLeadFormIntake(input)).toEqual({
      status: "refused",
      reason: "audit_unavailable",
      retryable: false,
    });
    expect(h.sendWhatsAppTemplate).not.toHaveBeenCalled();
  });

  it("audits the mint against no human actor, with no credential in the metadata", async () => {
    await runLeadFormIntake(input);

    expect(h.logAdminAction).toHaveBeenCalledWith({
      action: "upload_link_generated",
      actor: null,
      subjectType: "lead",
      subjectId: LEAD_ID,
      leadId: LEAD_ID,
      metadata: {
        ttlHours: UPLOAD_TOKEN_TTL_HOURS,
        via: "lead_form_automation",
      },
    });
    expect(JSON.stringify(h.logAdminAction.mock.calls[0])).not.toContain(LINK);
  });

  // A send failure must never destroy a captured lead or a minted link.
  it("keeps the lead and the link when the send fails", async () => {
    h.sendWhatsAppTemplate.mockResolvedValue({
      ok: false,
      error: "Twilio 400",
    });

    expect(await runLeadFormIntake(input)).toEqual({
      status: "created",
      leadId: LEAD_ID,
      link: DOCUMENTS_LINK,
      messageSent: false,
    });
  });

  it("keeps the lead when no template is configured, and does not send", async () => {
    h.templateSid = undefined;

    expect(await runLeadFormIntake(input)).toEqual({
      status: "created",
      leadId: LEAD_ID,
      link: DOCUMENTS_LINK,
      messageSent: false,
    });
    expect(h.sendWhatsAppTemplate).not.toHaveBeenCalled();
  });

  it("uses the server-selected ad template throughout the intake sequence", async () => {
    h.templateSid = "HX_legacy";
    const result = await runLeadFormIntake({
      ...input,
      adTemplates: { fallbackSid: "HX_ad_1" },
    });
    expect(result).toMatchObject({ status: "created", messageSent: true });
    expect(h.sendWhatsAppTemplate).toHaveBeenCalledWith(
      input.mobile,
      "HX_ad_1",
      { "1": "Dave", "2": DOCUMENTS_LINK },
    );
  });

  // THREE-STATE, and the absent case is the point: false means WITHDRAWN, so a form
  // that simply never mentioned WhatsApp must leave this undefined (never asked), not
  // false.
  //
  // ⚠️ THE STORED COLUMN IS ONLY HALF OF IT. This test used to assert the column and
  // nothing else, which is how the suite stayed green over a sender that messaged the
  // whole batch anyway: `null` is DELIBERATELY allowed by whatsAppSendAllowed (it is
  // the right answer for the imported cohorts), so recording "never asked" correctly
  // and then sending is exactly what the code did. The send assertion below is the
  // half that has to hold.
  it("leaves whatsappOptIn undefined, AND sends nothing, when the form's consent never named WhatsApp", async () => {
    const result = await runLeadFormIntake({
      ...input,
      whatsappNamedInConsent: false,
    });

    const saved = h.save.mock.calls[0][0] as Record<string, unknown>;
    expect(saved.whatsappOptIn).toBeUndefined();
    expect(saved).not.toHaveProperty("whatsappOptIn", false);

    // No permission to open the channel at all — so the send must not have been
    // attempted, while the lead and the link survive for a human to follow up on a
    // channel the wording DID cover.
    expect(h.sendWhatsAppTemplate).not.toHaveBeenCalled();
    expect(result).toEqual({
      status: "created",
      leadId: LEAD_ID,
      link: DOCUMENTS_LINK,
      messageSent: false,
    });
  });

  it("records the opt-in when the form's consent did name WhatsApp", async () => {
    await runLeadFormIntake(input);

    expect(h.save.mock.calls[0][0]).toMatchObject({ whatsappOptIn: true });
  });

  // A missing account is a lost convenience, not a lost lead: the subbie can still
  // upload through the token and sign in later.
  it("continues the intake when the auth account cannot be created", async () => {
    h.account = { ok: false, reason: "failed" };

    expect(await runLeadFormIntake(input)).toMatchObject({
      status: "created",
      messageSent: true,
    });
  });

  // The only UNATTENDED sender in the app, so the one that most needs the rule: a
  // recorded decline on ANY row matching the lead id or the normalised number wins.
  it("does not message a phone number that is on file as declined", async () => {
    h.leadRows = [
      { id: "some-other-lead", mobile: "07911 123456", whatsapp_opt_in: false },
    ];

    // Not a refusal of the service: a decline withdraws ONE channel, so the lead and
    // the link must survive exactly as they do after a Twilio failure.
    expect(await runLeadFormIntake(input)).toEqual({
      status: "created",
      leadId: LEAD_ID,
      link: DOCUMENTS_LINK,
      messageSent: false,
    });
    expect(h.sendWhatsAppTemplate).not.toHaveBeenCalled();
  });

  it("does not message a lead id that is on file as declined", async () => {
    h.leadRows = [{ id: LEAD_ID, mobile: null, whatsapp_opt_in: false }];

    expect(await runLeadFormIntake(input)).toMatchObject({
      status: "created",
      messageSent: false,
    });
    expect(h.sendWhatsAppTemplate).not.toHaveBeenCalled();
  });

  // "Never asked" and "opted in" both allow — only an explicit false refuses, or every
  // legacy lead would silently stop being reachable.
  it("still messages when the record says opted in, or says nothing", async () => {
    h.leadRows = [
      { id: LEAD_ID, mobile: "07911 123456", whatsapp_opt_in: true },
    ];
    expect(await runLeadFormIntake(input)).toMatchObject({ messageSent: true });

    h.leadRows = [
      { id: LEAD_ID, mobile: "07911 123456", whatsapp_opt_in: null },
    ];
    expect(await runLeadFormIntake(input)).toMatchObject({ messageSent: true });
  });

  // consent_at is documented as the FORM-SUBMISSION moment, and the imported Meta rows
  // hold real ones — so a processing time here would be indistinguishable from a
  // submission time in the same column.
  it("records the form's own submission time when the caller supplies it", async () => {
    await runLeadFormIntake({
      ...input,
      consentAt: "2026-08-28T09:15:00.000Z",
    });

    expect(h.save.mock.calls[0][0]).toMatchObject({
      consentAt: "2026-08-28T09:15:00.000Z",
    });
  });

  it("falls back to now when the caller has no submission time", async () => {
    const before = Date.now();
    await runLeadFormIntake(input);

    const { consentAt } = h.save.mock.calls[0][0] as { consentAt: string };
    expect(Date.parse(consentAt)).toBeGreaterThanOrEqual(before);
  });

  it("greets by first name, falling back to the whole name", async () => {
    await runLeadFormIntake({ ...input, name: "Dave" });

    expect(h.sendWhatsAppTemplate).toHaveBeenCalledWith(
      "+447911123456",
      "HX_intake",
      { "1": "Dave", "2": DOCUMENTS_LINK },
    );
  });
});

/**
 * The send used to be fire-and-forget: Twilio delivered a real message to a real
 * person and nothing in the database recorded it, so the admin lead page's
 * WhatsApp/SMS card — which reads `whatsapp_messages` filtered on `lead_id` — was
 * always empty, staff could not reply (the 24-hour window is measured over these
 * rows), and every delivery receipt was discarded because /api/twilio/status only
 * ever UPDATEs a row matched on `twilio_sid`.
 *
 * The old suite passed throughout, because it only ever asserted the returned
 * `messageSent` boolean. These assert the ROW.
 */
describe("runLeadFormIntake message recording", () => {
  it("records the delivered message so the admin dashboard can show it", async () => {
    h.sendWhatsAppTemplate.mockResolvedValue({
      ok: true,
      sid: "SM123",
      status: "queued",
      body: "Hi Dave, it's Quibo — ...",
    });

    await runLeadFormIntake(input);

    expect(h.messageInsert).toHaveBeenCalledTimes(1);
    expect(h.messageInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        lead_id: LEAD_ID,
        direction: "outbound",
        channel: "whatsapp",
        to_number: input.mobile,
        // Twilio's RENDERED text — the app holds no local copy of the template
        // wording to reconstruct it from.
        body: "Hi Dave, it's Quibo — ...",
        // The key /api/twilio/status matches delivery receipts on. Without it the
        // message can never move past "queued".
        twilio_sid: "SM123",
        status: "queued",
      }),
    );
  });

  it("writes a message_sent audit row naming the automation and the template", async () => {
    await runLeadFormIntake(input);

    const sent = h.logAdminAction.mock.calls
      .map((call) => call[0] as Record<string, unknown>)
      .find((entry) => entry.action === "message_sent");

    expect(sent).toMatchObject({
      action: "message_sent",
      // No human actor: nothing in the trail may imply a member of staff sent it.
      actor: null,
      subjectType: "message",
      leadId: LEAD_ID,
    });
    expect(sent?.metadata).toMatchObject({
      channel: "whatsapp",
      persisted: true,
      templateSid: "HX_intake",
      via: "lead_form_automation",
    });
  });

  it("records nothing when the send failed", async () => {
    h.sendWhatsAppTemplate.mockResolvedValue({ ok: false, error: "nope" });

    const result = await runLeadFormIntake(input);

    expect(result).toMatchObject({ messageSent: false });
    // An outbound row here would show a message that never arrived AND open the
    // 24-hour reply window off a delivery that never happened.
    expect(h.messageInsert).not.toHaveBeenCalled();
  });

  it("still reports the message as SENT when the row could not be persisted", async () => {
    h.messageInsertResult = { data: null, error: { message: "boom" } };

    const result = await runLeadFormIntake(input);

    // Load-bearing: `messageSent` describes what TWILIO did, never what the database
    // did. Reporting false here would make n8n mark the sheet row for manual send and
    // a human would message the same subbie a second time.
    expect(result).toMatchObject({ status: "created", messageSent: true });

    // The audit row is the backstop, and must say the message row did not survive.
    const sent = h.logAdminAction.mock.calls
      .map((call) => call[0] as Record<string, unknown>)
      .find((entry) => entry.action === "message_sent");
    expect(sent?.metadata).toMatchObject({
      persisted: false,
      to: input.mobile,
    });
  });
});

/**
 * Which page of the tokenised journey the WhatsApp link opens. Ordinary leads go
 * straight to Documents; gated outcomes keep the explanatory estimate page. Both
 * links use the SAME token, so revocation closes both doors.
 */
describe("runLeadFormIntake — which link is sent", () => {
  const ESTIMATE_LINK = "https://quibo.co.uk/estimate/tok-1";

  beforeEach(() => {
    // The mint now hands back its token so a second surface can be linked without
    // minting again.
    h.createUploadLink.mockResolvedValue({
      ok: true,
      link: LINK,
      token: "tok-1",
    });
  });

  it("sends the documents link when a positive monthly figure was declared", async () => {
    await runLeadFormIntake({ ...input, declaredMonthlyPay: 3000 });

    expect(h.sendWhatsAppTemplate).toHaveBeenCalledWith(
      "+447911123456",
      "HX_intake",
      { "1": "Dave", "2": DOCUMENTS_LINK },
    );
    // The SAME token as the upload link, not a second credential.
    expect(DOCUMENTS_LINK).toBe(`${LINK}/documents`);
    expect(h.createUploadLink).toHaveBeenCalledTimes(1);
  });

  it("reports the documents link back to n8n for the Sheet write-back", async () => {
    // What n8n writes into the sheet is what a human follows up with by hand. A sheet
    // link that disagreed with the message would send them to a different page.
    const result = await runLeadFormIntake({
      ...input,
      declaredMonthlyPay: 3000,
    });
    expect(result).toMatchObject({ status: "created", link: DOCUMENTS_LINK });
  });

  it("stores the declared figure on the lead", async () => {
    await runLeadFormIntake({ ...input, declaredMonthlyPay: 3000 });
    expect(h.save).toHaveBeenCalledWith(
      expect.objectContaining({ declaredMonthlyPay: 3000 }),
    );
  });

  it("sends the documents link when the form never asked for pay", async () => {
    const result = await runLeadFormIntake(input);

    expect(h.sendWhatsAppTemplate).toHaveBeenCalledWith(
      "+447911123456",
      "HX_intake",
      { "1": "Dave", "2": DOCUMENTS_LINK },
    );
    expect(result).toMatchObject({ link: DOCUMENTS_LINK });
    // Never false — "never asked" and "withdrawn" are different states, and only one
    // of them is a withdrawal.
    expect(h.save).toHaveBeenCalledWith(
      expect.objectContaining({ declaredMonthlyPay: undefined }),
    );
  });

  it("uses the minted upload link to build the documents link", async () => {
    h.env = {};
    const result = await runLeadFormIntake({
      ...input,
      declaredMonthlyPay: 3000,
    });
    expect(result).toMatchObject({ status: "created", link: DOCUMENTS_LINK });
  });

  it("keeps the estimate gate for an out-of-scope pay figure", async () => {
    const result = await runLeadFormIntake({
      ...input,
      declaredMonthlyPay: 6000,
    });
    expect(result).toMatchObject({ status: "created", link: ESTIMATE_LINK });
  });

  it("keeps the token out of the audit trail", async () => {
    // The token is the credential — it authorises uploading this subbie's UTR, NI
    // number and identity documents. A trail carrying it becomes a way in rather than
    // a record of one, so the mint row carries the lifetime and the origin only.
    await runLeadFormIntake({ ...input, declaredMonthlyPay: 3000 });

    const minted = h.logAdminAction.mock.calls
      .map((call) => call[0] as Record<string, unknown>)
      .find((entry) => entry.action === "upload_link_generated");
    expect(minted?.metadata).toEqual({
      ttlHours: UPLOAD_TOKEN_TTL_HOURS,
      via: "lead_form_automation",
    });
    expect(JSON.stringify(minted)).not.toContain("tok-1");
  });
});

/**
 * The routing driven through the real sequence, with the real engine behind it — the
 * per-outcome mapping is unit-tested in lib/lead-form/intake-template.test.ts, so what
 * these add is that `declaredMonthlyPay` actually reaches it and that the chosen
 * template (not the configured default) is what gets sent and audited.
 */
describe("runLeadFormIntake — which template is sent", () => {
  const ESTIMATE_LINK = "https://quibo.co.uk/estimate/tok-1";

  beforeEach(() => {
    h.createUploadLink.mockResolvedValue({
      ok: true,
      link: LINK,
      token: "tok-1",
    });
    // Opt IN to the range-quoting template; every other test leaves it unset.
    h.estimateTemplateSid = "HX_estimate";
  });

  it("quotes the calculated range when the declared pay produces one", async () => {
    await runLeadFormIntake({ ...input, declaredMonthlyPay: 3000 });

    // Derived from the engine, never hardcoded: this is the same call the estimate
    // page makes, so the assertion breaks if the two ever stop agreeing.
    const outcome = declaredEstimateFrom("3000");
    if (outcome.kind !== "estimate") throw new Error("fixture must estimate");

    expect(h.sendWhatsAppTemplate).toHaveBeenCalledWith(
      "+447911123456",
      "HX_estimate",
      {
        "1": "Dave",
        "2": `${formatGBP(outcome.estimate.low)} - ${formatGBP(outcome.estimate.high)}`,
        "3": DOCUMENTS_LINK,
      },
    );
  });

  it("keeps the figure-free template for a VAT-gated lead", async () => {
    // £6,000/month is the £90k threshold — out of scope for a self-serve figure. They
    // still get a message, and still get the estimate link, because the page they land
    // on is what shows them the gate and offers a human.
    await runLeadFormIntake({ ...input, declaredMonthlyPay: 6000 });

    expect(h.sendWhatsAppTemplate).toHaveBeenCalledWith(
      "+447911123456",
      "HX_intake",
      { "1": "Dave", "2": ESTIMATE_LINK },
    );
  });

  it("keeps the figure-free template and sends the documents link when the form never asked", async () => {
    await runLeadFormIntake(input);

    expect(h.sendWhatsAppTemplate).toHaveBeenCalledWith(
      "+447911123456",
      "HX_intake",
      { "1": "Dave", "2": DOCUMENTS_LINK },
    );
  });

  it("audits the template that actually went out, not the configured default", async () => {
    // With two possible templates the audit row's `templateSid` is the only durable
    // record of whether this subbie was quoted a figure — sendAuditMetadata stores the
    // body's LENGTH and never its text.
    await runLeadFormIntake({ ...input, declaredMonthlyPay: 3000 });

    const sent = h.logAdminAction.mock.calls
      .map(
        ([entry]) =>
          entry as { action?: string; metadata?: Record<string, unknown> },
      )
      .find((entry) => entry.action === "message_sent");

    expect(sent?.metadata?.templateSid).toBe("HX_estimate");
  });
});

describe("Meta staging session intake", () => {
  beforeEach(() => {
    h.env = {
      BASE_URL: "https://staging.quibo.co.uk",
      WHATSAPP_PROVIDER: "meta",
      META_WHATSAPP_SESSION_INTAKE: "true",
      META_WHATSAPP_PHONE_NUMBER_ID: "1156673040873524",
      META_WHATSAPP_FROM: "+447414145403",
      META_WHATSAPP_BUSINESS_ACCOUNT_ID: "1140247398511626",
      SUPABASE_URL: "https://jrfyfzmvrepjnlefimwm.supabase.co",
    };
    h.sendWhatsAppMessage.mockReset().mockResolvedValue({
      ok: true,
      sid: "meta:wamid.test",
      status: "accepted",
      body: "Synthetic intake link",
    });
  });
  it("uses session text and records it, while leaving templates unused", async () => {
    expect(await runLeadFormIntake(input)).toMatchObject({ messageSent: true });
    expect(h.sendWhatsAppMessage).toHaveBeenCalledWith(
      input.mobile,
      `Dave, here is your Quibo link: ${DOCUMENTS_LINK}`,
    );
    expect(h.sendWhatsAppTemplate).not.toHaveBeenCalled();
    expect(h.messageInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        twilio_sid: "meta:wamid.test",
        body: "Synthetic intake link",
      }),
    );
  });
  it("still refuses an intake whose consent did not name WhatsApp", async () => {
    expect(
      await runLeadFormIntake({ ...input, whatsappNamedInConsent: false }),
    ).toMatchObject({ messageSent: false });
    expect(h.sendWhatsAppMessage).not.toHaveBeenCalled();
  });
  it("still honours a recorded STOP", async () => {
    h.leadRows = [
      { id: LEAD_ID, mobile: input.mobile, whatsapp_opt_in: false },
    ];
    expect(await runLeadFormIntake(input)).toMatchObject({
      messageSent: false,
    });
    expect(h.sendWhatsAppMessage).not.toHaveBeenCalled();
  });
  it("preserves the captured lead when the actual reply window is closed", async () => {
    h.sendWhatsAppMessage.mockResolvedValue({ ok: false });
    expect(await runLeadFormIntake(input)).toMatchObject({
      status: "created",
      messageSent: false,
    });
    expect(h.messageInsert).not.toHaveBeenCalled();
  });
});
