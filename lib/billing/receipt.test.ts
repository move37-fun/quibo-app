import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  mobileFor: vi.fn<(id: string) => Promise<string | null>>(),
  sendSmsMessage:
    vi.fn<(to: string, body: string) => Promise<{ ok: boolean }>>(),
}));

vi.mock("@/lib/env", () => ({
  readEnv: (name: string) =>
    name === "BASE_URL" ? "https://staging.quibo.co.uk" : undefined,
}));
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({ mobileFor: h.mobileFor }),
}));
vi.mock("@/lib/whatsapp/send", () => ({
  sendSmsMessage: h.sendSmsMessage,
}));

import { sendAuthorizeReceipt } from "./receipt";

describe("sendAuthorizeReceipt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.mobileFor.mockResolvedValue("07412 345678");
    h.sendSmsMessage.mockResolvedValue({ ok: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("names the amount charged and where to report an unknown authorisation", async () => {
    await sendAuthorizeReceipt({ leadId: "lead-1", amountPence: 4900 });

    expect(h.sendSmsMessage).toHaveBeenCalledTimes(1);
    expect(h.sendSmsMessage.mock.calls[0][0]).toBe("+447412345678");
    expect(h.sendSmsMessage.mock.calls[0][1]).toContain("£49.00");
    expect(h.sendSmsMessage.mock.calls[0][1]).toContain(
      "https://staging.quibo.co.uk/contact",
    );
  });

  it("still sends when nothing was charged without inventing an amount", async () => {
    await sendAuthorizeReceipt({ leadId: "lead-1", amountPence: null });

    expect(h.sendSmsMessage).toHaveBeenCalledTimes(1);
    expect(h.sendSmsMessage.mock.calls[0][1]).not.toContain("£");
    expect(h.sendSmsMessage.mock.calls[0][1]).toContain(
      "Your tax return is authorised",
    );
  });

  it("does nothing when the lead has no usable mobile", async () => {
    h.mobileFor.mockResolvedValue(null);

    await sendAuthorizeReceipt({ leadId: "lead-1", amountPence: 4900 });

    expect(h.sendSmsMessage).not.toHaveBeenCalled();
  });

  it("never throws or logs the mobile when sending fails", async () => {
    h.sendSmsMessage.mockRejectedValue(
      new Error("Twilio rejected +447412345678"),
    );

    await expect(
      sendAuthorizeReceipt({ leadId: "lead-1", amountPence: 4900 }),
    ).resolves.toBeUndefined();

    expect(console.error).toHaveBeenCalledWith("[billing] receipt send threw", {
      lead: "lead-1",
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      "+447412345678",
    );
  });
});
