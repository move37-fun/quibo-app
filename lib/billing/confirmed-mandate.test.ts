import { beforeEach, expect, it, vi } from "vitest";
import type { PaymentRecord } from "./store";

const h = vi.hoisted(() => ({
  get: vi.fn(),
  latest: vi.fn(),
  attach: vi.fn(),
  retrieve: vi.fn(),
}));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    get: h.get,
    latestMandateForLead: h.latest,
    attachPaymentMethod: h.attach,
  }),
}));
vi.mock("@/lib/stripe/server", () => ({
  getStripe: () => ({ setupIntents: { retrieve: h.retrieve } }),
}));

import { confirmedMandateForLead } from "./confirmed-mandate";

const payment: PaymentRecord = {
  id: "selected",
  leadId: "lead",
  profileId: null,
  cohort: "test-2",
  stripeCustomerId: "cus",
  stripeSetupIntentId: "seti",
  stripePaymentMethodId: null,
  stripePaymentIntentId: null,
  amountPence: 9900,
  currency: "gbp",
  status: "mandate_pending",
};
beforeEach(() => {
  vi.resetAllMocks();
  h.get.mockResolvedValue(payment);
  h.latest.mockResolvedValue({ ...payment, id: "unused-newer" });
  h.attach.mockResolvedValue({ ok: true });
  h.retrieve.mockResolvedValue({
    status: "succeeded",
    customer: "cus",
    payment_method: "pm",
    metadata: { leadId: "lead" },
  });
});
it("persists the confirmed card from the selected setup instead of a newer unused setup", async () => {
  expect(await confirmedMandateForLead("lead", "selected")).toMatchObject({
    id: "selected",
    status: "mandate_saved",
    stripePaymentMethodId: "pm",
  });
  expect(h.get).toHaveBeenCalledWith("selected");
  expect(h.latest).not.toHaveBeenCalled();
  expect(h.attach).toHaveBeenCalledWith("selected", "pm");
});
it("supports existing callers with no selected payment id", async () => {
  expect(await confirmedMandateForLead("lead")).toMatchObject({
    id: "unused-newer",
    status: "mandate_saved",
  });
  expect(h.latest).toHaveBeenCalledWith("lead");
});
it("rejects another lead's payment before contacting Stripe", async () => {
  expect(await confirmedMandateForLead("another", "selected")).toBeNull();
  expect(h.retrieve).not.toHaveBeenCalled();
  expect(h.attach).not.toHaveBeenCalled();
});
it.each([
  "requires_payment_method",
  "requires_confirmation",
  "requires_action",
  "processing",
  "canceled",
])(
  "does not accept setup in %s, even if a payment method exists",
  async (status) => {
    h.retrieve.mockResolvedValue({
      status,
      customer: "cus",
      payment_method: "pm",
      metadata: { leadId: "lead" },
    });
    expect(await confirmedMandateForLead("lead", "selected")).toMatchObject({
      status: "mandate_pending",
    });
    expect(h.attach).not.toHaveBeenCalled();
  },
);
it.each([
  { customer: "someone-else" },
  { metadata: { leadId: "another" } },
  { payment_method: null },
])("refuses mismatched or incomplete Stripe evidence: %j", async (override) => {
  h.retrieve.mockResolvedValue({
    status: "succeeded",
    customer: "cus",
    payment_method: "pm",
    metadata: { leadId: "lead" },
    ...override,
  });
  expect(await confirmedMandateForLead("lead", "selected")).toMatchObject({
    status: "mandate_pending",
  });
  expect(h.attach).not.toHaveBeenCalled();
});
it("does not mark setup ready when persistence fails", async () => {
  h.attach.mockResolvedValue({ ok: false });
  expect(await confirmedMandateForLead("lead", "selected")).toMatchObject({
    status: "mandate_pending",
  });
});
it("fails closed on a Stripe outage", async () => {
  h.retrieve.mockRejectedValue(new Error("offline"));
  expect(await confirmedMandateForLead("lead", "selected")).toMatchObject({
    status: "mandate_pending",
  });
  expect(h.attach).not.toHaveBeenCalled();
});
it.each(["mandate_saved", "charge_pending", "succeeded", "failed"] as const)(
  "does not rewrite a payment already in %s",
  async (status) => {
    h.get.mockResolvedValue({ ...payment, status });
    expect(await confirmedMandateForLead("lead", "selected")).toMatchObject({
      status,
    });
    expect(h.retrieve).not.toHaveBeenCalled();
    expect(h.attach).not.toHaveBeenCalled();
  },
);
