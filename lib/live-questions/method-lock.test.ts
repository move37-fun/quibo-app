import { describe, expect, it } from "vitest";
import { excludesMotorSpend, lockFromAnswer } from "./method-lock";

describe("excludesMotorSpend", () => {
  it("excludes every motor cost once mileage is chosen", () => {
    // Aaron: choosing mileage means excluding ALL motor expense INCLUDING
    // capital allowances for the vehicle. Claiming both is the double-claim.
    expect(
      excludesMotorSpend({
        method: "mileage",
        chosenAt: "2026-08-10",
        firstTaxYear: "2025/26",
      }),
    ).toBe(true);
  });

  it("keeps motor costs on actuals", () => {
    expect(
      excludesMotorSpend({
        method: "actuals",
        chosenAt: "2026-08-10",
        firstTaxYear: "2025/26",
      }),
    ).toBe(false);
  });

  it("keeps motor costs when no choice has been made yet", () => {
    // Absence of a lock is NOT a decision to exclude — it means unasked.
    expect(excludesMotorSpend(null)).toBe(false);
  });
});

describe("lockFromAnswer", () => {
  it("records the year the method was first chosen, for the carry-forward", () => {
    const lock = lockFromAnswer(
      {
        questionId: "motor_method",
        kind: "motor_method",
        method: "mileage",
        businessMiles: 8_000,
      },
      "2025/26",
      "2026-08-10T09:00:00.000Z",
    );
    expect(lock).toEqual({
      method: "mileage",
      chosenAt: "2026-08-10T09:00:00.000Z",
      firstTaxYear: "2025/26",
    });
  });

  it("ignores any answer that is not the method question", () => {
    expect(
      lockFromAnswer(
        {
          questionId: "use_of_home_hours",
          kind: "use_of_home_hours",
          hoursPerMonth: 40,
        },
        "2025/26",
        "2026-08-10T09:00:00.000Z",
      ),
    ).toBeNull();
  });
});
