import { describe, expect, it } from "vitest";
import type { AnswerDraft } from "@/lib/live-questions/types";
import { describeAnswer, replaceability } from "./describe-answer";

/**
 * One case per answer kind, because this function is the whole of what
 * back-navigation shows a customer about what they said.
 *
 * The alternative design — pre-filling twenty question components from a stored
 * answer — would have needed twenty hand-written field mappings on a flow whose
 * output is a tax return, and nothing in the type system distinguishes the turnover
 * `Pence` from the CIS-deducted `Pence`. This is the concentrated version of that
 * risk: if a figure lands in the wrong sentence, it fails here rather than on
 * someone's return.
 */

const VAN = { id: "veh-1", label: "White Transit", kind: "van" } as const;

describe("describeAnswer", () => {
  it("names the vehicles on a roster, and says so when there are none", () => {
    expect(
      describeAnswer({
        questionId: "vehicle_roster",
        kind: "vehicle_roster",
        vehicles: [VAN, { id: "veh-2", label: "Astra", kind: "car" }],
      }),
    ).toBe("White Transit, Astra");

    // "I didn't use a vehicle" is a real answer, not an unanswered question, so it
    // must read as one.
    expect(
      describeAnswer({
        questionId: "vehicle_roster",
        kind: "vehicle_roster",
        vehicles: [],
      }),
    ).toBe("No vehicles");
  });

  it("gives the method and the miles behind a mileage claim", () => {
    expect(
      describeAnswer({
        questionId: "motor_method:veh-1",
        kind: "motor_method",
        vehicleId: VAN.id,
        method: "mileage",
        businessMiles: 8400,
      }),
    ).toBe("Mileage rate — 8,400 business miles");

    expect(
      describeAnswer({
        questionId: "motor_method:veh-1",
        kind: "motor_method",
        vehicleId: VAN.id,
        method: "actuals",
        businessMiles: null,
      }),
    ).toBe("Actual running costs");
  });

  it("keeps turnover and CIS deducted in their own halves of the sentence", () => {
    // THE ONE MOST WORTH PINNING. Both are `Pence`, so swapping them is invisible
    // to the compiler and would show a customer a confirmation that reads
    // perfectly while describing the wrong figures.
    expect(
      describeAnswer({
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 4_250_00,
        cisDeductedPence: 850_00,
      }),
    ).toBe("Paid £4,250.00, CIS deducted £850.00");
  });

  it("reads zero disposal proceeds as an answer, not an absence", () => {
    // Zero is "I sold nothing" and is stored; an ABSENT answer means the question
    // is still outstanding. Collapsing the two is what would let an unanswered
    // case reach a final figure.
    expect(
      describeAnswer({
        questionId: "disposal_proceeds",
        kind: "disposal_proceeds",
        proceedsPence: 0,
      }),
    ).toBe("Nothing sold");

    expect(
      describeAnswer({
        questionId: "disposal_proceeds",
        kind: "disposal_proceeds",
        proceedsPence: 120_000,
      }),
    ).toBe("Sold for £1,200.00");
  });

  it("distinguishes a car disposal from ordinary kit", () => {
    expect(
      describeAnswer({
        questionId: "disposal_asset_kind",
        kind: "disposal_asset_kind",
        assetKind: "expensed_kit",
      }),
    ).toBe("Tools, plant or equipment");
    expect(
      describeAnswer({
        questionId: "disposal_asset_kind",
        kind: "disposal_asset_kind",
        assetKind: "capital_allowance_asset",
      }),
    ).toBe("A car, or something you're claiming an allowance on");
  });

  it("uses the category's own label, never its id", () => {
    expect(
      describeAnswer({
        questionId: "confirm_group:screwfix",
        kind: "confirm_group",
        accepted: true,
        category: "materials",
      }),
    ).toBe("Yes — Materials");

    expect(
      describeAnswer({
        questionId: "confirm_group:screwfix",
        kind: "confirm_group",
        accepted: false,
        category: "materials",
      }),
    ).toBe("Not for the business");
  });

  it("reads a null category as left out, on every kind that allows one", () => {
    expect(
      describeAnswer({
        questionId: "personal_spend:gym",
        kind: "personal_spend",
        category: null,
      }),
    ).toBe("Not for the business");

    expect(
      describeAnswer({
        questionId: "personal_spend:gym",
        kind: "personal_spend",
        category: "tools_and_equipment",
      }),
      // The label comes from config, not from this module — asserting the real
      // string is what proves no slug ("tools_and_equipment") reaches a customer.
    ).toBe("For work — Tools & equipment");
  });

  it("gives the amount and the category for a cash withdrawal", () => {
    expect(
      describeAnswer({
        questionId: "cash_withdrawal:atm",
        kind: "cash_withdrawal",
        category: "materials",
        spentPence: 30_000,
      }),
    ).toBe("£300.00 on Materials");
  });

  it("states private use as the PRIVATE share, matching the question", () => {
    // Both apportionment answers are stored as the private share. Describing one
    // as a business share would invert it, and a customer confirming "20%" would
    // be confirming the opposite of what was recorded.
    expect(
      describeAnswer({
        questionId: "apportionment:vodafone",
        kind: "apportionment",
        privateUsePercent: 80,
      }),
    ).toBe("80% personal");

    expect(
      describeAnswer({
        questionId: "vehicle_private_use:veh-1",
        kind: "vehicle_private_use",
        vehicleId: VAN.id,
        privateUsePercent: 25,
      }),
    ).toBe("25% personal use");
  });

  it("singularises the hours and months answers", () => {
    expect(
      describeAnswer({
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 1,
      }),
    ).toBe("1 hour a month");
    expect(
      describeAnswer({
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 25,
      }),
    ).toBe("25 hours a month");
    expect(
      describeAnswer({
        questionId: "use_of_home_months",
        kind: "use_of_home_months",
        monthsWorkedFromHome: 1,
      }),
    ).toBe("1 month of the year");
  });

  it("covers the remaining vehicle answers", () => {
    expect(
      describeAnswer({
        questionId: "cis_materials_declared",
        kind: "cis_materials_declared",
        materialsPence: 0,
      }),
    ).toBe("Materials on your CIS statements: £0.00");

    expect(
      describeAnswer({
        questionId: "missing_vehicle_costs:veh-1",
        kind: "missing_vehicle_costs",
        vehicleId: VAN.id,
        additionalPence: null,
      }),
    ).toBe("No other vehicle costs");

    expect(
      describeAnswer({
        questionId: "vehicle_acquisition:veh-1",
        kind: "vehicle_acquisition",
        vehicleId: VAN.id,
        acquiredInTaxYear: true,
        costPence: 1_200_000,
      }),
    ).toBe("Bought this year for £12,000.00");

    expect(
      describeAnswer({
        questionId: "vehicle_acquisition:veh-1",
        kind: "vehicle_acquisition",
        vehicleId: VAN.id,
        acquiredInTaxYear: false,
        costPence: null,
      }),
    ).toBe("Not bought this year");

    expect(
      describeAnswer({
        questionId: "vehicle_co2:veh-1",
        kind: "vehicle_co2",
        vehicleId: VAN.id,
        co2GramsPerKm: 45,
      }),
    ).toBe("45 g/km");

    expect(
      describeAnswer({
        questionId: "vehicle_new_and_unused:veh-1",
        kind: "vehicle_new_and_unused",
        vehicleId: VAN.id,
        newAndUnused: false,
      }),
    ).toBe("Second-hand");

    expect(
      describeAnswer({
        questionId: "vehicle_finance_type:veh-1",
        kind: "vehicle_finance_type",
        vehicleId: VAN.id,
        financeType: "hire_purchase",
      }),
    ).toBe("Hire purchase or finance");

    expect(
      describeAnswer({
        questionId: "vehicle_finance_owner_option:veh-1",
        kind: "vehicle_finance_owner_option",
        vehicleId: VAN.id,
        ownerOption: "no",
      }),
    ).toBe("The car goes back at the end");

    expect(
      describeAnswer({
        questionId: "vehicle_attribution:veh-1",
        kind: "vehicle_attribution",
        vehicleId: VAN.id,
      }),
    ).toBe("Assigned to one of your vehicles");
  });
});

describe("replaceability", () => {
  /**
   * The two answers a Back button must NOT offer to change.
   *
   * Both would accept a new answer on screen and then not apply it, which is worse
   * than offering nothing: `motor_method` is refused by the route with 409
   * `method_locked` (HMRC fixes the method per vehicle on first use), and a
   * `vehicle_roster` entry with no id MINTS a vehicle row, so re-answering it would
   * leave the customer owning two of the same van.
   */
  it("refuses a motor method, and says why", () => {
    const verdict = replaceability({
      questionId: "motor_method:veh-1",
      kind: "motor_method",
      vehicleId: VAN.id,
      method: "mileage",
      businessMiles: 100,
    });

    expect(verdict.replaceable).toBe(false);
    // The reason must not tell them to try again — retrying can never work.
    if (!verdict.replaceable) {
      expect(verdict.reason).toMatch(/HMRC/);
      expect(verdict.reason).not.toMatch(/try again/i);
    }
  });

  it("refuses a vehicle roster, and says why", () => {
    const verdict = replaceability({
      questionId: "vehicle_roster",
      kind: "vehicle_roster",
      vehicles: [VAN],
    });

    expect(verdict.replaceable).toBe(false);
  });

  it("allows every other answer", () => {
    const others: AnswerDraft[] = [
      {
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 1,
        cisDeductedPence: 1,
      },
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 5,
      },
      {
        questionId: "disposal_proceeds",
        kind: "disposal_proceeds",
        proceedsPence: 0,
      },
      {
        questionId: "confirm_batch:x",
        kind: "confirm_batch",
        accepted: true,
        category: "materials",
      },
      {
        questionId: "personal_spend:x",
        kind: "personal_spend",
        category: null,
      },
      {
        questionId: "vehicle_private_use:veh-1",
        kind: "vehicle_private_use",
        vehicleId: VAN.id,
        privateUsePercent: 10,
      },
    ];

    for (const answer of others) {
      expect(replaceability(answer).replaceable).toBe(true);
    }
  });
});
