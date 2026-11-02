import { beforeEach, expect, it, vi } from "vitest";
import {
  type ReceiptDependencies,
  sendPaymentReceipt,
} from "./payment-receipt";
import { MemoryPaymentStore } from "./store";

it("never sends obsolete PDF-template wording from legacy receipt configuration", async () => {
  vi.stubEnv("WHATSAPP_PROVIDER", "meta");
  vi.stubEnv("BASE_URL", "http://localhost:3101");
  vi.stubEnv(
    "META_WHATSAPP_PAYMENT_TEMPLATE",
    "meta:payment_confirmation_v1:en_GB",
  );
  vi.stubEnv("META_WHATSAPP_PAYMENT_GUIDE_TEMPLATE", "");
  try {
    expect(await sendPaymentReceipt("payment", "intent", null)).toBe("done");
  } finally {
    vi.unstubAllEnvs();
  }
});

let deps: ReceiptDependencies;
let payments: MemoryPaymentStore;
let id: string;
const claimed = new Set<string>();
const send = vi.fn();
const finish = vi.fn();
const record = vi.fn();
beforeEach(async () => {
  claimed.clear();
  vi.resetAllMocks();
  payments = new MemoryPaymentStore();
  id = String(
    (
      await payments.createMandate({
        leadId: "lead-owner",
        stripeCustomerId: "cus_fixture",
        stripeSetupIntentId: "seti_fixture",
        amountPence: 4900,
        currency: "gbp",
      })
    ).id,
  );
  await payments.recordChargeAttempt(id, "pi_fixture");
  await payments.updateChargeStatus("pi_fixture", "succeeded");
  send.mockResolvedValue({ ok: true, sid: "message-1", body: "receipt" });
  finish.mockImplementation(async (paymentId: string, status: string) => {
    if (status === "retryable") claimed.delete(paymentId);
  });
  deps = {
    payments,
    receipts: {
      claim: async (paymentId: string) => {
        if (claimed.has(paymentId)) return "exists";
        claimed.add(paymentId);
        return "claimed";
      },
      finish,
    },
    base: "https://quibo.co.uk",
    template: "meta:payment_confirmation_guide_v3:en_GB",
    contact: async () => ({
      name: "Alex Smith",
      mobile: "07911 123456",
      whatsappOptIn: true,
    }),
    allowed: async () => true,
    bindPurchase: async () => true,
    send,
    record,
  };
});

it("sends once under concurrent duplicate confirmations, with the stored fee and a private download credential", async () => {
  expect(
    await Promise.all([
      sendPaymentReceipt(id, "pi_fixture", deps),
      sendPaymentReceipt(id, "pi_fixture", deps),
    ]),
  ).toEqual(["done", "done"]);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(
    "+447911123456",
    "meta:payment_confirmation_guide_v3:en_GB",
    {
      "1": "Alex",
      "2": "£49.00",
      "3": expect.stringMatching(
        /^https:\/\/quibo\.co\.uk\/api\/paid-return\/[a-f0-9]{64}$/,
      ),
    },
  );
  expect(finish).toHaveBeenCalledWith(id, "accepted", "message-1");
  expect(record).toHaveBeenCalledWith(
    expect.objectContaining({ leadId: "lead-owner", to: "+447911123456" }),
  );
});

it.each(["failed", "charge_pending", "mandate_saved"] as const)(
  "does not send for payment status %s",
  async (status) => {
    const row = await payments.get(id);
    if (row) row.status = status;
    expect(await sendPaymentReceipt(id, "pi_fixture", deps)).toBe("done");
    expect(send).not.toHaveBeenCalled();
  },
);
it("cannot use another Stripe intent to send a confirmation", async () => {
  await sendPaymentReceipt(id, "pi_other", deps);
  expect(send).not.toHaveBeenCalled();
});
it.each([false, null])(
  "does not open WhatsApp without explicit recorded permission (%s)",
  async (whatsappOptIn) => {
    deps.contact = async () => ({
      name: "Alex",
      mobile: "07911123456",
      whatsappOptIn,
    });
    await sendPaymentReceipt(id, "pi_fixture", deps);
    expect(send).not.toHaveBeenCalled();
    expect(claimed.size).toBe(0);
  },
);
it("honours a STOP on another lead sharing the number", async () => {
  deps.allowed = async () => false;
  await sendPaymentReceipt(id, "pi_fixture", deps);
  expect(send).not.toHaveBeenCalled();
});
it("does not consume a receipt while its template is unconfigured", async () => {
  deps.template = undefined;
  await sendPaymentReceipt(id, "pi_fixture", deps);
  expect(claimed.size).toBe(0);
});
it("retries database outages before any provider send", async () => {
  deps.receipts.claim = async () => "unavailable";
  expect(await sendPaymentReceipt(id, "pi_fixture", deps)).toBe("retry");
  expect(send).not.toHaveBeenCalled();
});
it("records uncertain delivery and never blindly repeats it after a timeout", async () => {
  send.mockRejectedValue(new Error("timeout"));
  expect(await sendPaymentReceipt(id, "pi_fixture", deps)).toBe("done");
  expect(await sendPaymentReceipt(id, "pi_fixture", deps)).toBe("done");
  expect(send).toHaveBeenCalledTimes(1);
  expect(finish).toHaveBeenCalledWith(id, "uncertain", undefined);
});
it("does not resend if the inbox write fails after provider acceptance", async () => {
  record.mockRejectedValue(new Error("database offline"));
  await sendPaymentReceipt(id, "pi_fixture", deps);
  await sendPaymentReceipt(id, "pi_fixture", deps);
  expect(send).toHaveBeenCalledTimes(1);
  expect(finish).toHaveBeenCalledWith(id, "accepted", "message-1");
});
it("passes the tracked payment-guide message ID through to history persistence", async () => {
  send.mockResolvedValueOnce({
    ok: true,
    sid: "message-1",
    body: "Guide https://quibo.co.uk/go/abc",
    trackingMessageId: "f4fd263a-7d7b-4b57-ae53-a2446527945d",
  });
  expect(await sendPaymentReceipt(id, "pi_fixture", deps)).toBe("done");
  expect(record).toHaveBeenCalledWith({
    leadId: "lead-owner",
    to: "+447911123456",
    sent: expect.objectContaining({
      trackingMessageId: "f4fd263a-7d7b-4b57-ae53-a2446527945d",
    }),
  });
});
it("retries a template lookup failure that definitely submitted no message", async () => {
  send.mockResolvedValueOnce({ ok: false, submission: "not_submitted" });
  expect(await sendPaymentReceipt(id, "pi_fixture", deps)).toBe("retry");
  expect(finish).toHaveBeenCalledWith(id, "retryable", undefined);
  expect(await sendPaymentReceipt(id, "pi_fixture", deps)).toBe("done");
  expect(send).toHaveBeenCalledTimes(2);
  expect(finish).toHaveBeenLastCalledWith(id, "accepted", "message-1");
});
