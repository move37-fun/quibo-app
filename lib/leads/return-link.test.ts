import { inspect } from "node:util";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `sendReturnLink` texts a RETURNING subbie the link back into the journey they
 * already started. It is reachable by anyone who can POST a guessed email address,
 * so the properties under test are as much about what it REFUSES to disclose as
 * about what it sends.
 */
const h = vi.hoisted(() => ({
  env: {} as Record<string, string | undefined>,
  lastReturnLinkSentAt: vi.fn<(leadId: string) => Promise<string | null>>(),
  recordReturnLinkSent: vi.fn<(leadId: string) => Promise<void>>(),
  findActiveTokenForLead: vi.fn<(leadId: string) => Promise<string | null>>(),
  createUploadLink:
    vi.fn<
      (
        leadId: string,
      ) => Promise<{ ok: boolean; token?: string; link?: string }>
    >(),
  sendSmsMessage:
    vi.fn<
      (to: string, body: string) => Promise<{ ok: boolean; error?: string }>
    >(),
  whatsAppOptInFor: vi.fn(),
  whatsAppSendAllowed: vi.fn(),
  logAdminAction: vi.fn<(entry: unknown) => Promise<boolean>>(),
}));

vi.mock("@/lib/env", () => ({ readEnv: (key: string) => h.env[key] }));

vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({
    lastReturnLinkSentAt: h.lastReturnLinkSentAt,
    recordReturnLinkSent: h.recordReturnLinkSent,
  }),
}));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findActiveTokenForLead: h.findActiveTokenForLead,
    createUploadLink: h.createUploadLink,
  }),
}));

vi.mock("@/lib/whatsapp/send", () => ({ sendSmsMessage: h.sendSmsMessage }));

vi.mock("@/lib/admin/audit", () => ({ logAdminAction: h.logAdminAction }));

// Stubbed ONLY so the "never consulted" assertion below is a real claim rather than
// an accident of these modules being awkward to import. See that test for why.
vi.mock("@/lib/whatsapp/opt-in-lookup", () => ({
  whatsAppOptInFor: h.whatsAppOptInFor,
}));
vi.mock("@/lib/whatsapp/opt-in", () => ({
  whatsAppSendAllowed: h.whatsAppSendAllowed,
}));

import { UPLOAD_TOKEN_TTL_HOURS } from "@/config/uploads";
import { maskMobile, sendReturnLink } from "@/lib/leads/return-link";

/**
 * ⚠️ THE STORED MOBILE IS FREE TEXT, AND THESE FIXTURES MUST KEEP SAYING SO.
 *
 * `leads.mobile` is free-text UK ("07…", "+44 7…", spaced) by design, and
 * `POST /api/leads` stores `body.mobile.trim()` raw — only the sibling
 * `from-lead-form` route normalises on write. Giving the existing lead an E.164
 * number here encoded the OTHER route's normalisation into a test of this one, which
 * is exactly how the send-to-a-national-number bug survived the suite: Twilio rejects
 * `07700 900123` with error 21211, and the response deliberately never varies on
 * `sent`, so the subbie was told their link had gone when nothing went.
 *
 * So: `MOBILE` is what is STORED, `DIALABLE` is what must reach Twilio.
 *
 * ⚠️ NOT an `07700 900xxx` number, which is Ofcom's range reserved for drama: it is
 * the obvious fixture, it is what this file used before, and `normalizeE164` rejects
 * it as invalid — so every send assertion below would pass vacuously on a lead that
 * can never be texted. `074xx` is a real, dialable mobile range.
 */
const MOBILE = "07400 900123";
const DIALABLE = "+447400900123";

beforeEach(() => {
  vi.clearAllMocks();
  h.env = { BASE_URL: "https://quibo.co.uk" };
  // Never sent before, and a token is already live: the ordinary returning subbie.
  h.lastReturnLinkSentAt.mockResolvedValue(null);
  h.recordReturnLinkSent.mockResolvedValue(undefined);
  h.findActiveTokenForLead.mockResolvedValue("tok_live");
  h.createUploadLink.mockResolvedValue({
    ok: true,
    token: "tok_fresh",
    link: "https://quibo.co.uk/upload/tok_fresh",
  });
  h.sendSmsMessage.mockResolvedValue({ ok: true });
  h.logAdminAction.mockResolvedValue(true);
});

describe("sendReturnLink", () => {
  it("sends the estimate link when a declared figure exists", async () => {
    // Money before documents: the subbie sees what they may be owed before being
    // asked for anything. Same rule lib/lead-form/intake.ts applies at capture.
    const result = await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: 3000,
    });

    // E.164, NOT the free-text form on the lead: Twilio gets `To` verbatim.
    expect(h.sendSmsMessage).toHaveBeenCalledWith(
      DIALABLE,
      expect.stringContaining("https://quibo.co.uk/estimate/tok_live"),
    );
    expect(result).toEqual({ sent: true, maskedMobile: "•••123" });
  });

  it("sends the upload link when no figure is on file", async () => {
    await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: null,
    });

    expect(h.sendSmsMessage).toHaveBeenCalledWith(
      DIALABLE,
      expect.stringContaining("https://quibo.co.uk/upload/tok_live"),
    );
  });

  it("reuses the live token rather than minting a second one", async () => {
    // Nothing dedupes unspent tokens and revocation is defined as closing every
    // door a token opens, so a needless second mint is a door revocation misses.
    await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: null,
    });

    expect(h.createUploadLink).not.toHaveBeenCalled();
  });

  it("mints a fresh token on the SAME lead when none is live", async () => {
    // Minting against a NEW lead is half the bug this whole stage exists to fix.
    h.findActiveTokenForLead.mockResolvedValue(null);

    await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: null,
    });

    expect(h.createUploadLink).toHaveBeenCalledWith("lead-1");
    expect(h.sendSmsMessage).toHaveBeenCalledWith(
      DIALABLE,
      expect.stringContaining("https://quibo.co.uk/upload/tok_fresh"),
    );
  });

  it("audits the mint, with the lifetime and the origin and nothing else", async () => {
    // The mint is auditable HERE even though createUploadLink writes no row of its
    // own: that omission is justified by the token never leaving the server, and on
    // this path it leaves by SMS. Precedent: lib/lead-form/intake.ts.
    h.findActiveTokenForLead.mockResolvedValue(null);

    await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: null,
    });

    expect(h.logAdminAction).toHaveBeenCalledWith({
      action: "upload_link_generated",
      // A bare null would mean "identity couldn't be resolved"; `systemActor` is
      // the only thing that tells that apart from a deliberate automatic run on
      // /admin/audit. This diverges from lib/lead-form/intake.ts on purpose.
      actor: null,
      systemActor: true,
      subjectType: "lead",
      subjectId: "lead-1",
      leadId: "lead-1",
      // Never the token, never either link, never the mobile.
      metadata: {
        ttlHours: UPLOAD_TOKEN_TTL_HOURS,
        via: "return_link_automation",
      },
    });
  });

  it("does not audit a generated link when it only reused a live token", async () => {
    // Nothing was generated, so recording that action would misdescribe the event.
    await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: null,
    });

    expect(h.logAdminAction).not.toHaveBeenCalled();
  });

  it("still sends and stamps when the audit write fails", async () => {
    // DELIBERATELY NOT FAIL-CLOSED, unlike intake.ts. This response is
    // success-shaped by design for non-enumeration, so withholding on a failed
    // audit write would promise a link that never went out.
    h.findActiveTokenForLead.mockResolvedValue(null);
    h.logAdminAction.mockResolvedValue(false);

    const result = await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: null,
    });

    expect(h.sendSmsMessage).toHaveBeenCalled();
    expect(h.recordReturnLinkSent).toHaveBeenCalledWith("lead-1");
    expect(result).toEqual({ sent: true, maskedMobile: "•••123" });
  });

  it("does not audit a mint whose send then failed", async () => {
    // The trail must never claim a disclosure that did not happen, which is why
    // the row is written after the send, exactly as the throttle stamp is.
    h.findActiveTokenForLead.mockResolvedValue(null);
    h.sendSmsMessage.mockResolvedValue({ ok: false, error: "Twilio down" });

    await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: null,
    });

    expect(h.logAdminAction).not.toHaveBeenCalled();
  });

  it("does not send when the token can be neither found nor minted", async () => {
    h.findActiveTokenForLead.mockResolvedValue(null);
    h.createUploadLink.mockResolvedValue({ ok: false });

    const result = await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: null,
    });

    expect(h.sendSmsMessage).not.toHaveBeenCalled();
    expect(h.recordReturnLinkSent).not.toHaveBeenCalled();
    expect(result).toEqual({ sent: false, maskedMobile: "•••123" });
  });

  it("does not send twice inside the throttle window", async () => {
    const fresh = await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: null,
    });
    vi.clearAllMocks();
    h.lastReturnLinkSentAt.mockResolvedValue(new Date().toISOString());

    const throttled = await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: null,
    });

    expect(h.sendSmsMessage).not.toHaveBeenCalled();
    // Byte-identical to a real send: a distinguishable throttle response is an
    // oracle telling anyone who can POST an address whether it is on file.
    expect(throttled).toEqual({ sent: true, maskedMobile: "•••123" });
    expect(throttled).toEqual(fresh);
  });

  it("sends again once the throttle window has passed", async () => {
    h.lastReturnLinkSentAt.mockResolvedValue(
      new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    );

    await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: null,
    });

    expect(h.sendSmsMessage).toHaveBeenCalled();
  });

  it("stamps the throttle only after the send succeeded", async () => {
    await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: null,
    });

    expect(h.recordReturnLinkSent).toHaveBeenCalledWith("lead-1");
  });

  it("does not stamp the throttle when the send failed", async () => {
    // Stamping up front would burn the window on a message that never left, and
    // the next attempt would then take the throttle branch and report success.
    h.sendSmsMessage.mockResolvedValue({ ok: false, error: "Twilio down" });

    const result = await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: null,
    });

    expect(h.recordReturnLinkSent).not.toHaveBeenCalled();
    expect(result).toEqual({ sent: false, maskedMobile: "•••123" });
  });

  it("never texts a lead with no mobile on file", async () => {
    const result = await sendReturnLink({
      leadId: "lead-1",
      mobile: null,
      declaredMonthlyPay: null,
    });

    expect(h.sendSmsMessage).not.toHaveBeenCalled();
    expect(h.findActiveTokenForLead).not.toHaveBeenCalled();
    expect(result).toEqual({ sent: false, maskedMobile: null });
  });

  it("normalises the stored free-text mobile to E.164 before sending", async () => {
    // `leads.mobile` is free text BY DESIGN and /api/leads stores it raw, so every
    // spelling a subbie can type in the capture form has to reach Twilio dialable.
    // Twilio posts `To` verbatim and rejects anything else with error 21211.
    for (const stored of [
      "07400 900123",
      "07400900123",
      "(07400) 900123",
      "+44 7400 900123",
    ]) {
      vi.clearAllMocks();
      h.lastReturnLinkSentAt.mockResolvedValue(null);
      h.findActiveTokenForLead.mockResolvedValue("tok_live");
      h.sendSmsMessage.mockResolvedValue({ ok: true });

      const result = await sendReturnLink({
        leadId: "lead-1",
        mobile: stored,
        declaredMonthlyPay: null,
      });

      expect(h.sendSmsMessage).toHaveBeenCalledWith(
        DIALABLE,
        expect.any(String),
      );
      expect(result).toEqual({ sent: true, maskedMobile: "•••123" });
    }
  });

  it("sends nothing, and names no digits, for a mobile it cannot normalise", async () => {
    // A stored number that will not parse is unusable, and the honest answer is the
    // same as having none: no Twilio call, no credential minted, and a NULL mask so
    // the screen says "to the mobile we have on file" rather than reading back three
    // digits from a number we could not dial.
    const result = await sendReturnLink({
      leadId: "lead-1",
      mobile: "not a phone number",
      declaredMonthlyPay: 3000,
    });

    expect(h.sendSmsMessage).not.toHaveBeenCalled();
    expect(h.findActiveTokenForLead).not.toHaveBeenCalled();
    expect(h.createUploadLink).not.toHaveBeenCalled();
    expect(h.recordReturnLinkSent).not.toHaveBeenCalled();
    expect(result).toEqual({ sent: false, maskedMobile: null });
  });

  it("refuses to send a base-less link when BASE_URL is unset", async () => {
    // NO LOCALHOST FALLBACK and no relative path: this link goes to a real phone,
    // and a broken URL delivered to a subbie is worse than no message at all.
    h.env = {};

    const result = await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: 3000,
    });

    expect(h.sendSmsMessage).not.toHaveBeenCalled();
    expect(h.recordReturnLinkSent).not.toHaveBeenCalled();
    expect(result).toEqual({ sent: false, maskedMobile: "•••123" });
  });

  it("never consults the WhatsApp consent guard on this SMS path", async () => {
    // THE GUARD IS WHATSAPP-ONLY. The main consent statement already covers
    // "phone, text or email", so a WhatsApp refusal must never block an SMS: that
    // would withdraw a permission the subbie never withdrew, and the cost of
    // wrongly refusing is an escalatable blocked message. The guard exists for the
    // opposite failure — wrongly messaging someone on WhatsApp who declined it is
    // an unrecoverable breach — which is exactly why it must not be borrowed here.
    await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: null,
    });

    expect(h.sendSmsMessage).toHaveBeenCalled();
    expect(h.whatsAppOptInFor).not.toHaveBeenCalled();
    expect(h.whatsAppSendAllowed).not.toHaveBeenCalled();
  });

  it("never puts the token, the link or the mobile in a log line", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const logs = vi.spyOn(console, "log").mockImplementation(() => {});
    // A REALISTIC TWILIO FAILURE: its `message` quotes the `To` number, which is
    // exactly the leak this test exists to catch. Given as both a bare string and,
    // below, an Error — an interpolated Error is the vector, and it is the one a
    // JSON.stringify-based assertion would miss, because JSON.stringify drops an
    // Error's `message` and prints `{}`. Hence `inspect` rather than stringify.
    // Quotes the E.164 form, because that is the `To` we actually send.
    h.sendSmsMessage.mockResolvedValue({
      ok: false,
      error: `The 'To' number ${DIALABLE} is not a valid phone number.`,
    });

    await sendReturnLink({
      leadId: "lead-1",
      mobile: MOBILE,
      declaredMonthlyPay: 3000,
    });

    const calls = [...errors.mock.calls, ...logs.mock.calls];
    // NOT VACUOUS: a refactor that simply deletes the log line must not pass this
    // test by logging nothing at all. The failure path is required to say
    // something, and what it says is then constrained below.
    expect(calls.length).toBeGreaterThan(0);

    // Both the upload token and the estimate link are credentials: the first
    // authorises uploading this subbie's UTR and NI number, the second opens a
    // page stating what they earn. The mobile is PII. A trail carrying any of them
    // is a way in rather than a record of one.
    const written = inspect(calls, { depth: null });
    expect(written).not.toContain("tok_live");
    expect(written).not.toContain("/estimate/");
    // BOTH spellings: the number is PII whether it is the free text we hold or the
    // E.164 we dialled, and the normalisation must not become a laundering step.
    expect(written).not.toContain(MOBILE);
    expect(written).not.toContain(DIALABLE);
    // The lead id is the one thing the failure path may name.
    expect(written).toContain("lead-1");
    errors.mockRestore();
    logs.mockRestore();
  });

  it("lets a thrown Twilio error propagate rather than logging it", async () => {
    // THE VECTOR THE REVIEWER MUTATION-TESTED, pinned from the other side. A
    // Twilio Error's `message` quotes the `To` number, so the dangerous refactor
    // is a catch here that logs the caught value: `inspect` below would surface
    // the leak, where a JSON.stringify assertion would print `{}` and miss it.
    // Today nothing catches it, and this test is what keeps that true.
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    h.sendSmsMessage.mockRejectedValue(
      new Error(`Twilio refused ${DIALABLE} for tok_live`),
    );

    await expect(
      sendReturnLink({
        leadId: "lead-1",
        mobile: MOBILE,
        declaredMonthlyPay: 3000,
      }),
    ).rejects.toThrow();

    expect(errors).not.toHaveBeenCalled();
    const written = inspect(errors.mock.calls, { depth: null });
    expect(written).not.toContain(MOBILE);
    expect(written).not.toContain(DIALABLE);
    expect(written).not.toContain("tok_live");
    errors.mockRestore();
  });
});

describe("maskMobile", () => {
  it("shows only the last three digits", () => {
    expect(maskMobile("+447700900123")).toBe("•••123");
  });

  it("ignores separators when finding the last three digits", () => {
    expect(maskMobile("+44 7700 900 123")).toBe("•••123");
  });

  it("returns null when there is nothing safe to show", () => {
    // Task 6's caller then falls back to "to the mobile we have on file".
    expect(maskMobile(null)).toBeNull();
    expect(maskMobile("")).toBeNull();
    expect(maskMobile("+4")).toBeNull();
  });
});
