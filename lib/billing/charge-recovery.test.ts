import { beforeEach, expect, it, vi } from "vitest";
import { MemoryPaymentStore } from "./store";

const h = vi.hoisted(() => ({
  store: null as unknown,
  create: vi.fn(),
  verify: vi.fn(),
}));
vi.mock("@/config/billing", () => ({
  isBillingEligible: () => true,
  QUIBO_FEE_CURRENCY: "gbp",
  QUIBO_STATEMENT_DESCRIPTOR_SUFFIX: "QUIBO",
}));
vi.mock("@/lib/billing/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./store")>()),
  getPaymentStore: () => h.store,
}));
vi.mock("@/lib/stripe/server", () => ({
  getStripe: () => ({
    paymentIntents: { create: h.create },
    webhooks: { constructEventAsync: h.verify },
  }),
}));
vi.mock("@/lib/env", () => ({
  readEnv: (key: string) =>
    key === "STRIPE_WEBHOOK_SECRET" ? "whsec_fixture" : undefined,
}));
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({ cohortFor: async () => "test-2" }),
}));

import { POST as webhook } from "@/app/api/stripe/webhook/route";
import { chargeFilingFee } from "./charge";
import { returnEntitlement } from "./return-entitlement";

let store: MemoryPaymentStore;
let paymentId: string;
beforeEach(async () => {
  vi.resetAllMocks();
  store = new MemoryPaymentStore();
  h.store = store;
  paymentId =
    (
      await store.createMandate({
        leadId: "lead",
        cohort: "test-2",
        stripeCustomerId: "cus",
        stripeSetupIntentId: "seti",
        amountPence: 9900,
        currency: "gbp",
      })
    ).id ?? "missing-test-mandate";
  await store.attachPaymentMethod(paymentId, "pm");
});
it("recovers a request that never reached Stripe by replaying the same reserved purchase", async () => {
  h.create
    .mockRejectedValueOnce(new Error("connection failed before sending"))
    .mockResolvedValue({ id: "pi_recovered", status: "succeeded" });
  expect(await chargeFilingFee({ paymentId })).toEqual({
    status: "processing",
  });
  const replacement =
    (
      await store.createMandate({
        leadId: "lead",
        cohort: "test-2",
        stripeCustomerId: "cus",
        stripeSetupIntentId: "seti_other",
        amountPence: 9900,
        currency: "gbp",
      })
    ).id ?? "missing-test-mandate";
  await store.attachPaymentMethod(replacement, "pm_other");
  expect(await chargeFilingFee({ paymentId: replacement })).toEqual({
    status: "skipped",
  });
  expect((await chargeFilingFee({ paymentId })).status).toBe("succeeded");
  expect(h.create).toHaveBeenCalledTimes(2);
  expect(h.create.mock.calls.map((call) => call[1].idempotencyKey)).toEqual([
    `filing-fee-${paymentId}`,
    `filing-fee-${paymentId}`,
  ]);
  expect(await returnEntitlement("lead")).toEqual({ kind: "ready" });
});
it("unlocks a charged purchase via the signed webhook when the creation response was lost", async () => {
  h.create.mockRejectedValue(
    new Error("Stripe succeeded but response timed out"),
  );
  expect((await chargeFilingFee({ paymentId })).status).toBe("processing");
  h.verify.mockResolvedValue({
    type: "payment_intent.succeeded",
    data: {
      object: {
        id: "pi_paid",
        metadata: { paymentId, leadId: "lead" },
        amount: 9900,
        currency: "gbp",
        customer: "cus",
      },
    },
  });
  const response = await webhook(
    new Request("http://localhost/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": "fixture_signature" },
      body: "signed",
    }),
  );
  expect(response.status).toBe(200);
  expect(await returnEntitlement("lead")).toEqual({ kind: "ready" });
  expect((await store.get(paymentId))?.stripePaymentIntentId).toBe("pi_paid");
  expect(h.create).toHaveBeenCalledTimes(1);
  expect((await chargeFilingFee({ paymentId })).status).toBe("skipped");
  expect(h.create).toHaveBeenCalledTimes(1);
  await store.updateChargeStatus("pi_paid", "failed");
  expect(await returnEntitlement("lead")).toEqual({ kind: "ready" });
});
