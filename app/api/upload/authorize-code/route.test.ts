import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  findLeadForUnexpiredToken: vi.fn<(t: string) => Promise<string | null>>(),
  mobileFor: vi.fn<(id: string) => Promise<string | null>>(),
  lastAuthorizeCodeSentAt: vi.fn<(id: string) => Promise<string | null>>(),
  recordAuthorizeCodeSent: vi.fn<(id: string) => Promise<void>>(),
  saveAuthorizeCode:
    vi.fn<(id: string, hash: string, exp: string) => Promise<boolean>>(),
  sendSmsMessage:
    vi.fn<
      (to: string, body: string) => Promise<{ ok: boolean; error?: string }>
    >(),
  optInLookup: vi.fn(),
  optInAllowed: vi.fn(),
}));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findLeadForUnexpiredToken: h.findLeadForUnexpiredToken,
  }),
}));
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({
    mobileFor: h.mobileFor,
    lastAuthorizeCodeSentAt: h.lastAuthorizeCodeSentAt,
    recordAuthorizeCodeSent: h.recordAuthorizeCodeSent,
    saveAuthorizeCode: h.saveAuthorizeCode,
  }),
}));
vi.mock("@/lib/whatsapp/send", () => ({ sendSmsMessage: h.sendSmsMessage }));
// Mocked ONLY so "never consulted" below is a real claim, not an absence.
vi.mock("@/lib/whatsapp/opt-in-lookup", () => ({
  whatsAppOptInFor: h.optInLookup,
}));
vi.mock("@/lib/whatsapp/opt-in", () => ({
  whatsAppSendAllowed: h.optInAllowed,
}));
vi.mock("@/config/expense-categories", () => ({
  EXPENSE_TAXONOMY_SIGNED_OFF: true,
}));
vi.mock("@/config/token-journey", () => ({ TOKEN_JOURNEY_STEPPED: true }));

import { POST } from "./route";

function post(body: unknown): Request {
  return new Request("http://localhost/api/upload/authorize-code", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/upload/authorize-code", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.findLeadForUnexpiredToken.mockResolvedValue("lead-1");
    h.mobileFor.mockResolvedValue("07412 345678");
    h.lastAuthorizeCodeSentAt.mockResolvedValue(null);
    h.saveAuthorizeCode.mockResolvedValue(true);
    h.sendSmsMessage.mockResolvedValue({ ok: true });
  });

  it("refuses a body with no token", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(400);
  });

  it("answers an unknown token with the same 404 every other token route gives", async () => {
    h.findLeadForUnexpiredToken.mockResolvedValue(null);
    const res = await POST(post({ token: "nope" }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
    // Nothing was minted or sent for a token we could not resolve.
    expect(h.saveAuthorizeCode).not.toHaveBeenCalled();
    expect(h.sendSmsMessage).not.toHaveBeenCalled();
  });

  it("texts a six-digit code to the mobile on the lead", async () => {
    const res = await POST(post({ token: "t" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      maskedMobile: "•••678",
    });
    const [to, body] = h.sendSmsMessage.mock.calls[0];
    expect(to).toBe("+447412345678");
    expect(body).toMatch(/\d{6}/);
  });

  it("stores a HASH, never the code it texted", async () => {
    await POST(post({ token: "t" }));
    const texted = h.sendSmsMessage.mock.calls[0][1].match(/\d{6}/)?.[0];
    const [, storedHash] = h.saveAuthorizeCode.mock.calls[0];
    expect(texted).toBeTruthy();
    expect(storedHash).not.toContain(texted as string);
    expect(storedHash).toMatch(/^[0-9a-f]{64}$/);
  });

  // The write-failure loop this pins: a code that arrives but was never
  // saved leaves the customer with a number the authorise tap can never
  // accept, and "ask for a new code" just repeats the same failure. Refusing
  // here, before the text goes out, is what stops it looping.
  it("refuses and never texts a code that could not be saved", async () => {
    h.saveAuthorizeCode.mockResolvedValue(false);
    const res = await POST(post({ token: "t" }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ ok: false, error: "save_failed" });
    expect(h.sendSmsMessage).not.toHaveBeenCalled();
    expect(h.recordAuthorizeCodeSent).not.toHaveBeenCalled();
  });

  it("stamps the send only after Twilio accepted it", async () => {
    h.sendSmsMessage.mockResolvedValue({ ok: false, error: "nope" });
    const res = await POST(post({ token: "t" }));
    expect(res.status).toBe(502);
    expect(h.recordAuthorizeCodeSent).not.toHaveBeenCalled();
  });

  it("answers a throttled resend exactly as a fresh send, and sends nothing", async () => {
    h.lastAuthorizeCodeSentAt.mockResolvedValue(new Date().toISOString());
    const res = await POST(post({ token: "t" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      maskedMobile: "•••678",
    });
    expect(h.sendSmsMessage).not.toHaveBeenCalled();
    // The throttle branch does nothing, not just "sends no SMS": no fresh
    // code is minted or stored either.
    expect(h.saveAuthorizeCode).not.toHaveBeenCalled();
  });

  it("falls back to sign-in when the lead has no usable mobile", async () => {
    h.mobileFor.mockResolvedValue(null);
    const res = await POST(post({ token: "t" }));
    expect(await res.json()).toMatchObject({
      ok: true,
      maskedMobile: null,
      fallback: "sign_in",
    });
    expect(h.sendSmsMessage).not.toHaveBeenCalled();
  });

  it("never consults the WhatsApp opt-in", async () => {
    await POST(post({ token: "t" }));
    expect(h.optInLookup).not.toHaveBeenCalled();
    expect(h.optInAllowed).not.toHaveBeenCalled();
  });
});
