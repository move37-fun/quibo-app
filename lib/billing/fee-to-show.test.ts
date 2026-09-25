import { describe, expect, it } from "vitest";
import {
  INTERNAL_COHORT,
  LAUNCH_COHORT,
  LEGACY_FREE_COHORT,
  PAID_COHORT,
} from "@/config/billing";
import { feeToShowPence } from "@/lib/billing/fee-to-show";

/**
 * What a customer is TOLD they will pay, immediately before the click that charges
 * their card. The two properties worth pinning are both about not naming a figure we
 * would not act on.
 */
describe("feeToShowPence", () => {
  it("shows only the stored half-price mandate to a waitlist member", () => {
    const member = { kind: "member", percent: 50 } as const;
    expect(feeToShowPence(INTERNAL_COHORT, 4_951, member, 9_901)).toBe(4_951);
    expect(feeToShowPence(PAID_COHORT, 9_900, member, 9_901)).toBeNull();
    expect(feeToShowPence(PAID_COHORT, 4_951, member, null)).toBeNull();
  });

  it("shows no fee if waitlist membership cannot be read", () => {
    expect(
      feeToShowPence(PAID_COHORT, 9_900, { kind: "error" }, 9_901),
    ).toBeNull();
  });
  it("shows the amount stored on the mandate", () => {
    expect(feeToShowPence(PAID_COHORT, 4900)).toBe(4900);
  });

  it("returns the STORED amount verbatim, not a band", () => {
    // £12.34 is neither £49 nor £99. The fee is resolved and persisted when the
    // mandate is created and `chargeFilingFee` bills that stored value, so anything
    // that re-derives a price here quotes the customer a figure they never
    // authorised. This function cannot re-derive one — it never sees the claim — and
    // this case is what would fail if someone gave it access to one.
    expect(feeToShowPence(PAID_COHORT, 1234)).toBe(1234);
  });

  it("shows nothing when there is no mandate yet", () => {
    // CardMandateForm owns the figure on that path: it fetches the setup-intent,
    // which is what resolves and persists the amount in the first place.
    expect(feeToShowPence(PAID_COHORT, null)).toBeNull();
    expect(feeToShowPence(PAID_COHORT, undefined)).toBeNull();
  });

  it("shows the launch cohort its own price, not a band", () => {
    // Rich priced them at £10 on 12 Aug 2026 rather than free, so they save a card
    // like anyone else — "first-20 stays free" has not been true since. The £10 is
    // whatever was persisted, which is the point: this function does not know the
    // price and does not care which cohort earned it.
    expect(feeToShowPence(LAUNCH_COHORT, 1000)).toBe(1000);
  });

  /**
   * THE MONEY RULE. A saved mandate can outlive a chargeable cohort, and
   * `chargeFilingFee` re-checks the stored cohort and refuses — so showing a price
   * for one of these would name money the customer is never charged, on the screen
   * whose one job is that they can trust what it says.
   *
   * `null` is the fail-closed case specifically: `resolveCohortForLead` returns it
   * when the served count cannot be read, so a database hiccup must not put a price
   * on screen.
   */
  it.each([
    ["an internal cohort", INTERNAL_COHORT],
    ["the legacy free cohort", LEGACY_FREE_COHORT],
    ["an unrecognised cohort", "some-cohort-invented-later"],
    ["a null cohort (fail-closed)", null],
    ["an absent cohort", undefined],
  ])("shows nothing to %s, even holding a mandate", (_label, cohort) => {
    expect(feeToShowPence(cohort, 4900)).toBeNull();
  });
});
