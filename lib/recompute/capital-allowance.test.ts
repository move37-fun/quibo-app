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
    expect(out.totalPence).toBe(90_000);
    expect(out.perVehicle).toEqual([
      {
        vehicleId: "v1",
        kind: "allowed",
        allowancePence: 90_000,
        band: "high_emission",
      },
    ]);
  });

  it("gives an electric car the whole 100% first-year allowance", () => {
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
    expect(out.totalPence).toBe(3_000_000);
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
    expect(out.totalPence).toBe(0);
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
    expect(out.totalPence).toBe(0);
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
    expect(out.totalPence).toBe(60_000); // £10,000 x 6%
    expect(out.perVehicle).toHaveLength(2);
    expect(out.perVehicle[1]).toEqual({
      vehicleId: "v2",
      kind: "withheld",
      reason: "capital_allowance_not_first_year",
    });
  });
});
