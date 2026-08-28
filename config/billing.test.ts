import { describe, expect, it } from "vitest";
import {
  BILLING_ENABLED,
  bandedFeePence,
  cohortForServedCount,
  FEE_BAND_BOUNDARY_PENCE,
  feeToChargePence,
  INTERNAL_COHORT,
  INTRODUCTORY_FEE_AMOUNT,
  INTRODUCTORY_PRICING_ACTIVE,
  isBillingEligible,
  LAUNCH_COHORT,
  LAUNCH_COHORT_ALLOWANCE,
  LEGACY_FREE_COHORT,
  PAID_COHORT,
  PAID_COHORT_ASSIGNMENT_ENABLED,
  QUIBO_FEE_AMOUNT,
  QUIBO_FEE_CURRENCY,
  QUIBO_FEE_LOWER_BAND_AMOUNT,
} from "./billing";

describe("billing eligibility gate", () => {
  it("refuses an absent or unrecognised cohort, always", () => {
    // Default-closed on anything we do not recognise. The chargeable cohorts are
    // enumerated below, and `internal` is deliberately NOT one of them — our own
    // three walk-through rows must never be charged, which matters more now the
    // launch cohort is priced: an unlabelled staff row would be assigned it.
    // `null` is refused too — it is what `resolveCohortForLead` returns when the
    // served count cannot be read.
    for (const cohort of [
      INTERNAL_COHORT,
      LEGACY_FREE_COHORT,
      "",
      "other",
      "test-3",
      undefined,
      null,
    ]) {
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

describe("cohort constants", () => {
  // The internal cohort must not BE the launch one. That mattered when the launch
  // cohort was free — LAUNCH_COHORT_ALLOWANCE is a promise about how many real
  // subbies we serve at the launch price, so filing our own walk-through rows under
  // it would spend that allowance on us — and it matters MORE now that the launch
  // cohort is chargeable at £10: the internal rows would be billable too.
  it("keeps the internal cohort distinct from the launch and paid ones, and unchargeable", () => {
    expect(INTERNAL_COHORT).not.toBe(LAUNCH_COHORT);
    expect(INTERNAL_COHORT).not.toBe(PAID_COHORT);
    expect(isBillingEligible(INTERNAL_COHORT)).toBe(false);
  });

  // The July 2026 Meta cohort is held apart from the launch cohort precisely BECAUSE
  // the launch cohort is now chargeable at £10 and `resolveCohortForLead` hands it to
  // every new lead. One string cannot mean both "promised something in July we cannot
  // reconstruct" and "new lead who pays £10", so this asserts the separation rather
  // than trusting the string to stay distinct through a later rename.
  it("keeps the legacy free cohort distinct from every other cohort, and unchargeable", () => {
    expect(LEGACY_FREE_COHORT).not.toBe(LAUNCH_COHORT);
    expect(LEGACY_FREE_COHORT).not.toBe(PAID_COHORT);
    expect(LEGACY_FREE_COHORT).not.toBe(INTERNAL_COHORT);
    expect(isBillingEligible(LEGACY_FREE_COHORT)).toBe(false);
  });

  // Pinned by value as well as by eligibility. A typo in the constant would leave the
  // live rows carrying a string the code no longer names — still refused, so the
  // assertion above would pass while nothing could reason about those 28 any more.
  it("pins the legacy free cohort's stored value, which 28 live rows carry", () => {
    expect(LEGACY_FREE_COHORT).toBe("first-20-free");
  });
});

describe("cohortForServedCount", () => {
  // Asserted in BOTH gate states by passing the gate in, so the threshold
  // arithmetic stays covered while the real flag is shut — same reason
  // evaluateSecondCheck takes its thresholds as an argument.
  it("promotes nobody while the paid cohort is shut, at any count", () => {
    for (const served of [
      0,
      LAUNCH_COHORT_ALLOWANCE - 1,
      LAUNCH_COHORT_ALLOWANCE,
      LAUNCH_COHORT_ALLOWANCE + 1,
      9_999,
    ]) {
      expect(cohortForServedCount(served, false)).toBe(LAUNCH_COHORT);
    }
  });

  it("promotes at the allowance, inclusively, once the paid cohort is open", () => {
    // Guarded because the allowance is 0 since 28 Aug 2026, and the only count
    // below 0 is negative — which `resolveCohortForLead` refuses outright, so
    // asserting a cohort for it would be asserting an unreachable state. The
    // arithmetic below still pins the boundary itself in both configurations.
    if (LAUNCH_COHORT_ALLOWANCE > 0) {
      expect(cohortForServedCount(LAUNCH_COHORT_ALLOWANCE - 1, true)).toBe(
        LAUNCH_COHORT,
      );
    }
    expect(cohortForServedCount(LAUNCH_COHORT_ALLOWANCE, true)).toBe(
      PAID_COHORT,
    );
    expect(cohortForServedCount(LAUNCH_COHORT_ALLOWANCE + 1, true)).toBe(
      PAID_COHORT,
    );
  });

  // ⚠️ INVERTED ON 28 AUG 2026, and it used to assert the opposite ("puts an empty
  // ledger on the launch price, not the bands"). With the allowance retired to 0
  // there are no £10 places left to fall into, so an empty ledger is a BANDS lead —
  // which is the whole point of the change and the thing most likely to be "fixed"
  // back by someone reading the old intent. Strict `<` is what makes 0 mean none.
  it("puts an empty ledger on the bands, because no launch places remain", () => {
    expect(cohortForServedCount(0, true)).toBe(PAID_COHORT);
  });

  // Pinned so a "tidy-up" cannot quietly change how many clients get the launch
  // price, and so the gate's real value is asserted rather than assumed above.
  it("keeps the allowance retired and the promotion gate open", () => {
    expect(LAUNCH_COHORT_ALLOWANCE).toBe(0);
    expect(PAID_COHORT_ASSIGNMENT_ENABLED).toBe(true);
  });

  // ⚠️ REPLACES "makes £10 the ONLY price a real lead can be charged today", which
  // was true from 19 Aug 2026 until this change and is now exactly wrong. The two
  // constants still point in opposite directions and still have to be read together —
  // the gate is PERMISSION for the bands, the allowance is what makes them APPLY —
  // but both now favour the bands, so a new lead is charged £49/£99. Asserted end to
  // end because no single constant states it, and because flipping either one back
  // alone silently returns new leads to £10.
  it("makes the published bands the price a NEW lead is charged", () => {
    for (const served of [0, 1, 9_999]) {
      const assigned = cohortForServedCount(
        served,
        PAID_COHORT_ASSIGNMENT_ENABLED,
      );
      expect(assigned).toBe(PAID_COHORT);
      expect(isBillingEligible(assigned)).toBe(true);
      expect(feeToChargePence(assigned, 250_000)).toBe(QUIBO_FEE_AMOUNT);
      expect(feeToChargePence(assigned, 50_000)).toBe(
        QUIBO_FEE_LOWER_BAND_AMOUNT,
      );
      expect(feeToChargePence(assigned, 250_000)).not.toBe(
        INTRODUCTORY_FEE_AMOUNT,
      );
    }
  });

  // The £10 price is retired for NEW leads but must stay chargeable for the rows
  // that already carry the launch cohort — one mandate was saved at £10 on the
  // morning of 28 Aug 2026, and cohorts are write-once. So this asserts the half of
  // the old behaviour that deliberately survives.
  it("still prices an already-assigned launch-cohort lead at £10", () => {
    expect(isBillingEligible(LAUNCH_COHORT)).toBe(true);
    expect(feeToChargePence(LAUNCH_COHORT, 250_000)).toBe(
      INTRODUCTORY_FEE_AMOUNT,
    );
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
