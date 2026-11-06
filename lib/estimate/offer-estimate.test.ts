import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  status: "valid" as "valid" | "used" | "expired" | "not_found",
  leadId: "lead-1" as string | null,
  monthlyPay: 3000 as number | null,
}));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    resolveToken: async () => ({ status: state.status }),
    findLeadForUnexpiredToken: async () => state.leadId,
  }),
}));
vi.mock("@/lib/estimate/store", () => ({
  loadDeclaredMonthlyPay: async () => state.monthlyPay,
}));

import { declaredEstimateFrom } from "@/lib/estimate/declared-estimate";
import { loadOfferEstimate } from "@/lib/estimate/offer-estimate";

beforeEach(() => {
  state.status = "valid";
  state.leadId = "lead-1";
  state.monthlyPay = 3000;
});

describe("loadOfferEstimate", () => {
  it("uses the same range as the private estimate page", async () => {
    const expected = declaredEstimateFrom("3000");
    expect(expected.kind).toBe("estimate");
    if (expected.kind !== "estimate") return;
    expect(await loadOfferEstimate("private-token")).toEqual({
      kind: "estimate",
      low: expected.estimate.low,
      high: expected.estimate.high,
    });
  });

  it("keeps a used but unexpired link usable", async () => {
    state.status = "used";
    expect((await loadOfferEstimate("private-token")).kind).toBe("estimate");
  });

  it("hides whether an unknown token belongs to a lead", async () => {
    state.status = "not_found";
    expect(await loadOfferEstimate("guess")).toEqual({ kind: "not_found" });
  });

  it("does not reveal the estimate behind an expired token", async () => {
    state.status = "expired";
    expect(await loadOfferEstimate("expired")).toEqual({ kind: "expired" });
  });

  it("uses generic copy when the declared amount is missing", async () => {
    state.monthlyPay = null;
    expect(await loadOfferEstimate("private-token")).toEqual({
      kind: "generic",
    });
  });

  it("does not present a gated estimate as a refund range", async () => {
    state.monthlyPay = 6000;
    expect(await loadOfferEstimate("private-token")).toEqual({
      kind: "unavailable",
    });
  });
});
