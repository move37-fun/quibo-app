import { expect, it, vi } from "vitest";
import { type OriginalDependencies, readOriginalPaidReturn } from "./original";

function setup() {
  const record = {
    id: "original",
    artifactId: "original-pdf",
    figures: { box20: 5000 },
  };
  const payments = {
    successfulPaymentForLead: vi.fn(async () => ({ id: "paid" })),
    authorizationForPayment: vi.fn(async () => "original"),
  };
  const authorizations = {
    recordById: vi.fn(async () => record),
    latestForLead: vi.fn(() => {
      throw new Error("later authorization must never replace original");
    }),
  };
  return {
    record,
    payments,
    authorizations,
    deps: {
      payments,
      authorizations,
      enabled: true,
    } as unknown as OriginalDependencies,
  };
}
it("reads original figures and artifact independently of revisions and later authorizations", async () => {
  const { deps, record, authorizations } = setup();
  expect(await readOriginalPaidReturn("lead", deps)).toEqual(record);
  expect(authorizations.recordById).toHaveBeenCalledWith("original", "lead");
  expect(authorizations.latestForLead).not.toHaveBeenCalled();
});
it("retains legacy fallback only without an explicit binding", async () => {
  const { deps, payments } = setup();
  payments.authorizationForPayment.mockResolvedValue(null as never);
  expect(await readOriginalPaidReturn("lead", deps)).toBeNull();
});
it("refuses a missing bound authorization", async () => {
  const { deps, authorizations } = setup();
  authorizations.recordById.mockResolvedValue(null as never);
  expect(await readOriginalPaidReturn("lead", deps)).toBe("unavailable");
});
it("does not require migration tables while disabled", async () => {
  const { deps, payments } = setup();
  deps.enabled = false;
  expect(await readOriginalPaidReturn("lead", deps)).toBeNull();
  expect(payments.successfulPaymentForLead).not.toHaveBeenCalled();
});
