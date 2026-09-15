import { describe, expect, it } from "vitest";
import type { MerchantGroup } from "@/lib/expense-categorize/types";
import { hasVehicleEvidence } from "./vehicle-card";

// ⚠️ `hasVehicleEvidence` now takes the caller's ALREADY-SELECTED motor
// groups, not raw proposals — `build.ts`'s main loop is the one place that
// decides "is this group motor spend", keyed on `effectiveCategory`, so a
// rescued group is picked up exactly like an ordinary proposal. See
// vehicle-card.ts's module doc for why `vehicleGroupsFrom` was retired
// rather than kept alongside a second filter. The old "aggregates every
// motor group" / "rescued group reaches the vehicle card" coverage now lives
// in build.test.ts, against the real `buildExpenseForm` pipeline.
function group(merchantKey: string, totalPence = 10_000): MerchantGroup {
  return {
    merchantKey,
    exampleDescription: merchantKey.toUpperCase(),
    lines: [],
    totalPence,
  };
}

describe("hasVehicleEvidence", () => {
  // ⚠️ Rich: "Fuel, garage, insurance, vehicle-tax, rental or purchase/finance
  // evidence can each trigger a vehicle section; absence of a garage bill alone
  // does not establish absence of vehicle costs." A DISJUNCTION, tested as one.
  it("triggers on fuel alone", () => {
    expect(hasVehicleEvidence([group("shell")], [])).toBe(true);
  });

  it("triggers on a garage alone", () => {
    expect(hasVehicleEvidence([group("kwik fit")], [])).toBe(true);
  });

  it("triggers on vehicle tax alone, with no fuel anywhere", () => {
    expect(hasVehicleEvidence([group("dvla")], [])).toBe(true);
  });

  // An existing vehicle record is one of the seven signals in its own right.
  it("triggers on a known vehicle with no motor spend at all", () => {
    expect(
      hasVehicleEvidence(
        [],
        [{ id: "veh-van", label: "White Transit", kind: "van" }],
      ),
    ).toBe(true);
  });

  it("does not trigger with no motor spend and no vehicle on record", () => {
    expect(hasVehicleEvidence([], [])).toBe(false);
  });
});
