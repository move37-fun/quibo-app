import { describe, expect, it } from "vitest";
import type { TaxRegion } from "@/config/tax-rates";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { Answer } from "@/lib/live-questions/types";
import type { RecomputeResult } from "@/lib/recompute/types";
import { formCalculationExplanation } from "./form-calculation-explanation";

const result = {
  expenses: {
    confirmedClaimsPence: 123_45,
    manualCostsPence: 20_00,
    missingVehiclePence: 0,
    vanPurchasePence: 0,
    mileagePence: 0,
    useOfHomePence: 0,
    totalPence: 143_45,
    withheld: [],
  },
  boxes: {
    box9: 30_000,
    box10: 200,
    box20: 144,
    box21: 30_056,
    box24_1: null,
    box25: 500,
    box28: 29_556,
    box31: 29_556,
    box38: 6_000,
  },
  taxDuePence: 4_077_60,
  overpaidPence: 1_922_40,
} as unknown as RecomputeResult;

describe("formCalculationExplanation", () => {
  it("explains zero claims from confirmed decisions and excluded groups", () => {
    const applied = {
      confirmed: [
        {
          proposal: {
            group: {
              merchantKey: "travelodge",
              exampleDescription: "TRAVELODGE MANCHESTER",
              totalPence: 6_900,
            },
          },
          category: "travel_and_subsistence",
          claimablePence: 0,
          basis: null,
        },
        {
          proposal: {
            group: {
              merchantKey: "fuel",
              exampleDescription: "BP FUEL",
              totalPence: 2_000,
            },
          },
          category: "motor_and_fuel",
          claimablePence: 0,
          basis: {
            grossPence: 2_000,
            declaredSpentPence: null,
            privateUsePercent: 100,
          },
        },
        {
          proposal: {
            group: {
              merchantKey: "supplies",
              exampleDescription: "SUPPLIES SHOP",
              totalPence: 3_000,
            },
          },
          category: "materials",
          claimablePence: 0,
          basis: {
            grossPence: 3_000,
            declaredSpentPence: 0,
            privateUsePercent: null,
          },
        },
      ],
      excluded: [
        {
          group: {
            merchantKey: "subway",
            exampleDescription: "SUBWAY BRISTOL",
            totalPence: 4_100,
          },
          reason: "You told us this was personal spending.",
        },
        {
          group: {
            merchantKey: "gift",
            exampleDescription: "CLIENT GIFT",
            totalPence: 2_500,
          },
          reason: "Never allowable (client entertaining).",
        },
      ],
    } as unknown as AppliedAnswers;
    const report = formCalculationExplanation(
      {
        ...result,
        expenses: {
          ...result.expenses,
          confirmedClaimsPence: 0,
          totalPence: 2_000,
        },
      },
      "rest_of_uk",
      "2025/26",
      [],
      applied,
    );
    const details =
      report.find((row) => row.box === "20")?.expenseDetails ?? [];
    expect(details).toContainEqual(
      expect.objectContaining({
        source: "TRAVELODGE MANCHESTER",
        claimedPence: 0,
        category: "travel_and_subsistence",
        reason: expect.stringMatching(/no payments.*selected.*work/i),
      }),
    );
    expect(details).toContainEqual(
      expect.objectContaining({
        source: "BP FUEL",
        claimedPence: 0,
        reason: expect.stringMatching(/100% private use/i),
      }),
    );
    expect(details).toContainEqual(
      expect.objectContaining({
        source: "SUBWAY BRISTOL",
        claimedPence: 0,
        category: "not_claimed",
        reason: "You told us this was personal spending.",
      }),
    );
    expect(details).toContainEqual(
      expect.objectContaining({
        source: "SUPPLIES SHOP",
        reason: "You confirmed that none of this spending was for work.",
      }),
    );
    expect(details).toContainEqual(
      expect.objectContaining({
        source: "CLIENT GIFT",
        category: "not_claimed",
        reason: "Never allowable (client entertaining).",
      }),
    );
  });
  it("traces the actual rounded PDF box values back to their inputs", () => {
    const report = formCalculationExplanation(
      result,
      "rest_of_uk" as TaxRegion,
      "2025/26",
    );
    expect(report.find((row) => row.box === "20")).toMatchObject({
      result: "£144",
      destination: "SA103S box 20",
    });
    expect(report.find((row) => row.box === "20")?.inputs).toContain(
      "Confirmed statement costs £123.45",
    );
    expect(report.find((row) => row.box === "20")?.expenseBreakdown).toEqual([
      { label: "Confirmed statement costs", amount: "£123.45" },
      { label: "Extra costs you entered", amount: "£20.00" },
    ]);
    expect(report.find((row) => row.box === "21")?.formula).toContain(
      "£30,000 + £200 − £144 = £30,056",
    );
    expect(report.find((row) => row.box === "28")?.formula).toContain(
      "£30,056 − £0 − £500 = £29,556",
    );
    expect(report.find((row) => row.box === "25")?.result).toBe("£500");
    expect(report.find((row) => row.box === "24.1")?.result).toBe("Blank");
  });

  it("keeps indicative tax and overpayment out of official SA103S boxes", () => {
    const report = formCalculationExplanation(result, "rest_of_uk", "2025/26");
    expect(report.find((row) => row.id === "tax")?.destination).toContain(
      "calculation appendix",
    );
    expect(
      report.find((row) => row.id === "overpayment")?.destination,
    ).toContain("calculation appendix");
    expect(report.find((row) => row.id === "overpayment")?.formula).toContain(
      "£6,000.00 − £4,077.60 = £1,922.40",
    );
  });

  it("marks a nonpositive taxable profit as blank on the form", () => {
    const report = formCalculationExplanation(
      {
        ...result,
        boxes: { ...result.boxes, box28: null, box31: null },
      },
      "rest_of_uk",
      "2025/26",
    );
    expect(report.find((row) => row.box === "28")?.result).toBe("Blank");
    expect(report.find((row) => row.box === "31")?.result).toBe("Blank");
  });

  it("shows question inputs and signed-off rates for mileage, home, and a car allowance", () => {
    const answers = [
      {
        kind: "vehicle_roster",
        vehicles: [
          { id: "car-1", label: "Mileage car", kind: "car" },
          { id: "car-2", label: "Work car", kind: "car" },
        ],
      },
      {
        kind: "motor_method",
        vehicleId: "car-1",
        method: "mileage",
        businessMiles: 12_000,
      },
      {
        kind: "motor_method",
        vehicleId: "car-2",
        method: "actuals",
        businessMiles: null,
      },
      { kind: "use_of_home_hours", hoursPerMonth: 60 },
      { kind: "use_of_home_months", monthsWorkedFromHome: 10 },
      { kind: "vehicle_acquisition", vehicleId: "car-2", costPence: 2_000_000 },
      {
        kind: "vehicle_private_use",
        vehicleId: "car-2",
        privateUsePercent: 20,
      },
      {
        kind: "vehicle_private_use",
        vehicleId: "car-1",
        privateUsePercent: 20,
      },
      {
        kind: "missing_vehicle_costs",
        vehicleId: "car-1",
        additionalPence: 10_000,
      },
    ] as unknown as Answer[];
    const withInputs = {
      ...result,
      expenses: {
        ...result.expenses,
        mileagePence: 500_000,
        useOfHomePence: 18_000,
        totalPence: result.expenses.totalPence + 518_000,
      },
      boxes: {
        ...result.boxes,
        box20: 5_324,
        box21: 24_876,
        box25: 2_880,
        box28: 21_996,
        box31: 21_996,
      },
      taxDuePence: 245_076,
      overpaidPence: 354_924,
      capitalAllowances: [
        {
          vehicleId: "car-2",
          kind: "allowed",
          allowancePence: 288_000,
          treatment: "main_pool",
        },
      ],
    } as RecomputeResult;
    const report = formCalculationExplanation(
      withInputs,
      "rest_of_uk",
      "2025/26",
      answers,
      undefined,
    );
    const expenseInputs = report.find((row) => row.box === "20")?.inputs ?? [];
    expect(expenseInputs).toContain(
      "Mileage: 10,000 miles × 45p + 2,000 miles × 25p = £5,000.00",
    );
    expect(expenseInputs).toContain(
      "Working from home: 60 hours/month selects £18/month × 10 months = £180.00",
    );
    expect(
      report.find((row) => row.box === "20")?.expenseDetails,
    ).toContainEqual({
      id: "home",
      source: "Working from home",
      working: "60 hours/month selects £18/month × 10 months",
      category: "use_of_home",
      claimedPence: 18_000,
      reason: null,
    });
    const expenseRow = report.find((row) => row.box === "20");
    expect(
      expenseRow?.expenseDetails?.reduce(
        (sum, detail) => sum + detail.claimedPence,
        0,
      ),
    ).toBe(expenseRow?.expenseTotalPence);
    expect(
      expenseInputs.some((input) =>
        input.startsWith("Additional vehicle cost:"),
      ),
    ).toBe(false);
    expect(report.find((row) => row.box === "25")?.inputs).toContain(
      "Work car: £20,000.00 cost × 18% allowance × 80% business use = £2,880.00",
    );
    expect(report.find((row) => row.id === "tax")?.inputs).toContain(
      "Income tax band: £9,426 × 20% = £1,885.20",
    );
  });
});
