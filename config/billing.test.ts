import { describe, expect, it } from "vitest";
import {
  BILLING_ENABLED,
  isBillingEligible,
  PAID_COHORT,
  QUIBO_FEE_AMOUNT,
  QUIBO_FEE_CURRENCY,
} from "./billing";

describe("billing eligibility gate", () => {
  it("refuses any non-paid cohort, always (First-20 safety)", () => {
    // The hard rule: only the paid cohort is ever eligible. Nothing else — not the
    // free First-20, not an empty/undefined cohort — may ever return true.
    for (const cohort of ["first-20", "", "other", undefined, null]) {
      expect(isBillingEligible(cohort as string | undefined | null)).toBe(
        false,
      );
    }
  });

  it("is closed while BILLING_ENABLED is false", () => {
    // Default-off: with the flag down, even the paid cohort is refused.
    if (!BILLING_ENABLED) {
      expect(isBillingEligible(PAID_COHORT)).toBe(false);
    }
  });

  it("allows only the paid cohort once BILLING_ENABLED is true", () => {
    // After the deliberate go-live flip, the paid cohort — and only it — is eligible.
    if (BILLING_ENABLED) {
      expect(isBillingEligible(PAID_COHORT)).toBe(true);
      expect(isBillingEligible("first-20")).toBe(false);
    }
  });

  it("exposes a sane fee config (pence, GBP)", () => {
    expect(Number.isInteger(QUIBO_FEE_AMOUNT)).toBe(true);
    expect(QUIBO_FEE_AMOUNT).toBeGreaterThan(0);
    expect(QUIBO_FEE_CURRENCY).toBe("gbp");
  });
});
