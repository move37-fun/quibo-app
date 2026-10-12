import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ paid: false, unavailable: false }));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    successfulPaymentForLead: async () => {
      if (state.unavailable) throw new Error("Read failed");
      return state.paid ? { id: "paid" } : null;
    },
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (target: string) => {
    throw new Error(`REDIRECT:${target}`);
  },
}));

import { paidCaseEditResponse, redirectPaidCase } from "./paid-case";

beforeEach(() => {
  state.paid = false;
  state.unavailable = false;
});
it("allows an unpaid case to continue", async () => {
  await expect(redirectPaidCase("lead", "/return")).resolves.toBeUndefined();
});
it("redirects a paid case before loading editable documents or questions", async () => {
  state.paid = true;
  await expect(redirectPaidCase("lead", "/return")).rejects.toThrow(
    "REDIRECT:/return",
  );
});
it("does not treat an unreadable payment as unpaid", async () => {
  state.unavailable = true;
  await expect(redirectPaidCase("lead", "/return")).rejects.toThrow(
    "Read failed",
  );
});
it("refuses document mutations after payment", async () => {
  state.paid = true;
  const response = await paidCaseEditResponse("lead");
  expect(response?.status).toBe(409);
  expect(await response?.json()).toMatchObject({
    ok: false,
    error: "contact_support",
  });
});
it("closes document edits during a payment lookup failure", async () => {
  state.unavailable = true;
  expect((await paidCaseEditResponse("lead"))?.status).toBe(503);
});
