import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import {
  receiptPaymentForToken,
  receiptTokenHash,
  SupabasePaymentReceiptStore,
} from "./payment-receipt-store";
import { MemoryPaymentStore } from "./store";

it("resolves only the receipt's paid lead, independently of upload expiry", async () => {
  const payments = new MemoryPaymentStore();
  const id = String(
    (
      await payments.createMandate({
        leadId: "owner",
        stripeCustomerId: "cus_fixture",
        stripeSetupIntentId: "seti_fixture",
        amountPence: 9900,
        currency: "gbp",
      })
    ).id,
  );
  await payments.recordChargeAttempt(id, "pi_fixture");
  await payments.updateChargeStatus("pi_fixture", "succeeded");
  const lookup = vi.fn(async () => id);
  expect(
    await receiptPaymentForToken(
      "a".repeat(64),
      { paymentForToken: lookup },
      payments,
    ),
  ).toMatchObject({ leadId: "owner" });
  expect(lookup).toHaveBeenCalledWith(
    "ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb",
  );
  const row = await payments.get(id);
  if (row) row.status = "failed";
  expect(
    await receiptPaymentForToken(
      "a".repeat(64),
      { paymentForToken: lookup },
      payments,
    ),
  ).toBeNull();
});
it("refuses revoked, unknown and malformed tokens without exposing another purchase", async () => {
  const paymentForToken = vi.fn(async () => null);
  const payments = new MemoryPaymentStore();
  expect(
    await receiptPaymentForToken("a".repeat(64), { paymentForToken }, payments),
  ).toBeNull();
  paymentForToken.mockClear();
  for (const token of [undefined, "", "other", "A".repeat(64), "a".repeat(65)])
    expect(
      await receiptPaymentForToken(token, { paymentForToken }, payments),
    ).toBeNull();
  expect(paymentForToken).not.toHaveBeenCalled();
});
it("does not reinterpret an unavailable receipt store as an anonymous download", async () => {
  await expect(
    receiptPaymentForToken("a".repeat(64), {
      paymentForToken: async () => {
        throw new Error("offline");
      },
    }),
  ).rejects.toThrow();
});
it("never replaces an existing download hash when the same payment is replayed", async () => {
  const upsert = vi.fn(() => ({
    select: async () => ({ data: [], error: null }),
  }));
  const retry = {
    eq: vi.fn(() => retry),
    is: vi.fn(() => retry),
    select: async () => ({ data: [], error: null }),
  };
  const db = {
    from: () => ({ upsert, update: () => retry }),
  } as unknown as SupabaseClient;
  expect(
    await new SupabasePaymentReceiptStore(db).claim("payment", "b".repeat(64)),
  ).toBe("exists");
  expect(retry.eq).toHaveBeenCalledWith("delivery_status", "retryable");
  expect(upsert).toHaveBeenCalledWith(
    { payment_id: "payment", token_hash: "b".repeat(64) },
    { onConflict: "payment_id", ignoreDuplicates: true },
  );
});
it("persists only the digest of the download token", async () => {
  expect(await receiptTokenHash("a".repeat(64))).toBe(
    "ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb",
  );
});
