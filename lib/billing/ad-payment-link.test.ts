import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ baseUrl: "https://staging.quibo.co.uk" }));
vi.mock("@/lib/env", () => ({
  readEnv: (name: string) => (name === "BASE_URL" ? state.baseUrl : undefined),
}));
vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase: () => null }));

import { AD_OFFER } from "@/lib/marketing/ad-offer";
import {
  createAdPaymentLink,
  createPendingGoogleCheckout,
  memoryAdPaymentLinkStore,
  resolveAdPaymentLink,
} from "./ad-payment-link";

beforeEach(() => {
  memoryAdPaymentLinkStore.clear();
  vi.useRealTimers();
});

it("creates a £49 Facebook payment link that cannot be reused for another offer", async () => {
  expect(AD_OFFER.upfront_49.amountPence).toBe(4900);
  const created = await createAdPaymentLink("lead-49", "upfront_49");
  expect(created?.url).toMatch(
    /^https:\/\/staging\.quibo\.co\.uk\/cis-refund-upfront\/[A-Za-z0-9_-]+$/,
  );
  expect(created?.token).toBeTruthy();
  expect(await resolveAdPaymentLink(created?.token ?? "")).toEqual({
    id: expect.any(String),
    leadId: "lead-49",
    offer: "upfront_49",
  });
  expect(await createAdPaymentLink("lead-49", "upfront_49")).toBeNull();
});

it("stores only a hash and refuses an expired or revoked payment link", async () => {
  const created = await createAdPaymentLink("lead-149", "guided_149");
  expect(AD_OFFER.guided_149.amountPence).toBe(14900);
  expect(created).not.toBeNull();
  expect(memoryAdPaymentLinkStore.inspect()[0]?.tokenHash).not.toContain(
    created?.token,
  );
  await memoryAdPaymentLinkStore.revoke(created?.token ?? "");
  expect(await resolveAdPaymentLink(created?.token ?? "")).toBeNull();

  const another = await createAdPaymentLink("another-lead", "guided_149");
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 91 * 24 * 60 * 60 * 1000);
  expect(await resolveAdPaymentLink(another?.token ?? "")).toBeNull();
});

it("creates a Google pending checkout with a durable consent record and no token", async () => {
  const pending = await createPendingGoogleCheckout("upfront_49", {
    version: "v3",
    acceptedAt: "2026-11-06T10:00:00.000Z",
  });
  expect(pending?.id).toBeTruthy();
  expect(memoryAdPaymentLinkStore.inspect()[0]).toMatchObject({
    origin: "google",
    offer: "upfront_49",
    leadId: null,
    tokenHash: null,
    consentVersion: "v3",
  });
});
