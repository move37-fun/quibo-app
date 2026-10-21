import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase: () => null }));

import { demoResult } from "@/app/dev/return-preview/fixture";
import { MemoryPaymentStore } from "@/lib/billing/store";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import { bindAuthorizationForCharge, resolvePaidPurchase } from "./purchase";
import { MemoryRevisionStore } from "./store";
import type { PaidReturnPurchase } from "./types";

async function setup() {
  const leadId = crypto.randomUUID();
  const payments = new MemoryPaymentStore();
  const authorizations = getAuthorizationStore();
  const revisions = new MemoryRevisionStore();
  const saved = await authorizations.saveAuthorizationRecord({
    leadId,
    profileId: null,
    taxYear: "2025/26",
    taxRegion: "rest_of_uk",
    result: demoResult,
    claimCount: 1,
    acknowledgedFlagCodes: [],
    dispositionRevision: 0,
    documentRemovalRevision: 0,
    preparedArtifactId: "original-artifact",
  });
  if (!saved || saved === "stale_documents") throw new Error("Missing fixture");
  const p = await payments.createMandate({
    leadId,
    stripeCustomerId: "cus_test",
    stripeSetupIntentId: "seti_test",
    amountPence: 4900,
    currency: "gbp",
  });
  const paymentId = String(p.id);
  await payments.attachPaymentMethod(paymentId, "pm_test");
  await payments.recordChargeAttempt(paymentId, "pi_test");
  await payments.updateChargeStatus("pi_test", "succeeded");
  let persisted: PaidReturnPurchase | null = null;
  const persist = vi.fn(async (input: Omit<PaidReturnPurchase, "id">) => {
    persisted ??= { id: "purchase", ...input };
    return persisted;
  });
  return {
    leadId,
    paymentId,
    original: saved,
    deps: { payments, authorizations, revisions, persist },
  };
}
describe("original purchase recovery", () => {
  it("binds a pending charge to its original but refuses amendment entitlement until success", async () => {
    const { leadId, paymentId, original, deps } = await setup();
    await deps.payments.bindPaymentAuthorization(
      paymentId,
      original.id,
      leadId,
    );
    // A separate pending mandate has no amendment entitlement.
    const pending = await deps.payments.createMandate({
      leadId: "pending",
      stripeCustomerId: "cus_test",
      stripeSetupIntentId: "seti_pending",
      amountPence: 9900,
      currency: "gbp",
    });
    expect(await resolvePaidPurchase("pending", "2025/26", deps)).toEqual({
      kind: "error",
      code: "purchase_unavailable",
    });
    expect(typeof bindAuthorizationForCharge).toBe("function");
    expect(
      await bindAuthorizationForCharge(paymentId, leadId, deps),
    ).toMatchObject({ id: original.id });
    expect(
      await bindAuthorizationForCharge(String(pending.id), "foreign", deps),
    ).toMatchObject({ kind: "error" });
  });
  it("binds a historical £49 success and repeats completion without repricing", async () => {
    const { leadId, original, deps } = await setup();
    const a = await resolvePaidPurchase(leadId, "2025/26", deps);
    expect(a).toMatchObject({
      leadId,
      taxYear: "2025/26",
      originalAuthorizationId: original.id,
    });
    expect(await resolvePaidPurchase(leadId, "2025/26", deps)).toEqual(a);
  });
  it("keeps the original purchase bound after a later authorization", async () => {
    const { leadId, paymentId, original, deps } = await setup();
    await deps.payments.bindPaymentAuthorization(
      paymentId,
      original.id,
      leadId,
    );
    await deps.authorizations.saveAuthorization({
      leadId,
      profileId: null,
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      result: { ...demoResult, boxes: { ...demoResult.boxes, box20: 99 } },
      claimCount: 1,
      acknowledgedFlagCodes: [],
      dispositionRevision: 0,
      documentRemovalRevision: 0,
      preparedArtifactId: "later-artifact",
    });
    expect(await resolvePaidPurchase(leadId, "2025/26", deps)).toMatchObject({
      originalAuthorizationId: original.id,
    });
  });
  it("binds identical historical figures even when their PDF artifacts differ", async () => {
    const { leadId, paymentId, original, deps } = await setup();
    await deps.authorizations.saveAuthorization({
      leadId,
      profileId: null,
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      result: demoResult,
      claimCount: 1,
      acknowledgedFlagCodes: [],
      dispositionRevision: 0,
      documentRemovalRevision: 0,
      preparedArtifactId: "replacement-artifact",
    });
    expect(
      await bindAuthorizationForCharge(paymentId, leadId, deps),
    ).toMatchObject({
      id: original.id,
    });
    expect(await resolvePaidPurchase(leadId, "2025/26", deps)).toMatchObject({
      originalAuthorizationId: original.id,
    });
  });
  it("refuses unpaid, wrong-year and foreign associations", async () => {
    const { leadId, paymentId, original, deps } = await setup();
    expect(await resolvePaidPurchase("foreign", "2025/26", deps)).toEqual({
      kind: "error",
      code: "purchase_unavailable",
    });
    expect(await resolvePaidPurchase(leadId, "2024/25", deps)).toEqual({
      kind: "error",
      code: "purchase_unavailable",
    });
    await deps.payments.bindPaymentAuthorization(
      paymentId,
      "foreign-authorization",
      leadId,
    );
    expect(await resolvePaidPurchase(leadId, "2025/26", deps)).toEqual({
      kind: "error",
      code: "purchase_unavailable",
    });
    expect(original.id).not.toBe("foreign-authorization");
  });
  it("refuses ambiguous historical figures without binding or inventing an original", async () => {
    const { leadId, deps } = await setup();
    await deps.authorizations.saveAuthorization({
      leadId,
      profileId: null,
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      result: { ...demoResult, boxes: { ...demoResult.boxes, box20: 99 } },
      claimCount: 1,
      acknowledgedFlagCodes: [],
      dispositionRevision: 0,
      documentRemovalRevision: 0,
      preparedArtifactId: "later-artifact",
    });
    expect(await resolvePaidPurchase(leadId, "2025/26", deps)).toEqual({
      kind: "error",
      code: "purchase_unavailable",
    });
    expect(deps.persist).not.toHaveBeenCalled();
  });
});
