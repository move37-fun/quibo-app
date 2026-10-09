import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  event: null as unknown,
  verify: vi.fn(),
  get: vi.fn(),
  updateChargeStatus: vi.fn(),
  recordChargeAttempt: vi.fn(),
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
});
