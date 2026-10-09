import { describe, expect, it } from "vitest";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { Disposition } from "@/lib/dispositions/store";
import { line } from "@/lib/dispositions/test-fixtures";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import { applyAnswers } from "@/lib/live-questions/apply";
import type { Answer } from "@/lib/live-questions/types";
import {
  excludablePaymentCategory,
  isDefaultSelectedPayment,
  requiresPaymentSelection,
} from "./payment-selection";
import { dispositionKeys } from "./scope";

function proposedPayments(
  merchantKey: string,
  category: ExpenseCategoryId,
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
  it("starts every van payment unselected, including finance", () => {
    expect(
      isDefaultSelectedPayment(
        "motor_and_fuel",
        "Close Brothers Motor Fin",
        "Close Brothers",
      ),
    ).toBe(false);
    expect(
      isDefaultSelectedPayment(
        "motor_and_fuel",
        "Black Horse Finance",
        "Black Horse",
      ),
    ).toBe(false);
    expect(
      isDefaultSelectedPayment(
        "motor_and_fuel",
        "BP Fuel Card Bristol",
        "Close Brothers",
      ),
    ).toBe(false);
    expect(
      isDefaultSelectedPayment("motor_and_fuel", "Close Brothers Motor Fin"),
    ).toBe(false);
    expect(
      isDefaultSelectedPayment(
        "motor_and_fuel",
        "Black Horse Finance",
        "Close Brothers",
      ),
    ).toBe(false);
  });

  it("starts accommodation, travel and food payments unselected", () => {
    for (const description of ["Premier Inn", "Trainline", "Tesco"]) {
      expect(
        isDefaultSelectedPayment("travel_and_subsistence", description),
      ).toBe(false);
    }
  });

  it("counts only ticked van payments at the saved van share", () => {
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
    ).toBe(0);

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
    ).toBe(8_000);
    const oldLineShare = applyAnswers(
      [proposal],
      [...vanAnswers, accepted(proposal)],
      [],
      [],
      new Map([[fuel.lineKey, { ...fuel, workUsePercent: 50 }]]),
    );
    expect(
      oldLineShare.confirmed.reduce(
        (sum, claim) => sum + claim.claimablePence,
        0,
      ),
    ).toBe(8_000);
  });

  it("counts only selected travel and food payments without a percentage", () => {
    const proposal = proposedPayments("travel-food", "travel_and_subsistence", [
      ["Premier Inn", 15_000],
      ["Tesco", 2_000],
    ]);
    const stayAnswer: Answer = {
      questionId: "stays_away",
      kind: "stays_away",
      staysAway: true,
    };
    const unselected = applyAnswers(
      [proposal],
      [stayAnswer, accepted(proposal)],
    );
    expect(
      unselected.confirmed.reduce(
        (sum, claim) => sum + claim.claimablePence,
        0,
      ),
    ).toBe(0);

    const hotel = selectedLine(proposal, 0, "travel_and_subsistence");
    const selected = applyAnswers(
      [proposal],
      [stayAnswer, accepted(proposal)],
      [],
      [],
      new Map([[hotel.lineKey, hotel]]),
    );
    expect(
      selected.confirmed.reduce((sum, claim) => sum + claim.claimablePence, 0),
    ).toBe(15_000);
  });
});

describe("excludablePaymentCategory", () => {
  it("covers ordinary merchant costs, never phone, motor or travel", () => {
    const excludable: readonly ExpenseCategoryId[] = [
      "materials",
      "tools_and_equipment",
      "protective_clothing",
      "professional_fees",
      "other",
    ];
    for (const category of excludable) {
      expect(excludablePaymentCategory(category)).toBe(true);
      // ⛔ MUST NEVER OVERLAP with `requiresPaymentSelection` — that predicate
      // ALSO decides how `apply.ts` computes the claim, and this one must not
      // (see `requiresPaymentSelection`'s own doc for the near-miss this
      // guards against).
      expect(requiresPaymentSelection(category)).toBe(false);
    }
    for (const category of [
      "phone_and_internet",
      "motor_and_fuel",
      "travel_and_subsistence",
    ] as const) {
      expect(excludablePaymentCategory(category)).toBe(false);
      expect(requiresPaymentSelection(category)).toBe(
        category !== "phone_and_internet",
      );
    }
  });
});

describe("excluding one payment from an accepted materials/tools/clothing/professional-fees group", () => {
  /**
   * The regression guard for the near-miss: widening `requiresPaymentSelection`
   * to materials silently zeroed an accepted group's claim. `excludablePaymentCategory`
   * is the safe alternative — it must default every payment to the group's own
   * accepted answer, and only individually-excluded payments should ever
   * reduce the total.
   */
  it("keeps the group's full claim until one payment is individually excluded", () => {
    const proposal = proposedPayments("screwfix", "materials", [
      ["Screwfix Trade", 8_000],
      ["Screwfix Trade", 2_200],
    ]);
    const wholeGroup = applyAnswers([proposal], [accepted(proposal)]);
    expect(
      wholeGroup.confirmed.reduce((sum, c) => sum + c.claimablePence, 0),
    ).toBe(10_200);

    // Exactly the shape `PaymentInclusion`'s untick writes: `category: null,
    // workUsePercent: 0`, stamped `decidedBy: "line"`.
    const excludedLine: Disposition = {
      lineKey: dispositionKeys(proposal.group.lines)[1],
      merchantKey: proposal.group.merchantKey,
      category: null,
      workUsePercent: 0,
      exclusionReason: "declined",
      decidedBy: "line",
      decidedAt: "2026-09-23T00:00:00.000Z",
    };
    const oneExcluded = applyAnswers(
      [proposal],
      [accepted(proposal)],
      [],
      [],
      new Map([[excludedLine.lineKey, excludedLine]]),
    );
    expect(
      oneExcluded.confirmed.reduce((sum, c) => sum + c.claimablePence, 0),
    ).toBe(8_000);
  });
});
