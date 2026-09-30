import { describe, expect, it } from "vitest";
import { categorizeGroups } from "@/lib/expense-categorize/categorize";
import { normalizeNarrative } from "@/lib/expense-categorize/merchant";
import type { MerchantGroup } from "@/lib/expense-categorize/types";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import { applyAnswers } from "@/lib/live-questions/apply";
import {
  type Answer,
  type ConfirmedClaim,
  questionId,
} from "@/lib/live-questions/types";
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
    // Nothing was reduced, so there is nothing to explain — and summing reads
    // only `claimablePence` either way.
    basis: null,
  };
}

function applied(confirmed: ConfirmedClaim[]): AppliedAnswers {
  return {
    confirmed,
    excluded: [],
    outstanding: [],
    lineEditableMerchantKeys: new Set<string>(),
    groupWorkShareByMerchantKey: new Map(),
  };
}

/** No confirmed claims — for tests where only the vehicle-cost side matters. */
function emptyApplied(): AppliedAnswers {
  return applied([]);
}

it("counts saved manual work costs once beside confirmed statement claims", () => {
  const item = {
    id: "8144c76d-b41b-4494-8142-61891d95ef3f",
    label: "Public liability insurance",
    group: "professional_fees",
    category: "professional_fees",
    month: "2025-09",
    workPence: 12_000,
  } as const;
  const base = computeExpenseComponents(
    applied([claim(50_000)]),
    [],
    "2025/26",
    null,
  );
  const withManual = computeExpenseComponents(
    applied([claim(50_000)]),
    [
      {
        questionId: "additional_expenses",
        kind: "additional_expenses",
        items: [item],
      },
    ],
    "2025/26",
    null,
  );
  expect(withManual.manualCostsPence).toBe(12_000);
  expect(withManual.manualCosts).toEqual([item]);
  expect(withManual.totalPence - base.totalPence).toBe(12_000);
  expect(withManual.confirmedClaimsPence).toBe(base.confirmedClaimsPence);
});

function rosterAnswer(
  vehicles: readonly {
    id: string;
    label: string;
    kind: "car" | "van" | "motorcycle";
  }[],
): Answer {
  return { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles };
}

function methodAnswer(
  vehicleId: string,
  method: "mileage" | "actuals",
): Answer {
  return {
    questionId: `motor_method:${vehicleId}`,
    kind: "motor_method",
    vehicleId,
    method,
    businessMiles: null,
  };
}

function missingCostsAnswer(
  vehicleId: string,
  additionalPence: number,
): Answer {
  return {
    questionId: `missing_vehicle_costs:${vehicleId}`,
    kind: "missing_vehicle_costs",
    vehicleId,
    additionalPence,
  };
}

function privateUseAnswer(
  vehicleId: string,
  privateUsePercent: number,
): Answer {
  return {
    questionId: `vehicle_private_use:${vehicleId}`,
    kind: "vehicle_private_use",
    vehicleId,
    privateUsePercent,
  };
}

describe("computeExpenseComponents", () => {
  it("counts an outright van purchase once at the van's work-use share", () => {
    const van = { id: "van-1", label: "White Transit", kind: "van" as const };
    const purchase: Answer = {
      questionId: "van_details:van-1",
      kind: "van_details",
      vehicleId: van.id,
      onFinance: false,
      financeProvider: null,
      boughtMonth: "2025-09",
      purchasePence: 695_000,
    };
    const base: Answer[] = [
      rosterAnswer([van]),
      methodAnswer(van.id, "actuals"),
      privateUseAnswer(van.id, 20),
    ];
    const outright = computeExpenseComponents(
      emptyApplied(),
      [...base, purchase],
      "2025/26",
      12,
    );
    expect(outright.vanPurchasePence).toBe(556_000);
    expect(outright.totalPence).toBe(556_000);

    const financed = computeExpenseComponents(
      emptyApplied(),
      [
        ...base,
        {
          ...purchase,
          onFinance: true,
          financeProvider: "Close Brothers",
          boughtMonth: null,
          purchasePence: null,
        },
      ],
      "2025/26",
      12,
    );
    expect(financed.vanPurchasePence).toBe(0);
    const beforeYear = computeExpenseComponents(
      emptyApplied(),
      [...base, { ...purchase, boughtMonth: "before", purchasePence: null }],
      "2025/26",
      12,
    );
    expect(beforeYear.vanPurchasePence).toBe(0);
    const mileage = computeExpenseComponents(
      emptyApplied(),
      [
        rosterAnswer([van]),
        methodAnswer(van.id, "mileage"),
        privateUseAnswer(van.id, 20),
        purchase,
      ],
      "2025/26",
      12,
    );
    expect(mileage.vanPurchasePence).toBe(0);
  });
  it("includes CIS materials only after an explicit customer claim", () => {
    const declared: Answer = {
      questionId: "cis_materials_declared",
      kind: "cis_materials_declared",
      materialsPence: 125_00,
    };
    expect(
      computeExpenseComponents(emptyApplied(), [declared], "2025/26", 12)
        .totalPence,
    ).toBe(0);
    expect(
      computeExpenseComponents(
        emptyApplied(),
        [{ ...declared, claimAsExpense: true }],
        "2025/26",
        12,
      ).totalPence,
    ).toBe(125_00);
  });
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
        questionId: "motor_method:veh-van",
        kind: "motor_method",
        vehicleId: "veh-van",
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
        questionId: "motor_method:veh-van",
        kind: "motor_method",
        vehicleId: "veh-van",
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
        questionId: "motor_method:veh-van",
        kind: "motor_method",
        vehicleId: "veh-van",
        method: "actuals",
        businessMiles: null,
      },
      {
        questionId: "missing_vehicle_costs:veh-van",
        kind: "missing_vehicle_costs",
        vehicleId: "veh-van",
        additionalPence: 7500,
      },
      // No private use at all — the whole amount is business.
      {
        questionId: "vehicle_private_use:veh-van",
        kind: "vehicle_private_use",
        vehicleId: "veh-van",
        privateUsePercent: 0,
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
        questionId: "motor_method:veh-van",
        kind: "motor_method",
        vehicleId: "veh-van",
        method: "mileage",
        businessMiles: 0,
      },
      {
        questionId: "missing_vehicle_costs:veh-van",
        kind: "missing_vehicle_costs",
        vehicleId: "veh-van",
        additionalPence: 7500,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 12);
    expect(out.missingVehiclePence).toBe(0);
  });

  it("keeps the actuals van's missing costs when the OTHER van is on mileage", () => {
    // THE CASE THE PER-PERSON LOCK GOT WRONG. `caseAnswer`'s `.find` would
    // return whichever motor_method answer came first — here the mileage one —
    // and drop £75 of real costs belonging to a van that is on actual costs.
    // Nothing on the page would show it.
    const answers: Answer[] = [
      {
        questionId: "motor_method:veh-van",
        kind: "motor_method",
        vehicleId: "veh-van",
        method: "mileage",
        businessMiles: 100,
      },
      {
        questionId: "motor_method:veh-car",
        kind: "motor_method",
        vehicleId: "veh-car",
        method: "actuals",
        businessMiles: null,
      },
      {
        questionId: "missing_vehicle_costs:veh-car",
        kind: "missing_vehicle_costs",
        vehicleId: "veh-car",
        additionalPence: 7500,
      },
      // Only the actuals car needs a private-use answer — the mileage van is
      // excluded from missingVehiclePence before private use is ever read.
      {
        questionId: "vehicle_private_use:veh-car",
        kind: "vehicle_private_use",
        vehicleId: "veh-car",
        privateUsePercent: 0,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 12);
    expect(out.missingVehiclePence).toBe(7500);
    // …and the mileage van still gets its flat-rate claim: 100 × 45p.
    expect(out.mileagePence).toBe(4500);
  });

  it("sums missing costs across TWO vehicles both on actuals", () => {
    // Two vans have two sets of tax/MOT/insurance. A single case-level answer
    // would collect one figure and read as complete.
    const answers: Answer[] = [
      {
        questionId: "motor_method:veh-van",
        kind: "motor_method",
        vehicleId: "veh-van",
        method: "actuals",
        businessMiles: null,
      },
      {
        questionId: "motor_method:veh-car",
        kind: "motor_method",
        vehicleId: "veh-car",
        method: "actuals",
        businessMiles: null,
      },
      {
        questionId: "missing_vehicle_costs:veh-van",
        kind: "missing_vehicle_costs",
        vehicleId: "veh-van",
        additionalPence: 7500,
      },
      {
        questionId: "missing_vehicle_costs:veh-car",
        kind: "missing_vehicle_costs",
        vehicleId: "veh-car",
        additionalPence: 2500,
      },
      {
        questionId: "vehicle_private_use:veh-van",
        kind: "vehicle_private_use",
        vehicleId: "veh-van",
        privateUsePercent: 0,
      },
      {
        questionId: "vehicle_private_use:veh-car",
        kind: "vehicle_private_use",
        vehicleId: "veh-car",
        privateUsePercent: 0,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 12);
    expect(out.missingVehiclePence).toBe(10_000);
  });

  it("TOTALS miles across vehicles and tiers once — the conservative reading", () => {
    // Whether HMRC's 10,000-mile 45p threshold is per vehicle or per person is
    // NOT settled by anything Aaron has confirmed. Tiering per vehicle would
    // give each van its own 10,000 at 45p and can only ever produce a LARGER
    // claim, so aggregating is the direction that cannot over-claim.
    //
    // 6,000 + 6,000 = 12,000 miles. Aggregated: 10,000 × 45p + 2,000 × 25p =
    // £5,000. Per vehicle it would have been 2 × (6,000 × 45p) = £5,400.
    const answers: Answer[] = [
      {
        questionId: "motor_method:veh-van",
        kind: "motor_method",
        vehicleId: "veh-van",
        method: "mileage",
        businessMiles: 6_000,
      },
      {
        questionId: "motor_method:veh-car",
        kind: "motor_method",
        vehicleId: "veh-car",
        method: "mileage",
        businessMiles: 6_000,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 12);
    expect(out.mileagePence).toBe(500_000);
  });

  it("counts only the MILEAGE vehicles' miles toward the flat-rate claim", () => {
    // An actuals vehicle's businessMiles is null, but a stale or defensive
    // client could send a figure. It must not reach the mileage total — that
    // would claim the flat rate AND the actual costs for the same van.
    const answers: Answer[] = [
      {
        questionId: "motor_method:veh-van",
        kind: "motor_method",
        vehicleId: "veh-van",
        method: "mileage",
        businessMiles: 100,
      },
      {
        questionId: "motor_method:veh-car",
        kind: "motor_method",
        vehicleId: "veh-car",
        method: "actuals",
        businessMiles: 9_000,
      },
    ];
    const out = computeExpenseComponents(applied([]), answers, "2025/26", 12);
    expect(out.mileagePence).toBe(4500);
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

/**
 * HMRC pays 24p a mile for motorcycles against the 45p/25p car-and-van table
 * `MILEAGE_RATE_TIERS` holds. Aaron ruled out building the 24p rate, so the
 * only safe thing to do with those miles is exclude them and say so — running
 * them through the car rate claims nearly double the approved amount on a
 * figure the subbie signs, and it reconciles against every other box.
 */
describe("motorcycle mileage", () => {
  const roster = (
    ...vehicles: { id: string; label: string; kind: "van" | "motorcycle" }[]
  ): Answer => ({
    questionId: "vehicle_roster",
    kind: "vehicle_roster",
    vehicles,
  });

  const mileage = (vehicleId: string, businessMiles: number): Answer => ({
    questionId: `motor_method:${vehicleId}`,
    kind: "motor_method",
    vehicleId,
    method: "mileage",
    businessMiles,
  });

  const BIKE = { id: "veh-bike", label: "Honda", kind: "motorcycle" } as const;
  // A genuine van, both by label ("Transit") and by what this suite tests
  // (mileage, which treats car and van identically).
  const VAN = { id: "veh-van", label: "Transit", kind: "van" } as const;

  it("claims NOTHING for a subbie whose only vehicle is a motorcycle", () => {
    const out = computeExpenseComponents(
      applied([]),
      [roster(BIKE), mileage(BIKE.id, 1_000)],
      "2025/26",
      12,
    );

    // null, not 0 and NOT 1,000 × 45p = £450. Withheld, never a nil claim.
    expect(out.mileagePence).toBeNull();
    expect(out.withheld).toContain("mileage_motorcycle_not_supported");
    expect(out.totalPence).toBe(0);
  });

  // The mixed case is the one that would fail silently: the van's claim looks
  // right, so nothing on the page reveals that the bike's miles were folded in
  // at the wrong rate.
  it("prices the van's miles and excludes the motorcycle's from the same total", () => {
    const out = computeExpenseComponents(
      applied([]),
      [roster(VAN, BIKE), mileage(VAN.id, 100), mileage(BIKE.id, 500)],
      "2025/26",
      12,
    );

    // 100 van miles × 45p = £45.00. The 500 bike miles contribute NOTHING —
    // at the car rate they would have added another £225.
    expect(out.mileagePence).toBe(4500);
    expect(out.totalPence).toBe(4500);
    expect(out.withheld).toContain("mileage_motorcycle_not_supported");
  });

  it("does not withhold anything when every vehicle is a car or van", () => {
    const out = computeExpenseComponents(
      applied([]),
      [roster(VAN), mileage(VAN.id, 100)],
      "2025/26",
      12,
    );

    expect(out.mileagePence).toBe(4500);
    expect(out.withheld).toEqual([]);
  });

  // A motorcycle on ACTUALS is not affected: the flat rate is what we cannot
  // compute, and actual receipted costs are claimed the same way for any
  // vehicle. Withholding here would under-claim a real expense.
  it("leaves a motorcycle on actual costs completely alone", () => {
    const out = computeExpenseComponents(
      applied([]),
      [
        roster(BIKE),
        {
          questionId: `motor_method:${BIKE.id}`,
          kind: "motor_method",
          vehicleId: BIKE.id,
          method: "actuals",
          businessMiles: null,
        },
        {
          questionId: `missing_vehicle_costs:${BIKE.id}`,
          kind: "missing_vehicle_costs",
          vehicleId: BIKE.id,
          additionalPence: 12_000,
        },
        {
          questionId: `vehicle_private_use:${BIKE.id}`,
          kind: "vehicle_private_use",
          vehicleId: BIKE.id,
          privateUsePercent: 0,
        },
      ],
      "2025/26",
      12,
    );

    expect(out.missingVehiclePence).toBe(12_000);
    expect(out.totalPence).toBe(12_000);
    expect(out.withheld).toEqual([]);
  });

  // Backward compatibility: an answer set recorded before the roster carried a
  // kind must keep behaving exactly as it did, not start withholding.
  it("treats a mileage answer with no roster as car/van", () => {
    const out = computeExpenseComponents(
      applied([]),
      [mileage("veh-unknown", 100)],
      "2025/26",
      12,
    );

    expect(out.mileagePence).toBe(4500);
    expect(out.withheld).toEqual([]);
  });
});

describe("missing vehicle costs are apportioned for private use", () => {
  it("claims only the business share", () => {
    const out = computeExpenseComponents(
      emptyApplied(),
      [
        rosterAnswer([{ id: "v1", label: "Transit", kind: "van" }]),
        methodAnswer("v1", "actuals"),
        missingCostsAnswer("v1", 100_000),
        privateUseAnswer("v1", 20),
      ],
      "2025/26",
      null,
    );
    expect(out.missingVehiclePence).toBe(80_000);
  });

  // ABSENT IS NOT ZERO. Claiming the costs whole while the share is outstanding
  // is the over-claim this change exists to close.
  it("WITHHOLDS the costs while the private-use share is unanswered", () => {
    const out = computeExpenseComponents(
      emptyApplied(),
      [
        rosterAnswer([{ id: "v1", label: "Transit", kind: "van" }]),
        methodAnswer("v1", "actuals"),
        missingCostsAnswer("v1", 100_000),
      ],
      "2025/26",
      null,
    );
    expect(out.missingVehiclePence).toBe(0);
    expect(out.withheld).toContain("vehicle_private_use_not_answered");
  });
});

// End-to-end across categorise -> live-questions -> recompute — this is the
// test that proves Aaron's TWO LIMBS work TOGETHER, not merely that each is
// individually correct. Card ingestion (already built) turns £500 of card
// purchases into an ordinary expense at the purchase date; this task's
// exclusion (card-bill-payment.ts) keeps the bank statement's £500 repayment
// of that same card out of the total. Landing the exclusion without card
// ingestion would have turned a possible over-claim into a CERTAIN
// under-claim — see the module doc on card-bill-payment.ts. Neither half is
// enough on its own, so the total below has to be exactly £500, never £1,000
// and never £0.
describe("a card-bought expense is counted once, across both statements", () => {
  function group(merchantKey: string, description: string): MerchantGroup {
    return {
      merchantKey,
      exampleDescription: description,
      lines: [{ date: "2025-06-02", description, moneyOutPence: 50_000 }],
      totalPence: 50_000,
    };
  }

  it("counts a card-bought expense ONCE, not twice", () => {
    // The bank statement shows a £500 payment settling the card; the card
    // statement shows the £500 of purchases it settled.
    const bankKey = normalizeNarrative("BARCLAYCARD PAYMENT");
    const cardKey = normalizeNarrative("SCREWFIX");
    const bankGroup = group(bankKey, "BARCLAYCARD PAYMENT");
    const cardGroup = group(cardKey, "SCREWFIX");

    const categorized = categorizeGroups(
      [bankGroup, cardGroup],
      JSON.stringify({
        assignments: [
          {
            // Deliberately a plausible, on-topic answer: the matcher must
            // override it regardless of what the model said, same as the
            // deny list's own override test in categorise.test.ts.
            merchantKey: bankKey,
            category: "other",
            confidence: "high",
            reason: "Card account payment.",
            personalReason: null,
          },
          {
            merchantKey: cardKey,
            category: "materials",
            confidence: "high",
            reason: "Builders' merchant.",
            personalReason: null,
          },
        ],
      }),
    );
    expect(categorized.ok).toBe(true);
    if (!categorized.ok) return;

    // The bank line settling the card is excluded, stated rather than asked —
    // never a question the customer could confirm their way past.
    const bankProposal = categorized.value.find(
      (p) => p.group.merchantKey === bankKey,
    );
    expect(bankProposal?.outcome.kind).toBe("never_allowable");

    // The card purchase is an ordinary high-confidence proposal, so the
    // customer confirms it via the batch sweep — exactly as a real screen
    // would post.
    const answers: Answer[] = [
      {
        questionId: questionId("confirm_batch", cardKey),
        kind: "confirm_batch",
        accepted: true,
        category: "materials",
      },
    ];

    const applied: AppliedAnswers = applyAnswers(categorized.value, answers);
    expect(applied.confirmed).toHaveLength(1);
    expect(applied.excluded).toHaveLength(1);
    expect(applied.excluded[0]?.reason).toBe(
      "Never allowable (barclaycard repayment).",
    );

    const out = computeExpenseComponents(applied, [], "2025/26", 12);

    // Total spend is £500, not £1,000 — the bank repayment never reaches
    // confirmedClaimsPence, and the card purchase reaches it exactly once.
    expect(out.confirmedClaimsPence).toBe(50_000);
    expect(out.totalPence).toBe(50_000);
  });
});
