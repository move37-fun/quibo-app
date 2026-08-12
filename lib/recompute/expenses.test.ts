import { describe, expect, it } from "vitest";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { Answer, ConfirmedClaim } from "@/lib/live-questions/types";
import { computeExpenseComponents } from "./expenses";

/** A ConfirmedClaim shaped only as far as computeExpenseComponents reads it. */
function claim(claimablePence: number): ConfirmedClaim {
  return {
    // The branded proposal is irrelevant to summing; the cast keeps the fixture
    // small rather than reconstructing a whole Proposal to sum one integer.
    proposal: {} as ConfirmedClaim["proposal"],
    category: "materials",
    claimablePence,
    evidence: "document",
  };
}

function applied(confirmed: ConfirmedClaim[]): AppliedAnswers {
  return { confirmed, excluded: [], outstanding: [] };
}

describe("computeExpenseComponents", () => {
  it("sums the confirmed claims", () => {
    const out = computeExpenseComponents(
      applied([claim(1000), claim(2500)]),
      [],
      "2025/26",
      12,
    );
    expect(out.confirmedClaimsPence).toBe(3500);
    expect(out.totalPence).toBe(3500);
    expect(out.withheld).toEqual([]);
  });

  it("adds a mileage claim for a signed-off year", () => {
    const answers: Answer[] = [
      {
        questionId: "motor_method",
        kind: "motor_method",
        method: "mileage",
        businessMiles: 100,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 12);
    // 100 miles × 45p = £45.00
    expect(out.mileagePence).toBe(4500);
    expect(out.totalPence).toBe(4500);
  });

  it("WITHHOLDS mileage for a year whose rates are not signed off", () => {
    const answers: Answer[] = [
      {
        questionId: "motor_method",
        kind: "motor_method",
        method: "mileage",
        businessMiles: 100,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2023/24", 12);
    // null, NOT 0 — we are withholding, not asserting a nil claim.
    expect(out.mileagePence).toBeNull();
    expect(out.withheld).toContain("mileage_rates_not_signed_off");
    expect(out.totalPence).toBe(0);
  });

  it("claims missing vehicle costs on actuals", () => {
    const answers: Answer[] = [
      {
        questionId: "motor_method",
        kind: "motor_method",
        method: "actuals",
        businessMiles: null,
      },
      {
        questionId: "missing_vehicle_costs",
        kind: "missing_vehicle_costs",
        additionalPence: 7500,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 12);
    expect(out.missingVehiclePence).toBe(7500);
    expect(out.totalPence).toBe(7500);
  });

  it("REFUSES missing vehicle costs under a mileage lock", () => {
    // The flat mileage rate already covers running costs, so adding them is the
    // double-claim the method lock exists to prevent — and invisible either way.
    const answers: Answer[] = [
      {
        questionId: "motor_method",
        kind: "motor_method",
        method: "mileage",
        businessMiles: 0,
      },
      {
        questionId: "missing_vehicle_costs",
        kind: "missing_vehicle_costs",
        additionalPence: 7500,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 12);
    expect(out.missingVehiclePence).toBe(0);
  });

  it("claims use of home per month at the banded rate", () => {
    const answers: Answer[] = [
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 60,
      },
    ];
    // 51–100 hours ⇒ £18/month. 12 months ⇒ £216.
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 12);
    expect(out.useOfHomePence).toBe(21_600);
  });

  it("scales use of home by the month count rather than assuming a full year", () => {
    const answers: Answer[] = [
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 60,
      },
    ];
    // 3 months ⇒ £54. Defaulting to 12 here would OVER-claim by £162.
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 3);
    expect(out.useOfHomePence).toBe(5_400);
  });

  it("WITHHOLDS use of home when the hours qualify but months is unanswered", () => {
    // Distinct from the below-minimum case: this one means we are waiting on
    // them, not that the method doesn't apply. Computing it at zero months
    // would render a £0 line that reads as a decided nil claim.
    const answers: Answer[] = [
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 60,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2025/26", null);
    expect(out.useOfHomePence).toBeNull();
    expect(out.withheld).toContain("use_of_home_months_not_answered");
    expect(out.totalPence).toBe(0);
  });

  it("WITHHOLDS use of home below the 25-hour floor", () => {
    const answers: Answer[] = [
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 10,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 12);
    expect(out.useOfHomePence).toBeNull();
    expect(out.withheld).toContain("use_of_home_below_minimum");
    expect(out.totalPence).toBe(0);
  });
});
