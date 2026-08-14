import { describe, expect, it } from "vitest";
import {
  BILLING_ENABLED,
  bandedFeePence,
  FEE_BAND_BOUNDARY_PENCE,
  feeToChargePence,
  INTRODUCTORY_FEE_AMOUNT,
  INTRODUCTORY_PRICING_ACTIVE,
  isBillingEligible,
  PAID_COHORT,
  QUIBO_FEE_AMOUNT,
  QUIBO_FEE_CURRENCY,
  QUIBO_FEE_LOWER_BAND_AMOUNT,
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

describe("bandedFeePence", () => {
  // Rich, 12 Aug: £49 for a claim under £999, £99 at £999 and over. The boundary
  // is INCLUSIVE of the higher band — he moved it down from £2,000 because a £49
  // fee cannot pay for its own acquisition at the measured cost per lead.
  it("charges the lower band below the boundary and the higher band at or on it", () => {
    expect(bandedFeePence(FEE_BAND_BOUNDARY_PENCE - 1)).toBe(
      QUIBO_FEE_LOWER_BAND_AMOUNT,
    );
    expect(bandedFeePence(FEE_BAND_BOUNDARY_PENCE)).toBe(QUIBO_FEE_AMOUNT);
    expect(bandedFeePence(FEE_BAND_BOUNDARY_PENCE + 1)).toBe(QUIBO_FEE_AMOUNT);
  });

  it("puts the boundary at £999 and the bands at £49 / £99", () => {
    // Pinned in pence so a "tidy-up" of the constants cannot silently re-price.
    expect(FEE_BAND_BOUNDARY_PENCE).toBe(99_900);
    expect(QUIBO_FEE_LOWER_BAND_AMOUNT).toBe(4_900);
    expect(QUIBO_FEE_AMOUNT).toBe(9_900);
  });

  it("charges the lower band on a zero claim rather than nothing", () => {
    expect(bandedFeePence(0)).toBe(QUIBO_FEE_LOWER_BAND_AMOUNT);
  });

  // Throwing matches lib/engine/calculator.ts, which rejects a non-finite or
  // negative total rather than computing from it. A pricing function that
  // silently returned a figure for rubbish input would charge someone that figure.
  it("throws on an invalid claim instead of guessing a price", () => {
    expect(() => bandedFeePence(-1)).toThrow();
    expect(() => bandedFeePence(Number.NaN)).toThrow();
    expect(() => bandedFeePence(Number.POSITIVE_INFINITY)).toThrow();
    expect(() => bandedFeePence(1.5)).toThrow();
  });
});

describe("feeToChargePence", () => {
  // Rich, 12 Aug: "We give them the discount as long as they do us video review".
  // While the introductory phase is on, every eligible charge is the £10 review
  // price regardless of claim size; the band takes over when it is switched off.
  it("charges the introductory price while active, and the band once it is not", () => {
    for (const claim of [0, 50_000, FEE_BAND_BOUNDARY_PENCE, 1_000_000]) {
      expect(feeToChargePence(claim)).toBe(
        INTRODUCTORY_PRICING_ACTIVE
          ? INTRODUCTORY_FEE_AMOUNT
          : bandedFeePence(claim),
      );
    }
  });

  it("never returns a non-positive or fractional amount", () => {
    for (const claim of [0, 1, 99_899, 99_900, 5_000_000]) {
      const fee = feeToChargePence(claim);
      expect(Number.isInteger(fee)).toBe(true);
      expect(fee).toBeGreaterThan(0);
    }
  });

  it("rejects an invalid claim even while the introductory price is flat", () => {
    // The intro price ignores the claim, so it would be easy to skip validation
    // here — but then a bad claim would only start failing at the flag flip.
    expect(() => feeToChargePence(-1)).toThrow();
    expect(() => feeToChargePence(Number.NaN)).toThrow();
  });
});
