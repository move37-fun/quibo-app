import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  event: null as unknown,
  verify: vi.fn(),
  get: vi.fn(),
  updateChargeStatus: vi.fn(),
  recordChargeAttempt: vi.fn(),
  receipt: vi.fn(),
  completeAdCheckout: vi.fn(),
  recordAdPurchaseRefund: vi.fn(),
  mobileFor: vi.fn(),
  sendReturnLink: vi.fn(),
}));
vi.mock("@/lib/billing/complete-ad-checkout", () => ({
  completeAdCheckout: h.completeAdCheckout,
}));
vi.mock("@/lib/billing/upfront-purchase", () => ({
  recordAdPurchaseRefund: h.recordAdPurchaseRefund,
}));
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({ mobileFor: h.mobileFor }),
}));
vi.mock("@/lib/leads/return-link", () => ({
  sendReturnLink: h.sendReturnLink,
}));
vi.mock("@/lib/billing/payment-receipt", () => ({
  sendPaymentReceipt: h.receipt,
}));
vi.mock("@/lib/env", () => ({ readEnv: () => "whsec_fixture" }));
vi.mock("@/lib/stripe/server", () => ({
  getStripe: () => ({ webhooks: { constructEventAsync: h.verify } }),
}));
vi.mock("@/lib/billing/store", () => ({ getPaymentStore: () => h }));

import { POST } from "./route";

const intent = {
  id: "pi_paid",
  metadata: { paymentId: "pay_local", leadId: "lead_local" },
  amount: 9900,
  currency: "gbp",
  customer: "cus_local",
};
const request = () =>
  new Request("http://localhost/api/stripe/webhook", {
    method: "POST",
    headers: { "stripe-signature": "signed_fixture" },
    body: "signed_raw",
  });
beforeEach(() => {
  vi.resetAllMocks();
  h.receipt.mockResolvedValue("done");
  h.recordAdPurchaseRefund.mockResolvedValue("updated");
  h.completeAdCheckout.mockResolvedValue({
    kind: "documents",
    token: "test-token",
    leadId: "lead_local",
  });
  h.mobileFor.mockResolvedValue("07700900999");
  h.sendReturnLink.mockResolvedValue({ status: "sent", sent: true });
  h.verify.mockResolvedValue({
    type: "payment_intent.succeeded",
    data: { object: intent },
  });
  h.get.mockResolvedValue({
    id: "pay_local",
    leadId: "lead_local",
    status: "charge_pending",
    stripePaymentIntentId: null,
    stripeCustomerId: "cus_local",
    amountPence: 9900,
    currency: "gbp",
  });
  h.updateChargeStatus
    .mockResolvedValueOnce({ ok: false })
    .mockResolvedValue({ ok: true });
  h.recordChargeAttempt.mockResolvedValue({ ok: true });
});
it("completes a paid ad checkout and sends its private link after a verified webhook", async () => {
  h.verify.mockResolvedValue({
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_test_checkout",
        metadata: { leadId: "lead_local", offer: "upfront_49" },
      },
    },
  });
  expect((await POST(request())).status).toBe(200);
  expect(h.completeAdCheckout).toHaveBeenCalledWith(
    "cs_test_checkout",
    "upfront_49",
    { kind: "webhook" },
  );
  expect(h.sendReturnLink).toHaveBeenCalledWith({
    leadId: "lead_local",
    mobile: "07700900999",
    declaredMonthlyPay: null,
  });
});
it("retries the webhook when a paid buyer's private link cannot be sent", async () => {
  h.verify.mockResolvedValue({
    type: "checkout.session.completed",
    data: {
      object: {
        id: "cs_test_checkout",
        metadata: { leadId: "lead_local", offer: "upfront_49" },
      },
    },
  });
  h.sendReturnLink.mockResolvedValue({ status: "failed", sent: false });
  expect((await POST(request())).status).toBe(503);
});
it("acknowledges a guided purchase without sending a self-service case link", async () => {
  h.verify.mockResolvedValue({
    type: "checkout.session.completed",
    data: {
      object: { id: "cs_test_guided", metadata: { offer: "guided_149" } },
    },
  });
  h.completeAdCheckout.mockResolvedValue({
    kind: "guided_thank_you",
    leadId: "lead_local",
  });
  expect((await POST(request())).status).toBe(200);
  expect(h.sendReturnLink).not.toHaveBeenCalled();
});
it("acknowledges ad PaymentIntent events while the Checkout Session owns fulfilment", async () => {
  h.verify.mockResolvedValue({
    type: "payment_intent.succeeded",
    data: {
      object: {
        ...intent,
        metadata: { leadId: "lead_local", offer: "guided_149" },
      },
    },
  });
  expect((await POST(request())).status).toBe(200);
  expect(h.updateChargeStatus).not.toHaveBeenCalled();
});
it("revokes ad access after a confirmed full Stripe refund", async () => {
  h.verify.mockResolvedValue({
    type: "refund.created",
    data: {
      object: {
        payment_intent: "pi_ad",
        amount: 4900,
        currency: "gbp",
        status: "succeeded",
      },
    },
  });
  expect((await POST(request())).status).toBe(200);
  expect(h.recordAdPurchaseRefund).toHaveBeenCalledWith({
    paymentIntentId: "pi_ad",
    amountPence: 4900,
    currency: "gbp",
  });
});
it("retries a confirmed refund if access cannot be closed", async () => {
  h.recordAdPurchaseRefund.mockResolvedValue("unavailable");
  h.verify.mockResolvedValue({
    type: "refund.updated",
    data: {
      object: {
        payment_intent: "pi_ad",
        amount: 4900,
        currency: "gbp",
        status: "succeeded",
      },
    },
  });
  expect((await POST(request())).status).toBe(503);
});
it("recovers a successful charge whose creation response timed out", async () => {
  expect((await POST(request())).status).toBe(200);
  expect(h.recordChargeAttempt).toHaveBeenCalledWith("pay_local", "pi_paid");
  expect(h.updateChargeStatus).toHaveBeenLastCalledWith(
    "pi_paid",
    "succeeded",
    undefined,
  );
});
it.each([
  { amount: 1000 },
  { currency: "usd" },
  { customer: "cus_other" },
  { metadata: { paymentId: "pay_local", leadId: "other" } },
])(
  "refuses metadata recovery with mismatched purchase %s",
  async (mismatch) => {
    h.verify.mockResolvedValue({
      type: "payment_intent.succeeded",
      data: { object: { ...intent, ...mismatch } },
    });
    expect((await POST(request())).status).toBe(503);
    expect(h.recordChargeAttempt).not.toHaveBeenCalled();
  },
);
it("retries a failed database binding instead of acknowledging lost payment", async () => {
  h.recordChargeAttempt.mockResolvedValue({ ok: false });
  expect((await POST(request())).status).toBe(503);
});
it("does not read payment metadata until the signature is verified", async () => {
  h.verify.mockRejectedValue(new Error("bad signature"));
  expect((await POST(request())).status).toBe(400);
  expect(h.get).not.toHaveBeenCalled();
  expect(h.recordChargeAttempt).not.toHaveBeenCalled();
  expect(h.receipt).not.toHaveBeenCalled();
});

it("sends the receipt after the recovered successful payment is persisted", async () => {
  h.updateChargeStatus
    .mockReset()
    .mockResolvedValue({ ok: true, id: "pay_local" });
  expect((await POST(request())).status).toBe(200);
  expect(h.receipt).toHaveBeenCalledWith("pay_local", "pi_paid");
  expect(h.updateChargeStatus.mock.invocationCallOrder[0]).toBeLessThan(
    h.receipt.mock.invocationCallOrder[0],
  );
});
it("asks Stripe to retry a receipt that could not be reserved", async () => {
  h.updateChargeStatus
    .mockReset()
    .mockResolvedValue({ ok: true, id: "pay_local" });
  h.receipt.mockResolvedValue("retry");
  expect((await POST(request())).status).toBe(503);
});
it("never sends a receipt for a declined payment", async () => {
  h.verify.mockResolvedValue({
    type: "payment_intent.payment_failed",
    data: { object: intent },
  });
  expect((await POST(request())).status).toBe(200);
  expect(h.receipt).not.toHaveBeenCalled();
});
it("still attempts the receipt when the payment is already settled after a failed status write", async () => {
  h.get.mockResolvedValue({
    id: "pay_local",
    status: "succeeded",
    stripePaymentIntentId: "pi_paid",
  });
  expect((await POST(request())).status).toBe(200);
  expect(h.receipt).toHaveBeenCalledWith("pay_local", "pi_paid");
});
