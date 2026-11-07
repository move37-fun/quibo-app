import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  baseUrl: "https://staging.quibo.co.uk",
  secretKey: "sk_test_example",
  session: null as Record<string, unknown> | null,
  entry: null as Record<string, unknown> | null,
  save: vi.fn(),
  cohortFor: vi.fn(),
  emailFor: vi.fn(),
  nameFor: vi.fn(),
  purchase: vi.fn(),
  mark: vi.fn(),
  account: vi.fn(),
  ensureToken: vi.fn(),
  existingPurchase: vi.fn(),
  refund: vi.fn(),
}));
vi.mock("@/lib/env", () => ({
  readEnv: (key: string) =>
    key === "STRIPE_SECRET_KEY"
      ? h.secretKey
      : key === "BASE_URL"
        ? h.baseUrl
        : undefined,
}));
vi.mock("@/lib/stripe/server", () => ({
  getStripe: () => ({
    checkout: { sessions: { retrieve: async () => h.session } },
    refunds: { create: h.refund },
  }),
}));
vi.mock("@/lib/billing/ad-payment-link", () => ({
  getAdCheckoutEntry: async () => h.entry,
  markAdCheckoutComplete: h.mark,
}));
vi.mock("@/lib/billing/upfront-purchase", () => ({
  recordUpfrontPurchase: h.purchase,
  upfrontPurchaseForLead: h.existingPurchase,
}));
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({
    save: h.save,
    cohortFor: h.cohortFor,
    emailFor: h.emailFor,
    nameFor: h.nameFor,
  }),
}));
vi.mock("@/lib/auth/customer-account", () => ({
  createCustomerAccount: h.account,
}));
vi.mock("@/lib/billing/ad-upload-link", () => ({
  ensureAdUploadToken: h.ensureToken,
}));

import { hashAdCheckoutProof } from "./ad-checkout-proof";
import { completeAdCheckout } from "./complete-ad-checkout";

beforeEach(() => {
  vi.resetAllMocks();
  h.baseUrl = "https://staging.quibo.co.uk";
  h.secretKey = "sk_test_example";
  h.session = {
    id: "cs_test_1",
    metadata: {
      entryId: "entry-1",
      offer: "upfront_49",
      origin: "facebook",
      leadId: "lead-1",
    },
    client_reference_id: "entry-1",
    customer: "cus_1",
    payment_intent: "pi_1",
    livemode: false,
    currency: "gbp",
    amount_total: 4900,
    payment_status: "paid",
    customer_details: { email: "alex@example.com" },
  };
  h.entry = {
    id: "entry-1",
    offer: "upfront_49",
    origin: "facebook",
    leadId: "lead-1",
    expiresAt: "2099-01-01",
    revokedAt: null,
    completedLeadId: null,
  };
  h.cohortFor.mockResolvedValue("ad-upfront-49");
  h.emailFor.mockResolvedValue("alex@example.com");
  h.nameFor.mockResolvedValue("Alex");
  h.purchase.mockResolvedValue(true);
  h.existingPurchase.mockResolvedValue(null);
  h.refund.mockResolvedValue({ id: "re_test_1" });
  h.mark.mockResolvedValue(true);
  h.account.mockResolvedValue({ ok: true });
  h.ensureToken.mockResolvedValue("upload-private");
  h.save.mockResolvedValue({ ok: true, id: "lead-google" });
});

describe("paid ad checkout fulfillment", () => {
  it("fulfills a live paid session even after new checkout is disabled", async () => {
    h.baseUrl = "https://quibo.co.uk";
    h.secretKey = "sk_live_example";
    h.session = {
      ...h.session,
      id: "cs_live_1",
      livemode: true,
      metadata: {
        entryId: "entry-1",
        offer: "upfront_49",
        origin: "facebook",
        leadId: "lead-1",
        earlyStartVersion: "2026-11-06-v1",
        earlyStartAt: "2026-11-06T12:00:00.000Z",
      },
    };
    expect(
      await completeAdCheckout("cs_live_1", "upfront_49", { kind: "webhook" }),
    ).toMatchObject({ kind: "documents", leadId: "lead-1" });
  });

  it("rejects a test session in the live environment", async () => {
    h.baseUrl = "https://quibo.co.uk";
    h.secretKey = "sk_live_example";
    expect(
      await completeAdCheckout("cs_test_1", "upfront_49", { kind: "webhook" }),
    ).toEqual({ kind: "invalid" });
  });

  it("refuses live fulfillment without the early-start request", async () => {
    h.baseUrl = "https://quibo.co.uk";
    h.secretKey = "sk_live_example";
    h.session = { ...h.session, id: "cs_live_1", livemode: true };
    expect(
      await completeAdCheckout("cs_live_1", "upfront_49", { kind: "webhook" }),
    ).toEqual({ kind: "invalid" });
    expect(h.purchase).not.toHaveBeenCalled();
  });

  it("rejects a session whose Stripe mode disagrees with the key", async () => {
    h.baseUrl = "https://quibo.co.uk";
    h.secretKey = "sk_live_example";
    h.session = { ...h.session, id: "cs_live_1", livemode: false };
    expect(
      await completeAdCheckout("cs_live_1", "upfront_49", { kind: "webhook" }),
    ).toEqual({ kind: "invalid" });
  });

  it("gives the paid £49 Facebook buyer a tokenized Documents link", async () => {
    h.entry = { ...h.entry, expiresAt: "2020-01-01" };
    expect(
      await completeAdCheckout("cs_test_1", "upfront_49", { kind: "webhook" }),
    ).toEqual({
      kind: "documents",
      token: "upload-private",
      leadId: "lead-1",
    });
    expect(h.purchase).toHaveBeenCalledWith({
      leadId: "lead-1",
      offer: "upfront_49",
      customerId: "cus_1",
      paymentIntentId: "pi_1",
    });
  });

  it("creates a Google case only after a verified £49 payment", async () => {
    h.session = {
      ...h.session,
      metadata: { entryId: "entry-1", offer: "upfront_49", origin: "google" },
      customer_details: {
        name: "Sam Stone",
        email: "sam@example.com",
        phone: "07123456789",
      },
    };
    h.entry = {
      ...h.entry,
      origin: "google",
      leadId: null,
      consentAt: "2026-11-06T10:00:00Z",
      consentVersion: "v1",
    };
    expect(
      await completeAdCheckout("cs_test_1", "upfront_49", { kind: "webhook" }),
    ).toMatchObject({
      kind: "documents",
      leadId: "lead-google",
    });
    expect(h.save).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "sam@example.com",
        cohort: "ad-upfront-49",
        consentEvidenceRef: "stripe-checkout:cs_test_1",
      }),
    );
  });

  it("sends the paid £149 buyer to the guided thank-you page", async () => {
    h.session = {
      ...h.session,
      metadata: {
        entryId: "entry-1",
        offer: "guided_149",
        origin: "facebook",
        leadId: "lead-1",
      },
      amount_total: 14900,
    };
    h.entry = { ...h.entry, offer: "guided_149" };
    h.cohortFor.mockResolvedValue("ad-guided-149");
    expect(
      await completeAdCheckout("cs_test_1", "guided_149", { kind: "webhook" }),
    ).toEqual({
      kind: "guided_thank_you",
      leadId: "lead-1",
    });
    expect(h.ensureToken).not.toHaveBeenCalled();
  });

  it("does not create a case for an unpaid Google session", async () => {
    h.session = { ...h.session, payment_status: "unpaid" };
    expect(
      await completeAdCheckout("cs_test_1", "upfront_49", { kind: "webhook" }),
    ).toEqual({
      kind: "unpaid",
    });
    expect(h.save).not.toHaveBeenCalled();
  });

  it("refuses a paid session URL without its browser proof", async () => {
    expect(
      await completeAdCheckout("cs_test_1", "upfront_49", {
        kind: "browser",
        proof: undefined,
      }),
    ).toEqual({ kind: "invalid" });
    expect(h.purchase).not.toHaveBeenCalled();
  });

  it("accepts only the browser proof bound to that paid Stripe session", async () => {
    const proof = "private-browser-proof";
    h.session = {
      ...h.session,
      metadata: {
        ...(h.session?.metadata as Record<string, string>),
        browserProofHash: await hashAdCheckoutProof(proof),
      },
    };
    expect(
      await completeAdCheckout("cs_test_1", "upfront_49", {
        kind: "browser",
        proof: "wrong",
      }),
    ).toEqual({ kind: "invalid" });
    expect(
      await completeAdCheckout("cs_test_1", "upfront_49", {
        kind: "browser",
        proof,
      }),
    ).toMatchObject({ kind: "documents", leadId: "lead-1" });
  });

  it("refunds a second paid Checkout Session for the same case", async () => {
    h.purchase.mockResolvedValue(false);
    h.existingPurchase.mockResolvedValue({
      offer: "upfront_49",
      paymentIntentId: "pi_original",
    });
    expect(
      await completeAdCheckout("cs_test_1", "upfront_49", { kind: "webhook" }),
    ).toEqual({ kind: "duplicate_refunded" });
    expect(h.refund).toHaveBeenCalledWith(
      { payment_intent: "pi_1", reason: "duplicate" },
      { idempotencyKey: "ad-duplicate-refund-pi_1" },
    );
    expect(h.ensureToken).not.toHaveBeenCalled();
  });
});
