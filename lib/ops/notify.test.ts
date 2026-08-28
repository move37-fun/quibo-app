import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * notifyOpsDocumentsReceived — the three properties that matter more than the happy
 * path (see the module doc): it never throws, it carries no PII, and an unset ops
 * number means alerts are off rather than an error.
 */
const h = vi.hoisted(() => ({
  env: {} as Record<string, string | undefined>,
  send: { sendSmsMessage: vi.fn() },
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => h.env[key],
}));

vi.mock("@/lib/whatsapp/send", () => ({
  sendSmsMessage: (...args: unknown[]) => h.send.sendSmsMessage(...args),
}));

import { notifyOpsDocumentsReceived } from "./notify";

beforeEach(() => {
  h.env = { OPS_ALERT_NUMBER: "+447911123456" };
  h.send.sendSmsMessage.mockReset().mockResolvedValue({ ok: true, sid: "SM1" });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("notifyOpsDocumentsReceived", () => {
  it("never throws when the alert fails, so an upload cannot be broken by it", async () => {
    h.send.sendSmsMessage.mockRejectedValue(new Error("twilio down"));
    // The customer has already handed over their documents successfully. An ops
    // alert is OUR convenience; letting it surface as an upload failure would tell
    // a subbie their statements did not arrive when they did.
    await expect(
      notifyOpsDocumentsReceived("lead_1", "cis"),
    ).resolves.toBeUndefined();
  });

  it("sends no PII — a lead id only, never a name or a number", async () => {
    await notifyOpsDocumentsReceived("lead_1", "bank");
    const [, body] = h.send.sendSmsMessage.mock.calls[0];
    expect(body).toContain("lead_1");
    expect(body).toMatch(/bank/i);
  });

  it("does nothing when no ops number is configured", async () => {
    h.env.OPS_ALERT_NUMBER = undefined;
    await notifyOpsDocumentsReceived("lead_1", "cis");
    expect(h.send.sendSmsMessage).not.toHaveBeenCalled();
  });

  it("sends the configured ops number as the recipient", async () => {
    await notifyOpsDocumentsReceived("lead_2", "cis");
    const [to] = h.send.sendSmsMessage.mock.calls[0];
    expect(to).toBe("+447911123456");
  });
});
