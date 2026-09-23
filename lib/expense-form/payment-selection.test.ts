import { describe, expect, it } from "vitest";
import type { Disposition } from "@/lib/dispositions/store";
import { line } from "@/lib/dispositions/test-fixtures";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import { applyAnswers } from "@/lib/live-questions/apply";
import type { Answer } from "@/lib/live-questions/types";
import { isDefaultSelectedPayment } from "./payment-selection";
import { dispositionKeys } from "./scope";

function proposedPayments(
  merchantKey: string,
  category: "motor_and_fuel" | "travel_and_subsistence",
  payments: readonly [string, number][],
): Proposal {
  const lines = payments.map(([description, amount], index) =>
    line(`2025-05-${String(index + 1).padStart(2, "0")}`, description, amount),
  );
  return asProposal({
    group: {
      merchantKey,
      exampleDescription: merchantKey,
      lines,
      totalPence: payments.reduce((sum, [, amount]) => sum + amount, 0),
    },
    outcome: { kind: "proposed", category, confidence: "high", reason: "" },
  });
}

const vanAnswers: Answer[] = [
  {
    questionId: "vehicle_roster",
    kind: "vehicle_roster",
    vehicles: [{ id: "van-1", label: "White Transit", kind: "van" }],
  },
  {
    questionId: "motor_method:van-1",
    kind: "motor_method",
    vehicleId: "van-1",
    method: "actuals",
    businessMiles: null,
  },
  {
    questionId: "vehicle_private_use:van-1",
    kind: "vehicle_private_use",
    vehicleId: "van-1",
    privateUsePercent: 20,
  },
  {
    questionId: "van_details:van-1",
    kind: "van_details",
    vehicleId: "van-1",
    onFinance: true,
    financeProvider: "Close Brothers",
    boughtMonth: null,
    purchasePence: null,
  },
];

function accepted(proposal: Proposal): Answer {
  return {
    questionId: `confirm_batch:${proposal.group.merchantKey}`,
    kind: "confirm_batch",
    accepted: true,
    category: null,
  };
}

function selectedLine(
  proposal: Proposal,
  index: number,
  category: "motor_and_fuel" | "travel_and_subsistence",
): Disposition {
  return {
    lineKey: dispositionKeys(proposal.group.lines)[index],
    merchantKey: proposal.group.merchantKey,
    category,
    workUsePercent: 100,
    exclusionReason: null,
    decidedBy: "line",
    decidedAt: "2026-09-23T00:00:00.000Z",
  };
}

describe("individual payment defaults", () => {
  it("starts van finance selected and other van payments unselected", () => {
    expect(
      isDefaultSelectedPayment(
        "motor_and_fuel",
        "Close Brothers Motor Fin",
        "Close Brothers",
      ),
    ).toBe(true);
    expect(
      isDefaultSelectedPayment(
        "motor_and_fuel",
        "Black Horse Finance",
        "Black Horse",
      ),
    ).toBe(true);
    expect(
      isDefaultSelectedPayment(
        "motor_and_fuel",
        "BP Fuel Card Bristol",
        "Close Brothers",
      ),
    ).toBe(false);
    expect(
      isDefaultSelectedPayment("motor_and_fuel", "Close Brothers Motor Fin"),
    ).toBe(true);
    expect(
      isDefaultSelectedPayment(
        "motor_and_fuel",
        "Black Horse Finance",
        "Close Brothers",
      ),
    ).toBe(true);
  });

  it("starts accommodation, travel and food payments unselected", () => {
    for (const description of ["Premier Inn", "Trainline", "Tesco"]) {
      expect(
        isDefaultSelectedPayment("travel_and_subsistence", description),
      ).toBe(false);
    }
  });

  it("counts Finance by van share while leaving unselected fuel out", () => {
    const proposal = proposedPayments("van-payments", "motor_and_fuel", [
      ["Close Brothers Motor Fin", 12_000],
      ["BP Fuel Card", 10_000],
    ]);
    const withoutTicks = applyAnswers(
      [proposal],
      [...vanAnswers, accepted(proposal)],
    );
    expect(
      withoutTicks.confirmed.reduce(
        (sum, claim) => sum + claim.claimablePence,
        0,
      ),
    ).toBe(9_600);

    const fuel = selectedLine(proposal, 1, "motor_and_fuel");
    const withFuel = applyAnswers(
      [proposal],
      [...vanAnswers, accepted(proposal)],
      [],
      [],
      new Map([[fuel.lineKey, fuel]]),
    );
    expect(
      withFuel.confirmed.reduce((sum, claim) => sum + claim.claimablePence, 0),
    ).toBe(17_600);
  });

  it("counts only selected travel and food payments without a percentage", () => {
    const proposal = proposedPayments("travel-food", "travel_and_subsistence", [
      ["Premier Inn", 15_000],
      ["Tesco", 2_000],
    ]);
    const unselected = applyAnswers([proposal], [accepted(proposal)]);
    expect(
      unselected.confirmed.reduce(
        (sum, claim) => sum + claim.claimablePence,
        0,
      ),
    ).toBe(0);

    const hotel = selectedLine(proposal, 0, "travel_and_subsistence");
    const selected = applyAnswers(
      [proposal],
      [accepted(proposal)],
      [],
      [],
      new Map([[hotel.lineKey, hotel]]),
    );
    expect(
      selected.confirmed.reduce((sum, claim) => sum + claim.claimablePence, 0),
    ).toBe(15_000);
  });
});
