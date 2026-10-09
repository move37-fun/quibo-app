import { describe, expect, it } from "vitest";
import {
  demoAnswers,
  demoApplied,
  demoResult,
} from "@/app/dev/return-preview/fixture";
import {
  buildCalculationBreakdown,
  parseCalculationBreakdown,
} from "./calculation-breakdown";

const row = {
  id: "expenses",
  box: "20",
  label: "Expenses",
  inputs: ["Statement costs"],
  formula: "£100 × 80% = £80",
  result: "£80",
  destination: "SA103S box 20",
  reason: "Work use only",
  expenseTotalPence: 8000,
  expenseDetails: [
    {
      id: "fuel",
      source: "BP FUEL",
      working: "£100 × 80%",
      category: "motor_and_fuel",
      claimedPence: 8000,
      reason: null,
    },
  ],
};
describe("saved calculation breakdown", () => {
  it("retains the engine's home-use allowance category", () => {
    expect(
      parseCalculationBreakdown({
        version: 1,
        rows: [
          {
            ...row,
            expenseDetails: [
              { ...row.expenseDetails[0], category: "use_of_home" },
            ],
          },
        ],
      })?.rows[0].expenseDetails?.[0].category,
    ).toBe("use_of_home");
  });
  it("freezes category totals and tax working from confirmed inputs", () => {
    const saved = buildCalculationBreakdown(
      demoResult,
      "rest_of_uk",
      "2025/26",
      demoAnswers,
      demoApplied,
    );
    expect(saved.rows.find((r) => r.box === "20")).toMatchObject({
      result: "£5,000",
      expenseTotalPence: 500000,
    });
    expect(saved.rows.find((r) => r.id === "overpayment")?.formula).toContain(
      "£6,000.00",
    );
    expect(saved.rows.find((r) => r.id === "tax")?.inputs.join(" ")).toContain(
      "20%",
    );
  });
  it.each([
    { version: 2, rows: [row] },
    { version: 1, rows: [] },
    { version: 1, rows: [{ ...row, inputs: [12] }] },
    { version: 1, rows: [{ ...row, formula: undefined }] },
    { version: 1, rows: [{ ...row, expenseTotalPence: -1 }] },
    {
      version: 1,
      rows: [{ ...row, expenseTotalPence: Number.MAX_SAFE_INTEGER + 1 }],
    },
    { version: 1, rows: [{ ...row, expenseBreakdown: "wrong" }] },
    {
      version: 1,
      rows: [
        {
          ...row,
          expenseDetails: [{ ...row.expenseDetails[0], category: "invented" }],
        },
      ],
    },
  ])("refuses corrupted present detail: %j", (value) => {
    expect(parseCalculationBreakdown(value)).toBeNull();
  });
  it("preserves zero claims, exclusions, penny precision and negative balances", () => {
    const saved = parseCalculationBreakdown({
      version: 1,
      rows: [
        {
          ...row,
          result: "-£1.23",
          expenseTotalPence: 0,
          expenseDetails: [
            {
              ...row.expenseDetails[0],
              claimedPence: 0,
              category: "not_claimed",
              reason: "Personal spending",
            },
          ],
        },
      ],
    });
    expect(saved?.rows[0]).toMatchObject({
      result: "-£1.23",
      expenseDetails: [{ claimedPence: 0, reason: "Personal spending" }],
    });
  });
});
