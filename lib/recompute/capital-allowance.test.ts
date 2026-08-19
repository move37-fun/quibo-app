import { describe, expect, it } from "vitest";
import type { Answer } from "@/lib/live-questions/types";
import { computeCapitalAllowances } from "./capital-allowance";

const roster = (
  vehicles: readonly {
    id: string;
    label: string;
    kind: "car" | "van" | "motorcycle";
  }[],
): Answer => ({
  questionId: "vehicle_roster",
  kind: "vehicle_roster",
  vehicles,
});

const method = (vehicleId: string, m: "mileage" | "actuals"): Answer => ({
  questionId: `motor_method:${vehicleId}`,
  kind: "motor_method",
  vehicleId,
  method: m,
  businessMiles: null,
});

const privateUse = (vehicleId: string, privateUsePercent: number): Answer => ({
  questionId: `vehicle_private_use:${vehicleId}`,
  kind: "vehicle_private_use",
  vehicleId,
  privateUsePercent,
});

const acquisition = (
  vehicleId: string,
  acquiredInTaxYear: boolean,
  costPence: number | null,
): Answer => ({
  questionId: `vehicle_acquisition:${vehicleId}`,
  kind: "vehicle_acquisition",
  vehicleId,
  acquiredInTaxYear,
  costPence,
});

const newAndUnused = (vehicleId: string, isNew: boolean): Answer => ({
  questionId: `vehicle_new_and_unused:${vehicleId}`,
  kind: "vehicle_new_and_unused",
  vehicleId,
  newAndUnused: isNew,
});

const co2 = (vehicleId: string, co2GramsPerKm: number): Answer => ({
  questionId: `vehicle_co2:${vehicleId}`,
  kind: "vehicle_co2",
  vehicleId,
  co2GramsPerKm,
});

const CAR = [{ id: "v1", label: "Astra", kind: "car" as const }];

describe("computeCapitalAllowances", () => {
  it("allows a first-year car at the special rate, restricted by private use", () => {
    const out = computeCapitalAllowances(
      [
        roster(CAR),
        method("v1", "actuals"),
        privateUse("v1", 25),
        acquisition("v1", true, 2_000_000),
        co2("v1", 120),
      ],
      "2025/26",
    );
    // £20,000 x 6% = £1,200; 75% business = £900.
    expect(out.otherPence).toBe(90_000);
    expect(out.perVehicle).toEqual([
      {
        vehicleId: "v1",
        kind: "allowed",
        allowancePence: 90_000,
        treatment: "special_rate",
      },
    ]);
  });

  it("gives a NEW electric car the whole 100% first-year allowance, in box 24.1", () => {
    // Aaron, 2026-08-18: the 100% goes in box 24.1, not box 25. The whole £30,000
    // must land on `zeroEmissionPence` and box 25's total must stay nil — putting
    // it in box 25 is the misdeclaration his ruling corrects, and it reconciles
    // either way because box 28 subtracts both.
    const out = computeCapitalAllowances(
      [
        roster(CAR),
        method("v1", "actuals"),
        privateUse("v1", 0),
        acquisition("v1", true, 3_000_000),
        co2("v1", 0),
        newAndUnused("v1", true),
      ],
      "2025/26",
    );
    expect(out.zeroEmissionPence).toBe(3_000_000);
    expect(out.otherPence).toBe(0);
    expect(out.perVehicle[0]).toMatchObject({
      kind: "allowed",
      treatment: "first_year_zero_emission",
    });
  });

  it("drops a SECOND-HAND electric car to the main pool at 18%, in box 25", () => {
    // His worked answer: "your £30,000 example would be: £30,000 x 18% = £5,400."
    // Before the new-and-unused question existed this returned the full £30,000 —
    // a £24,600 over-claim on the largest deduction this product can produce.
    const out = computeCapitalAllowances(
      [
        roster(CAR),
        method("v1", "actuals"),
        privateUse("v1", 0),
        acquisition("v1", true, 3_000_000),
        co2("v1", 0),
        newAndUnused("v1", false),
      ],
      "2025/26",
    );
    expect(out.zeroEmissionPence).toBe(0);
    expect(out.otherPence).toBe(540_000);
    expect(out.perVehicle[0]).toMatchObject({
      kind: "allowed",
      treatment: "main_pool",
    });
  });

  it("WITHHOLDS a zero-emission car whose new-and-unused answer is missing", () => {
    // Must not default. `true` over-claims the 100%; `false` under-claims a
    // legitimate first-year allowance. Both print a figure that reconciles
    // against every other box, so the only safe move is to place none.
    const out = computeCapitalAllowances(
      [
        roster(CAR),
        method("v1", "actuals"),
        privateUse("v1", 0),
        acquisition("v1", true, 3_000_000),
        co2("v1", 0),
      ],
      "2025/26",
    );
    expect(out.zeroEmissionPence).toBe(0);
    expect(out.otherPence).toBe(0);
    expect(out.perVehicle[0]).toMatchObject({
      kind: "withheld",
      reason: "capital_allowance_inputs_outstanding",
    });
  });

  it("does NOT require new-and-unused for a car that cannot get the 100%", () => {
    // A 120 g/km car is special rate whether new or used, so a missing answer
    // must not withhold a claim it could never have changed.
    const out = computeCapitalAllowances(
      [
        roster(CAR),
        method("v1", "actuals"),
        privateUse("v1", 0),
        acquisition("v1", true, 2_000_000),
        co2("v1", 120),
      ],
      "2025/26",
    );
    expect(out.otherPence).toBe(120_000);
  });

  // THE SCOPE BOUNDARY. Anything but the year of acquisition is withheld, never
  // estimated — the pool balance is cost minus every prior allowance and we
  // hold none of that.
  it("WITHHOLDS a car not bought this year", () => {
    const out = computeCapitalAllowances(
      [
        roster(CAR),
        method("v1", "actuals"),
        privateUse("v1", 25),
        acquisition("v1", false, null),
      ],
      "2025/26",
    );
    expect(out.otherPence).toBe(0);
    expect(out.perVehicle).toEqual([
      {
        vehicleId: "v1",
        kind: "withheld",
        reason: "capital_allowance_not_first_year",
      },
    ]);
  });

  it("withholds while CO2 or private use is outstanding", () => {
    const out = computeCapitalAllowances(
      [
        roster(CAR),
        method("v1", "actuals"),
        acquisition("v1", true, 2_000_000),
      ],
      "2025/26",
    );
    expect(out.perVehicle).toEqual([
      {
        vehicleId: "v1",
        kind: "withheld",
        reason: "capital_allowance_inputs_outstanding",
      },
    ]);
  });

  it("withholds for a tax year we hold no signed-off rates for", () => {
    const out = computeCapitalAllowances(
      [
        roster(CAR),
        method("v1", "actuals"),
        privateUse("v1", 0),
        acquisition("v1", true, 2_000_000),
        co2("v1", 120),
      ],
      "2024/25",
    );
    expect(out.perVehicle).toEqual([
      {
        vehicleId: "v1",
        kind: "withheld",
        reason: "capital_allowance_rates_not_signed_off",
      },
    ]);
  });

  // Aaron: "If mileage claimed then no capital allowances anyway."
  it("returns nothing at all for a car on mileage", () => {
    const out = computeCapitalAllowances(
      [
        roster(CAR),
        method("v1", "mileage"),
        acquisition("v1", true, 2_000_000),
      ],
      "2025/26",
    );
    expect(out.otherPence).toBe(0);
    expect(out.perVehicle).toEqual([]);
  });

  it("returns nothing for a VAN on actuals — its cost is an ordinary expense", () => {
    const out = computeCapitalAllowances(
      [
        roster([{ id: "v1", label: "Transit", kind: "van" }]),
        method("v1", "actuals"),
        privateUse("v1", 10),
      ],
      "2025/26",
    );
    expect(out.perVehicle).toEqual([]);
  });

  it("sums two cars and keeps a withheld one visible beside an allowed one", () => {
    const out = computeCapitalAllowances(
      [
        roster([
          { id: "v1", label: "Astra", kind: "car" },
          { id: "v2", label: "Corsa", kind: "car" },
        ]),
        method("v1", "actuals"),
        method("v2", "actuals"),
        privateUse("v1", 0),
        acquisition("v1", true, 1_000_000),
        co2("v1", 120),
        privateUse("v2", 0),
        acquisition("v2", false, null),
      ],
      "2025/26",
    );
    expect(out.otherPence).toBe(60_000); // £10,000 x 6%
    expect(out.perVehicle).toHaveLength(2);
    expect(out.perVehicle[1]).toEqual({
      vehicleId: "v2",
      kind: "withheld",
      reason: "capital_allowance_not_first_year",
    });
  });
});
