import { describe, expect, it } from "vitest";
import {
  BILLING_ENABLED,
  cohortForServedCount,
  INTERNAL_COHORT,
  INTRODUCTORY_PRICING_ACTIVE,
  isBillingEligible,
  isFreeFilingCohort,
  LAUNCH_COHORT,
  LAUNCH_COHORT_ALLOWANCE,
  LEGACY_FREE_COHORT,
  PAID_COHORT,
  PAID_COHORT_ASSIGNMENT_ENABLED,
  QUIBO_FEE_AMOUNT,
  QUIBO_FEE_CURRENCY,
} from "./billing";

describe("billing eligibility gate", () => {
  it("grants uncharged delivery only to explicitly free cohorts", () => {
    expect(isFreeFilingCohort(LEGACY_FREE_COHORT)).toBe(true);
    expect(isFreeFilingCohort(INTERNAL_COHORT)).toBe(true);
    expect(isFreeFilingCohort(null)).toBe(false);
    expect(isFreeFilingCohort("unknown")).toBe(false);
    expect(isFreeFilingCohort(PAID_COHORT)).toBe(!BILLING_ENABLED);
    expect(isFreeFilingCohort(LAUNCH_COHORT)).toBe(
      !BILLING_ENABLED || !INTRODUCTORY_PRICING_ACTIVE,
    );
  });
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

  // Historic launch leads remain eligible, but a newly saved mandate is £99.
  it("admits the historic launch cohort while its eligibility gate is open", () => {
    if (BILLING_ENABLED && INTRODUCTORY_PRICING_ACTIVE) {
      expect(isBillingEligible(LAUNCH_COHORT)).toBe(true);
    }
  });

  it("shuts the launch cohort out again the moment the discount ends", () => {
    // The one-line way back to a free first-20. The launch cohort is chargeable
    // ONLY while the legacy eligibility flag is on; this does not change price.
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
  // cohort is chargeable: the internal rows would be billable too.
  it("keeps the internal cohort distinct from the launch and paid ones, and unchargeable", () => {
    expect(INTERNAL_COHORT).not.toBe(LAUNCH_COHORT);
    expect(INTERNAL_COHORT).not.toBe(PAID_COHORT);
    expect(isBillingEligible(INTERNAL_COHORT)).toBe(false);
  });

  // The July 2026 Meta cohort is held apart from the launch cohort precisely BECAUSE
  // the launch cohort became chargeable. One string cannot mean both "promised
  // something in July we cannot reconstruct" and "eligible for a £99 mandate", so this asserts the separation rather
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

  // The "below the allowance" leg is guarded rather than deleted: with the launch
  // offer closed the allowance is 0, so every non-negative count is at or past it and
  // there is no below-case left to assert. A negative served count is not a valid
  // input (`resolveCohortForLead` refuses one), so asserting on `0 - 1` here would
  // pass while testing nothing. Reopening the offer restores the leg automatically.
  it("promotes at the allowance, inclusively, once the paid cohort is open", () => {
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

  // ⚠️ INVERTED 29 AUG 2026, and the old title is worth seeing next to the new one:
  // this read "puts an empty ledger on the launch price, not the bands". That was the
  // behaviour the £10 rested on — a lead arriving before anyone had been served got
  // the discount — and closing the offer is exactly what removes it.
  it("puts an empty ledger on the paid cohort, now the launch offer is closed", () => {
    expect(cohortForServedCount(0, true)).toBe(PAID_COHORT);
  });

  // Pinned so a "tidy-up" cannot quietly reopen the £10. BOTH lines are load-bearing:
  // either one on its own puts every new lead back on the launch price.
  it("keeps the launch offer closed and the promotion gate open", () => {
    expect(LAUNCH_COHORT_ALLOWANCE).toBe(0);
    expect(PAID_COHORT_ASSIGNMENT_ENABLED).toBe(true);
  });

  // ⚠️ THE NET EFFECT, asserted end to end because no single constant states it.
  // The cohort is write-once, while new mandates use the same £99 price for both
  // eligible cohorts.
  it("assigns every new lead to the paid cohort with the £99 purchase price", () => {
    expect(QUIBO_FEE_AMOUNT).toBe(9_900);
    for (const served of [0, 1, LAUNCH_COHORT_ALLOWANCE, 9_999]) {
      const assigned = cohortForServedCount(
        served,
        PAID_COHORT_ASSIGNMENT_ENABLED,
      );
      expect(assigned).toBe(PAID_COHORT);
      expect(isBillingEligible(assigned)).toBe(true);
    }
  });
});
