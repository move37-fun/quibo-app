import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  cohort: null as string | null,
  leadError: false,
  purchase: null as { offer: string } | null,
  purchaseError: false,
}));

vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { cohort: state.cohort },
            error: state.leadError ? { message: "database unavailable" } : null,
          }),
        }),
      }),
    }),
  }),
}));
vi.mock("@/lib/billing/upfront-purchase", () => ({
  upfrontPurchaseForLead: async () => {
    if (state.purchaseError) throw new Error("database unavailable");
    return state.purchase;
  },
}));

import { requireAdPurchase } from "./ad-access";

beforeEach(() => {
  state.cohort = null;
  state.leadError = false;
  state.purchase = null;
  state.purchaseError = false;
});

describe("requireAdPurchase", () => {
  it("allows the legacy pay-at-end offer", async () => {
    state.cohort = "standard";
    expect(await requireAdPurchase("lead-1")).toBe("allowed");
  });

  it("rejects an unpaid £49 case", async () => {
    state.cohort = "ad-upfront-49";
    expect(await requireAdPurchase("lead-1")).toBe("payment_required");
  });

  it("allows a £49 case with its matching succeeded purchase", async () => {
    state.cohort = "ad-upfront-49";
    state.purchase = { offer: "upfront_49" };
    expect(await requireAdPurchase("lead-1")).toBe("allowed");
  });

  it("keeps a paid guided case out of self-service Documents", async () => {
    state.cohort = "ad-guided-149";
    state.purchase = { offer: "guided_149" };
    expect(await requireAdPurchase("lead-1")).toBe("unavailable");
  });

  it("fails closed when either lookup fails", async () => {
    state.leadError = true;
    expect(await requireAdPurchase("lead-1")).toBe("unavailable");
    state.leadError = false;
    state.cohort = "ad-upfront-49";
    state.purchaseError = true;
    expect(await requireAdPurchase("lead-1")).toBe("unavailable");
  });
});
