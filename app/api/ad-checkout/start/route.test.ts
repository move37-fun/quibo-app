import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  resolve: vi.fn(),
  pending: vi.fn(),
  emailFor: vi.fn(),
  nameFor: vi.fn(),
  mobileFor: vi.fn(),
  cohortFor: vi.fn(),
  customerCreate: vi.fn(),
  sessionCreate: vi.fn(),
}));
vi.mock("@/lib/billing/ad-payment-link", () => ({
  resolveAdPaymentLink: h.resolve,
  createPendingGoogleCheckout: h.pending,
}));
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({
    emailFor: h.emailFor,
    nameFor: h.nameFor,
    mobileFor: h.mobileFor,
    cohortFor: h.cohortFor,
  }),
}));
vi.mock("@/lib/stripe/server", () => ({
  getStripe: () => ({
    customers: { create: h.customerCreate },
    checkout: { sessions: { create: h.sessionCreate } },
  }),
}));
vi.mock("@/lib/env", () => ({
  readEnv: (key: string) =>
    ({
      BASE_URL: "https://staging.quibo.co.uk",
      STRIPE_SECRET_KEY: "sk_test_example",
      STRIPE_PUBLISHABLE_KEY: "pk_test_example",
    })[key as "BASE_URL" | "STRIPE_SECRET_KEY" | "STRIPE_PUBLISHABLE_KEY"],
}));

import { NextRequest } from "next/server";
import { POST } from "./route";

const request = (body: unknown) =>
  new NextRequest("https://staging.quibo.co.uk/api/ad-checkout/start", {
    method: "POST",
    headers: {
      origin: "https://staging.quibo.co.uk",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.resetAllMocks();
  h.pending.mockResolvedValue({ id: "pending-1" });
  h.resolve.mockResolvedValue({
    id: "entry-1",
    leadId: "lead-1",
    offer: "upfront_49",
  });
  h.emailFor.mockResolvedValue("alex@example.com");
  h.nameFor.mockResolvedValue("Alex Smith");
  h.mobileFor.mockResolvedValue("07123456789");
  h.cohortFor.mockResolvedValue("ad-upfront-49");
  h.customerCreate.mockResolvedValue({ id: "cus_test" });
  h.sessionCreate.mockResolvedValue({
    id: "cs_test_1",
    client_secret: "cs_test_secret",
  });
});

describe("ad embedded checkout", () => {
  it("prefills a Facebook buyer from their stored lead and charges £49", async () => {
    const response = await POST(
      request({ offer: "upfront_49", token: "private-payment-token" }),
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      clientSecret: "cs_test_secret",
      publishableKey: "pk_test_example",
    });
    expect(
      response.cookies.get("qb_ad_checkout_proof_cs_test_1")?.value,
    ).toBeTruthy();
    expect(h.customerCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "alex@example.com",
        name: "Alex Smith",
        phone: "07123456789",
      }),
      expect.anything(),
    );
    expect(h.sessionCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        ui_mode: "embedded_page",
        allowed_payment_method_types: ["card"],
        customer: "cus_test",
        line_items: [
          expect.objectContaining({
            price_data: expect.objectContaining({ unit_amount: 4900 }),
          }),
        ],
      }),
    );
    const session = h.sessionCreate.mock.calls[0]?.[0];
    expect(session.name_collection).toBeUndefined();
    expect(session.phone_number_collection).toEqual({ enabled: false });
  });

  it("requires the payment-only token for Facebook", async () => {
    h.resolve.mockResolvedValue(null);
    const response = await POST(
      request({ offer: "upfront_49", token: "wrong" }),
    );
    expect(response.status).toBe(404);
    expect(h.sessionCreate).not.toHaveBeenCalled();
  });

  it("gives each Facebook checkout attempt a different browser proof", async () => {
    await POST(
      request({ offer: "upfront_49", token: "private-payment-token" }),
    );
    await POST(
      request({ offer: "upfront_49", token: "private-payment-token" }),
    );
    const first = h.sessionCreate.mock.calls[0]?.[0];
    const second = h.sessionCreate.mock.calls[1]?.[0];
    expect(first.metadata.browserProofHash).not.toBe(
      second.metadata.browserProofHash,
    );
    expect(h.sessionCreate.mock.calls[0]).toHaveLength(1);
    expect(h.sessionCreate.mock.calls[1]).toHaveLength(1);
  });

  it("collects Google details inside Stripe and charges £149", async () => {
    const response = await POST(
      request({ offer: "guided_149", consent: true }),
    );
    expect(response.status).toBe(201);
    expect(h.pending).toHaveBeenCalled();
    expect(h.sessionCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        ui_mode: "embedded_page",
        name_collection: { individual: { enabled: true } },
        phone_number_collection: { enabled: true },
        line_items: [
          expect.objectContaining({
            price_data: expect.objectContaining({ unit_amount: 14900 }),
          }),
        ],
      }),
    );
  });
});
