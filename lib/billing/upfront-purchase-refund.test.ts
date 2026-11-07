import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  lookup: vi.fn(),
  update: vi.fn(),
  updateCalled: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: h.lookup }) }),
      update: (...args: unknown[]) => {
        h.updateCalled(...args);
        return {
          eq: () => ({
            eq: () => ({ select: () => ({ maybeSingle: h.update }) }),
          }),
        };
      },
    }),
  }),
}));

import { recordAdPurchaseRefund } from "./upfront-purchase";

beforeEach(() => {
  vi.resetAllMocks();
  h.lookup.mockResolvedValue({
    data: {
      id: "payment-1",
      cohort: "ad-upfront-49",
      amount_pence: 4900,
      currency: "gbp",
      status: "succeeded",
    },
    error: null,
  });
  h.update.mockResolvedValue({ data: { id: "payment-1" }, error: null });
});

const refund = {
  paymentIntentId: "pi_1",
  amountPence: 4900,
  currency: "gbp",
};

it("closes access after a full refund of an ad purchase", async () => {
  expect(await recordAdPurchaseRefund(refund)).toBe("updated");
  expect(h.updateCalled).toHaveBeenCalledWith(
    expect.objectContaining({ status: "refunded" }),
  );
});

it("ignores a partial refund so a paid case stays available", async () => {
  expect(await recordAdPurchaseRefund({ ...refund, amountPence: 1000 })).toBe(
    "ignored",
  );
  expect(h.updateCalled).not.toHaveBeenCalled();
});

it("does not change an ordinary calculator payment", async () => {
  h.lookup.mockResolvedValue({
    data: {
      id: "payment-2",
      cohort: "test-2",
      amount_pence: 4900,
      currency: "gbp",
      status: "succeeded",
    },
    error: null,
  });
  expect(await recordAdPurchaseRefund(refund)).toBe("ignored");
  expect(h.updateCalled).not.toHaveBeenCalled();
});

it("retries a database outage rather than acknowledging an unreconciled refund", async () => {
  h.lookup.mockResolvedValue({ data: null, error: { message: "db down" } });
  expect(await recordAdPurchaseRefund(refund)).toBe("unavailable");
});
