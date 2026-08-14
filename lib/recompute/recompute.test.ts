import { describe, expect, it } from "vitest";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type {
  Answer,
  ConfirmedClaim,
  Question,
} from "@/lib/live-questions/types";
import { recompute, recomputeSupportsTaxYear } from "./recompute";
import type { RecomputeInput } from "./types";

function claim(claimablePence: number): ConfirmedClaim {
  return {
    proposal: {} as ConfirmedClaim["proposal"],
    category: "materials",
    claimablePence,
    evidence: "document",
  };
}

function input(over: Partial<RecomputeInput> = {}): RecomputeInput {
  const applied: AppliedAnswers = {
    confirmed: [claim(500_000)], // £5,000 of expenses
    excluded: [],
    outstanding: [],
  };
  return {
    taxYear: "2025/26",
    region: "rest_of_uk",
    turnoverPence: 3_000_000, // £30,000
    cisDeductedPence: 600_000, // £6,000
    applied,
    answers: [] as Answer[],
    monthsWorkedFromHome: 12,
    ...over,
  };
}

/** A single car, on actuals, bought this tax year — the only allowed case. */
function inputWithFirstYearCar(opts: {
  costPence: number;
  co2: number;
  privateUsePercent: number;
}): RecomputeInput {
  return input({
    answers: [
      {
        questionId: "vehicle_roster",
        kind: "vehicle_roster",
        vehicles: [{ id: "v1", label: "Astra", kind: "car" }],
      },
      {
        questionId: "motor_method:v1",
        kind: "motor_method",
        vehicleId: "v1",
        method: "actuals",
        businessMiles: null,
      },
      {
        questionId: "vehicle_private_use:v1",
        kind: "vehicle_private_use",
        vehicleId: "v1",
        privateUsePercent: opts.privateUsePercent,
      },
      {
        questionId: "vehicle_acquisition:v1",
        kind: "vehicle_acquisition",
        vehicleId: "v1",
        acquiredInTaxYear: true,
        costPence: opts.costPence,
      },
      {
        questionId: "vehicle_co2:v1",
        kind: "vehicle_co2",
        vehicleId: "v1",
        co2GramsPerKm: opts.co2,
      },
    ],
  });
}

/** A single car, on actuals, bought in an earlier year — pool balance unknown. */
function inputWithOlderCar(): RecomputeInput {
  return input({
    answers: [
      {
        questionId: "vehicle_roster",
        kind: "vehicle_roster",
        vehicles: [{ id: "v1", label: "Astra", kind: "car" }],
      },
      {
        questionId: "motor_method:v1",
        kind: "motor_method",
        vehicleId: "v1",
        method: "actuals",
        businessMiles: null,
      },
      {
        questionId: "vehicle_acquisition:v1",
        kind: "vehicle_acquisition",
        vehicleId: "v1",
        acquiredInTaxYear: false,
        costPence: null,
      },
    ],
  });
}

describe("recomputeSupportsTaxYear", () => {
  it("accepts the signed-off year in both notations", () => {
    expect(recomputeSupportsTaxYear("2025/26")).toBe(true);
    expect(recomputeSupportsTaxYear("2025-26")).toBe(true);
  });

  it("rejects a year the calculator OFFERS but we hold no rates for", () => {
    // TAX_YEAR_OPTIONS offers four years because a subbie can claim four years
    // back; config/tax-rates.ts holds 2025/26 ONLY. This is that gap.
    expect(recomputeSupportsTaxYear("2024/25")).toBe(false);
    expect(recomputeSupportsTaxYear("2022/23")).toBe(false);
  });
});

describe("recompute", () => {
  it("REFUSES a tax year we hold no signed-off figures for", () => {
    const out = recompute(input({ taxYear: "2023/24" }));
    expect(out).toEqual({ ok: false, refusal: "unsupported_tax_year" });
  });

  it("REFUSES a region we hold no signed-off bands for", () => {
    // The gate is CLOSED for Scotland. `incomeTaxBandsFor` would happily
    // degrade to rest-of-UK bands and produce a figure that reconciles against
    // every other box on the form — while the calculator refuses to estimate
    // for the same person. Recompute must refuse too, from the SAME predicate,
    // so re-opening Scotland re-opens both surfaces at once.
    const out = recompute(input({ region: "scotland" }));
    expect(out).toEqual({ ok: false, refusal: "unsupported_tax_region" });
  });

  it("still serves rest-of-UK while that gate is closed", () => {
    // The companion assertion: the refusal must be specific to the unsupported
    // region, not a blanket one that would silently stop serving everybody.
    const out = recompute(input({ region: "rest_of_uk" }));
    expect(out.ok).toBe(true);
  });

  it("REFUSES a missing turnover rather than filing a nil return", () => {
    const out = recompute(input({ turnoverPence: 0 }));
    expect(out).toEqual({ ok: false, refusal: "missing_turnover" });
  });

  it("computes the boxes through computeSa103sBoxes", () => {
    const out = recompute(input());
    if (!out.ok) throw new Error("expected ok");
    expect(out.result.boxes.box9).toBe(30_000);
    expect(out.result.boxes.box20).toBe(5_000);
    expect(out.result.boxes.box21).toBe(25_000); // box 9 − box 20
    expect(out.result.boxes.box28).toBe(25_000);
    expect(out.result.boxes.box38).toBe(6_000);
  });

  it("computes tax from the whole-pound box figures so the page reconciles", () => {
    const out = recompute(input());
    if (!out.ok) throw new Error("expected ok");
    // Profit £25,000. Income tax: (25,000 − 12,570) × 20% = £2,486.
    // Class 4 NIC 2025/26: 6% on 12,570→50,270 ⇒ 12,430 × 6% = £745.80.
    // Total £3,231.80 ⇒ 323,180p.
    expect(out.result.taxDuePence).toBe(323_180);
    // Overpaid = £6,000 CIS − £3,231.80 = £2,768.20.
    expect(out.result.overpaidPence).toBe(276_820);
  });

  it("returns a negative overpaid figure rather than clamping it", () => {
    // More tax owed than CIS covered is a real outcome, not an error. Clamping
    // it to zero would tell a subbie they owe nothing when they owe money.
    const out = recompute(input({ cisDeductedPence: 0 }));
    if (!out.ok) throw new Error("expected ok");
    expect(out.result.overpaidPence).toBe(-323_180);
  });

  it("is PROVISIONAL while any question is outstanding", () => {
    const outstanding = [
      { id: "confirm_group:screwfix", kind: "confirm_group" },
    ] as unknown as Question[];
    const out = recompute(
      input({
        applied: { confirmed: [claim(500_000)], excluded: [], outstanding },
      }),
    );
    if (!out.ok) throw new Error("expected ok");
    expect(out.result.status).toBe("provisional");
    expect(out.result.outstandingCount).toBe(1);
  });

  it("is FINAL once nothing is outstanding", () => {
    const out = recompute(input());
    if (!out.ok) throw new Error("expected ok");
    expect(out.result.status).toBe("final");
    expect(out.result.outstandingCount).toBe(0);
  });

  it("never uses a trade-average expense rate", () => {
    // No confirmed claims ⇒ box 20 is ZERO, not 25% of turnover. Falling back to
    // an average here is the one thing Aaron ruled out outright.
    const out = recompute(
      input({ applied: { confirmed: [], excluded: [], outstanding: [] } }),
    );
    if (!out.ok) throw new Error("expected ok");
    expect(out.result.boxes.box20).toBe(0);
  });

  it("carries a withheld component through to the result", () => {
    // The caller has to be able to tell the customer the total is incomplete,
    // so `withheld` must survive as far as the authorisation view.
    const answers: Answer[] = [
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 10,
      },
    ];
    const out = recompute(input({ answers }));
    if (!out.ok) throw new Error("expected ok");
    expect(out.result.expenses.withheld).toContain("use_of_home_below_minimum");
  });

  it("puts the capital allowance in box 25 and reduces box 28 by it", () => {
    const out = recompute(
      inputWithFirstYearCar({
        costPence: 2_000_000,
        co2: 120,
        privateUsePercent: 0,
      }),
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.capitalAllowancePence).toBe(120_000); // £20,000 x 6%
    expect(out.result.boxes.box25).toBe(1_200);
    expect(out.result.boxes.box28).toBe(out.result.boxes.box21 - 1_200);
  });

  it("keeps a withheld car visible without putting a figure in box 25", () => {
    const out = recompute(inputWithOlderCar());
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.boxes.box25).toBeNull();
    expect(out.result.capitalAllowances).toEqual([
      {
        vehicleId: "v1",
        kind: "withheld",
        reason: "capital_allowance_not_first_year",
      },
    ]);
  });
});

/**
 * The INCOME half of Aaron's cash basis: proceeds of previously-expensed kit
 * count as trading income. The rule is settled, the BOX is not, so nothing may
 * reach a figure yet — see config/disposal.ts.
 */
/**
 * CIS materials — declared, reported, and never used as a cost.
 *
 * Aaron, 2026-08-13: "we shouldn't pull the expense of the materials from the
 * CIS statements… the cis voucher isn't proof, the builders merchant
 * invoices/payments are."
 */
describe("declared CIS materials", () => {
  const materials = (materialsPence: number): Answer => ({
    questionId: "cis_materials_declared",
    kind: "cis_materials_declared",
    materialsPence,
  });

  it("moves NOTHING — not expenses, not turnover, not tax", () => {
    const withMaterials = recompute(input({ answers: [materials(800_000)] }));
    const without = recompute(input({ answers: [] }));
    if (!withMaterials.ok || !without.ok) throw new Error("expected ok");

    // The whole ruling in one assertion. An £8,000 materials declaration must
    // not reduce profit (it is not proof of a cost) and must not reduce
    // turnover either (it is part of what they were paid) — so every box is
    // untouched. Either mistake would still reconcile against the rest of the
    // return, which is why it is pinned rather than left to review.
    expect(withMaterials.result.boxes).toEqual(without.result.boxes);
    expect(withMaterials.result.taxDuePence).toBe(without.result.taxDuePence);
    expect(withMaterials.result.expenses.totalPence).toBe(
      without.result.expenses.totalPence,
    );
  });

  it("reports the declared figure so the screen can say it was set aside", () => {
    const outcome = recompute(input({ answers: [materials(800_000)] }));
    if (!outcome.ok) throw new Error("expected ok");
    expect(outcome.result.declaredCisMaterialsPence).toBe(800_000);
  });

  it("is null when they have not been asked yet", () => {
    const outcome = recompute(input({ answers: [] }));
    if (!outcome.ok) throw new Error("expected ok");
    expect(outcome.result.declaredCisMaterialsPence).toBeNull();
  });

  it("keeps a declared ZERO distinct from never having been asked", () => {
    // Zero is a real answer — "my statements show no materials" — and the
    // second check divides by this figure, so collapsing zero into null would
    // change which customers get asked about a shortfall.
    const outcome = recompute(input({ answers: [materials(0)] }));
    if (!outcome.ok) throw new Error("expected ok");
    expect(outcome.result.declaredCisMaterialsPence).toBe(0);
  });
});

describe("disposal proceeds", () => {
  const sold = (proceedsPence: number): Answer => ({
    questionId: "disposal_proceeds",
    kind: "disposal_proceeds",
    proceedsPence,
  });

  it("does NOT add declared proceeds to turnover while the box is unsigned", () => {
    const withDisposal = recompute(input({ answers: [sold(45_000)] }));
    const without = recompute(input({ answers: [] }));
    if (!withDisposal.ok || !without.ok) throw new Error("expected ok");

    // Identical boxes: the £450 sale has moved nothing. Adding it to the wrong
    // box would still reconcile, which is why this must be all-or-nothing.
    expect(withDisposal.result.boxes).toEqual(without.result.boxes);
    expect(withDisposal.result.taxDuePence).toBe(without.result.taxDuePence);
  });

  it("REPORTS the withheld proceeds so the customer is not left guessing", () => {
    const out = recompute(input({ answers: [sold(45_000)] }));
    if (!out.ok) throw new Error("expected ok");
    expect(out.result.withheldDisposalPence).toBe(45_000);
  });

  // A customer who answered "no" has nothing missing from their figure, and
  // telling them otherwise would invite them to add a sale that never happened.
  it("reports nothing when they declared a nil disposal", () => {
    const out = recompute(input({ answers: [sold(0)] }));
    if (!out.ok) throw new Error("expected ok");
    expect(out.result.withheldDisposalPence).toBeNull();
  });

  it("reports nothing when the question has not been asked yet", () => {
    const out = recompute(input({ answers: [] }));
    if (!out.ok) throw new Error("expected ok");
    expect(out.result.withheldDisposalPence).toBeNull();
  });
});
