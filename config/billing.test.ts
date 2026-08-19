import { describe, expect, it } from "vitest";
import {
  BILLING_ENABLED,
  bandedFeePence,
  FEE_BAND_BOUNDARY_PENCE,
  feeToChargePence,
  INTRODUCTORY_FEE_AMOUNT,
  INTRODUCTORY_PRICING_ACTIVE,
  isBillingEligible,
  LAUNCH_COHORT,
  PAID_COHORT,
  QUIBO_FEE_AMOUNT,
  QUIBO_FEE_CURRENCY,
  QUIBO_FEE_LOWER_BAND_AMOUNT,
} from "./billing";

describe("billing eligibility gate", () => {
  it("refuses an absent or unrecognised cohort, always", () => {
    // Default-closed on anything we do not recognise. The chargeable cohorts are
    // enumerated below; null is NOT one of them — it is what
    // `resolveCohortForLead` returns when the served count cannot be read, and
    // what 3 of the 31 live leads carry.
    for (const cohort of ["", "other", "test-3", undefined, null]) {
      expect(isBillingEligible(cohort as string | undefined | null)).toBe(
        false,
      );
    }
  });

  it("is closed while BILLING_ENABLED is false", () => {
    // Default-off: with the outer flag down, NEITHER cohort is chargeable.
    if (!BILLING_ENABLED) {
      expect(isBillingEligible(PAID_COHORT)).toBe(false);
      expect(isBillingEligible(LAUNCH_COHORT)).toBe(false);
    }
  });

  it("admits the paid cohort once BILLING_ENABLED is true", () => {
    if (BILLING_ENABLED) {
      expect(isBillingEligible(PAID_COHORT)).toBe(true);
    }
  });

  // ⚠️ THE DELIBERATE WIDENING — read before "simplifying" this gate back.
  // It used to admit the paid cohort ALONE, and that was the whole mechanism
  // behind "the first 20 can never be charged". Rich, 12 Aug 2026: "We give them
  // the discount as long as they do us video review" — the £10 IS the launch
  // cohort's price, so they must be chargeable for it to reach them at all.
  // Charging them £10 rather than nothing is a product decision (see the Things
  // task "Wire the agreed £10 first-20 discount to the right cohort"), pinned by
  // a test so it can never read as an accident.
  it("admits the launch cohort while the £10 discount is running", () => {
    if (BILLING_ENABLED && INTRODUCTORY_PRICING_ACTIVE) {
      expect(isBillingEligible(LAUNCH_COHORT)).toBe(true);
    }
  });

  it("shuts the launch cohort out again the moment the discount ends", () => {
    // The one-line way back to a free first-20. The launch cohort is chargeable
    // ONLY through the introductory price and never through the bands, so ending
    // the introductory phase makes them free again rather than re-pricing them at
    // £49/£99 — the failure that would charge a testimonial customer full price.
    if (!INTRODUCTORY_PRICING_ACTIVE) {
      expect(isBillingEligible(LAUNCH_COHORT)).toBe(false);
    }
  });

  it("pins the flags the assertions above branch on", () => {
    // Without this, flipping either flag would make those conditional assertions
    // vacuously pass instead of failing. Both are pricing decisions: change the
    // expectation here deliberately, or not at all.
    expect(BILLING_ENABLED).toBe(true);
    expect(INTRODUCTORY_PRICING_ACTIVE).toBe(true);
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
  // THE DEFECT THIS REPLACED, worth stating because both halves were inverted:
  // the introductory price was returned for EVERY cohort, so the paid cohort —
  // whose £49/£99 bands are published on the homepage and in Terms — would have
  // been charged £10, while the launch cohort Rich agreed should pay £10 could not
  // be charged at all. Price now follows the cohort, and only the cohort.
  it("charges the launch cohort the £10 review discount, whatever the claim", () => {
    for (const claim of [0, 50_000, FEE_BAND_BOUNDARY_PENCE, 1_000_000]) {
      expect(feeToChargePence(LAUNCH_COHORT, claim)).toBe(
        INTRODUCTORY_FEE_AMOUNT,
      );
    }
    expect(INTRODUCTORY_FEE_AMOUNT).toBe(1_000);
  });

  it("charges the paid cohort its published band, never the discount", () => {
    expect(feeToChargePence(PAID_COHORT, FEE_BAND_BOUNDARY_PENCE - 1)).toBe(
      QUIBO_FEE_LOWER_BAND_AMOUNT,
    );
    expect(feeToChargePence(PAID_COHORT, FEE_BAND_BOUNDARY_PENCE)).toBe(
      QUIBO_FEE_AMOUNT,
    );
    // The regression that matters: £10 is the launch cohort's price and nobody
    // else's, so it must not surface here even while the discount is running.
    expect(feeToChargePence(PAID_COHORT, FEE_BAND_BOUNDARY_PENCE)).not.toBe(
      INTRODUCTORY_FEE_AMOUNT,
    );
  });

  it("prices the two cohorts differently on the same claim", () => {
    // A typical CIS claim (low thousands) sits in the upper band, so this is the
    // everyday case: £10 for a launch customer, £99 for a paid one.
    const claim = 250_000;
    expect(feeToChargePence(LAUNCH_COHORT, claim)).toBe(1_000);
    expect(feeToChargePence(PAID_COHORT, claim)).toBe(9_900);
  });

  it("never returns a non-positive or fractional amount for either cohort", () => {
    for (const cohort of [LAUNCH_COHORT, PAID_COHORT] as const) {
      for (const claim of [0, 1, 99_899, 99_900, 5_000_000]) {
        const fee = feeToChargePence(cohort, claim);
        expect(Number.isInteger(fee)).toBe(true);
        expect(fee).toBeGreaterThan(0);
      }
    }
  });

  it("rejects an invalid claim even for the flat £10 launch price", () => {
    // The £10 ignores the claim, so it would be easy to skip validation here —
    // and then a bad claim would only start failing once the discount ended.
    expect(() => feeToChargePence(LAUNCH_COHORT, -1)).toThrow();
    expect(() => feeToChargePence(LAUNCH_COHORT, Number.NaN)).toThrow();
    expect(() => feeToChargePence(PAID_COHORT, 1.5)).toThrow();
  });
});
