import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  baseUrl: "https://staging.quibo.co.uk",
  liveEnabled: undefined as string | undefined,
  secretKey: "sk_test_example",
  publishableKey: "pk_test_example",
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
      BASE_URL: h.baseUrl,
      AD_CHECKOUT_LIVE_ENABLED: h.liveEnabled,
      STRIPE_SECRET_KEY: h.secretKey,
      STRIPE_PUBLISHABLE_KEY: h.publishableKey,
    })[
      key as
        | "BASE_URL"
        | "AD_CHECKOUT_LIVE_ENABLED"
        | "STRIPE_SECRET_KEY"
        | "STRIPE_PUBLISHABLE_KEY"
    ],
}));

import { NextRequest } from "next/server";
import { POST } from "./route";

const request = (body: unknown) =>
  new NextRequest(`${h.baseUrl}/api/ad-checkout/start`, {
    method: "POST",
    headers: {
      origin: h.baseUrl,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.resetAllMocks();
  h.baseUrl = "https://staging.quibo.co.uk";
  h.liveEnabled = undefined;
  h.secretKey = "sk_test_example";
  h.publishableKey = "pk_test_example";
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
  it("keeps production closed before the launch switch is enabled", async () => {
    h.baseUrl = "https://quibo.co.uk";
    h.secretKey = "sk_live_example";
    h.publishableKey = "pk_live_example";
    expect(
      (await POST(request({ offer: "upfront_49", consent: true }))).status,
    ).toBe(404);
    expect(h.sessionCreate).not.toHaveBeenCalled();
  });

  it("requires an explicit request to begin live service", async () => {
    h.baseUrl = "https://quibo.co.uk";
    h.liveEnabled = "true";
    h.secretKey = "sk_live_example";
    h.publishableKey = "pk_live_example";
    expect(
      (await POST(request({ offer: "upfront_49", consent: true }))).status,
    ).toBe(400);
    expect(h.sessionCreate).not.toHaveBeenCalled();
  });

  it("starts live checkout with matching live keys after enablement", async () => {
    h.baseUrl = "https://quibo.co.uk";
    h.liveEnabled = "true";
    h.secretKey = "rk_live_example";
    h.publishableKey = "pk_live_example";
    h.sessionCreate.mockResolvedValue({
      id: "cs_live_1",
      client_secret: "cs_live_secret",
    });
    const response = await POST(
      request({ offer: "upfront_49", consent: true, earlyStart: true }),
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      publishableKey: "pk_live_example",
    });
    expect(h.sessionCreate).toHaveBeenCalledOnce();
    expect(h.sessionCreate.mock.calls[0]?.[0]?.metadata).toMatchObject({
      earlyStartVersion: "2026-11-06-v1",
      earlyStartAt: expect.any(String),
    });
    expect(h.sessionCreate.mock.calls[0]?.[0]?.adaptive_pricing).toEqual({
      enabled: false,
    });
    expect(h.sessionCreate.mock.calls[0]?.[0]?.locale).toBe("en-GB");
  });

  it("refuses a test secret key on production", async () => {
    h.baseUrl = "https://quibo.co.uk";
    h.liveEnabled = "true";
    h.publishableKey = "pk_live_example";
    expect(
      (await POST(request({ offer: "upfront_49", consent: true }))).status,
    ).toBe(503);
    expect(h.sessionCreate).not.toHaveBeenCalled();
  });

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
