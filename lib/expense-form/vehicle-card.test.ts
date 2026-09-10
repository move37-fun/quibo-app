import { describe, expect, it } from "vitest";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import { asProposal, type Proposal } from "@/lib/expense-categorise/types";
import { hasVehicleEvidence, vehicleGroupsFrom } from "./vehicle-card";

function proposal(
  merchantKey: string,
  category: ExpenseCategoryId,
  totalPence = 10_000,
): Proposal {
  return asProposal({
    group: {
      merchantKey,
      exampleDescription: merchantKey.toUpperCase(),
      lines: [],
      totalPence,
    },
    outcome: {
      kind: "proposed",
      category,
      confidence: "high",
      reason: "Test proposal.",
    },
  });
}

describe("hasVehicleEvidence", () => {
  // ⚠️ Rich: "Fuel, garage, insurance, vehicle-tax, rental or purchase/finance
  // evidence can each trigger a vehicle section; absence of a garage bill alone
  // does not establish absence of vehicle costs." A DISJUNCTION, tested as one.
  it("triggers on fuel alone", () => {
    expect(hasVehicleEvidence([proposal("shell", "motor_and_fuel")], [])).toBe(
      true,
    );
  });

  it("triggers on a garage alone", () => {
    expect(
      hasVehicleEvidence([proposal("kwik fit", "motor_and_fuel")], []),
    ).toBe(true);
  });

  it("triggers on vehicle tax alone, with no fuel anywhere", () => {
    expect(hasVehicleEvidence([proposal("dvla", "motor_and_fuel")], [])).toBe(
      true,
    );
  });

  // An existing vehicle record is one of the seven signals in its own right.
  it("triggers on a known vehicle with no motor spend at all", () => {
    expect(
      hasVehicleEvidence(
        [proposal("travis perkins", "materials")],
        [{ id: "veh-van", label: "White Transit", kind: "van" }],
      ),
    ).toBe(true);
  });

  it("does not trigger with no motor spend and no vehicle on record", () => {
    expect(
      hasVehicleEvidence([proposal("travis perkins", "materials")], []),
    ).toBe(false);
  });
});

describe("vehicleGroupsFrom", () => {
  // The van card is the ONLY card that is not 1:1 with a merchant group. Rich's
  // van section adds up "fuel, repairs, servicing, MOT, insurance, vehicle tax
  // and breakdown cover", which arrive as separate merchants.
  it("aggregates every motor group into one card's worth", () => {
    const groups = vehicleGroupsFrom([
      proposal("shell", "motor_and_fuel", 186_000),
      proposal("kwik fit", "motor_and_fuel", 30_000),
      proposal("dvla", "motor_and_fuel", 29_000),
      proposal("travis perkins", "materials", 1_020_000),
    ]);
    expect(groups.map((g) => g.merchantKey)).toEqual([
      "shell",
      "kwik fit",
      "dvla",
    ]);
    expect(groups.reduce((sum, g) => sum + g.totalPence, 0)).toBe(245_000);
  });

  it("returns nothing when there is no motor spend", () => {
    expect(
      vehicleGroupsFrom([proposal("arco", "protective_clothing")]),
    ).toEqual([]);
  });
});
