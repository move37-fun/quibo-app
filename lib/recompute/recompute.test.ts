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
    // Recompute reads the claimed figure, never how it was arrived at.
    basis: null,
  };
}

function input(over: Partial<RecomputeInput> = {}): RecomputeInput {
  const applied: AppliedAnswers = {
    confirmed: [claim(500_000)], // £5,000 of expenses
    excluded: [],
    outstanding: [],
    // No group is line-editable in these fixtures: none of them exercises the
    // ledger, and an empty set declines every per-line control (fail-closed).
    lineEditableMerchantKeys: new Set<string>(),
    groupWorkShareByMerchantKey: new Map(),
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

it("adds a saved manual cost once to box 20, and refuses a stale van item", () => {
  const item = {
    id: "8144c76d-b41b-4494-8142-61891d95ef3f",
    label: "Public liability insurance",
    group: "professional_fees",
    category: "professional_fees",
    month: "2025-09",
    workPence: 12_000,
  } as const;
  const without = recompute(input());
  const withManual = recompute(
    input({
      answers: [
        {
          questionId: "additional_expenses",
          kind: "additional_expenses",
          items: [item],
        },
      ],
    }),
  );
  expect(without.ok).toBe(true);
  expect(withManual.ok).toBe(true);
  if (!without.ok || !withManual.ok) return;
  expect(withManual.result.expenses.manualCostsPence).toBe(12_000);
  expect(
    withManual.result.expenses.totalPence - without.result.expenses.totalPence,
  ).toBe(12_000);
  expect(withManual.result.boxes.box20 - without.result.boxes.box20).toBe(120);
  const staleVan = recompute(
    input({
      answers: [
        {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [
            { id: "v1", label: "Van", kind: "van" },
            { id: "v2", label: "Car", kind: "car" },
          ],
        },
        {
          questionId: "motor_method:v1",
          kind: "motor_method",
          vehicleId: "v1",
          method: "actuals",
          businessMiles: null,
        },
        {
          questionId: "additional_expenses",
          kind: "additional_expenses",
          items: [{ ...item, group: "van", category: "motor_and_fuel" }],
        },
      ],
    }),
  );
  expect(staleVan).toEqual({
    ok: false,
    refusal: "manual_van_cost_needs_correction",
  });
});

/** A single car, on actuals, bought this tax year — the only allowed case. */
function inputWithFirstYearCar(opts: {
  costPence: number;
  co2: number;
  privateUsePercent: number;
  /**
   * Only meaningful for a zero-emission car, where it selects between the 100%
   * first-year allowance (box 24.1) and the main pool (box 25). Defaults to `true`
   * so the existing cases keep testing what they were written to test; production
   * has no such default and withholds instead.
   */
  newAndUnused?: boolean;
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
        questionId: "vehicle_finance_type:v1",
        kind: "vehicle_finance_type",
        vehicleId: "v1",
        // Bought outright — the ordinary case. A lease or PCP would yield no
        // allowance at all (Aaron, 2026-08-18), which these tests are not about.
        financeType: "outright",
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
      // A ZERO-EMISSION car needs this answer or the allowance is withheld (Aaron,
      // 2026-08-18 — the 100% is for new and unused cars only). Included
      // unconditionally rather than only for `co2 === 0`, so the fixture reads the
      // same for every case and a non-zero-emission car simply ignores it.
      {
        questionId: "vehicle_new_and_unused:v1",
        kind: "vehicle_new_and_unused",
        vehicleId: "v1",
        newAndUnused: opts.newAndUnused ?? true,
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
        questionId: "vehicle_finance_type:v1",
        kind: "vehicle_finance_type",
        vehicleId: "v1",
        financeType: "outright",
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
        applied: {
          confirmed: [claim(500_000)],
          excluded: [],
          outstanding,
          lineEditableMerchantKeys: new Set<string>(),
          groupWorkShareByMerchantKey: new Map(),
        },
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
      input({
        applied: {
          confirmed: [],
          excluded: [],
          outstanding: [],
          lineEditableMerchantKeys: new Set<string>(),
          groupWorkShareByMerchantKey: new Map(),
        },
      }),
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

  // THE WHOLE-BRANCH DEFECT (see lib/recompute/recompute.ts). Box 21 stopped
  // equalling box 31 the moment box 25 could carry a figure, and tax computed
  // from box 21 alone taxes the profit the allowance was meant to relieve.
  // These two cases are the ones that regression must hold for: a real
  // allowance moving the tax due, and an allowance large enough to wipe out
  // the whole taxable profit.
  describe("tax is computed on box 31 (post-allowance profit), not box 21", () => {
    it("reduces tax due, and increases the refund, by the allowance's effect on profit", () => {
      // Same £5,000 of confirmed expenses as the base fixture, so box 21 is
      // £25,000 either way — only box 31 (and the tax on it) should move.
      const withCar = recompute(
        inputWithFirstYearCar({
          costPence: 2_000_000, // £20,000, high-emission (6%) => £1,200 allowance
          co2: 120,
          privateUsePercent: 0,
        }),
      );
      const withoutCar = recompute(input());
      if (!withCar.ok || !withoutCar.ok) throw new Error("expected ok");

      // Box 21 unaffected: the regression this pins is invisible on that box.
      expect(withCar.result.boxes.box21).toBe(withoutCar.result.boxes.box21);
      expect(withCar.result.boxes.box28).toBe(
        withCar.result.boxes.box21 - 1_200,
      );

      // £1,200 less taxable profit at 20% income tax + 6% Class 4 NIC (both
      // profits sit in the basic-rate/main-NIC band) is exactly £312.00 less
      // tax, i.e. £312.00 more refund. Before the fix these were EQUAL,
      // because tax was computed from box 21, which the allowance never
      // touches.
      expect(withoutCar.result.taxDuePence - withCar.result.taxDuePence).toBe(
        31_200,
      );
      expect(
        withCar.result.overpaidPence - withoutCar.result.overpaidPence,
      ).toBe(31_200);
      expect(withCar.result.taxDuePence).toBe(291_980);
      expect(withCar.result.overpaidPence).toBe(308_020);
    });

    it("keeps tax NIL, not NaN, when the allowance wipes out the whole profit", () => {
      // A £30,000 electric car (100% first-year allowance) against a £25,000
      // box 21 leaves box 28/31 null (not negative — the form's own "only if
      // positive" rule), so profit for tax purposes must floor at zero rather
      // than propagate a null into arithmetic.
      const out = recompute(
        inputWithFirstYearCar({
          costPence: 3_000_000,
          co2: 0,
          privateUsePercent: 0,
        }),
      );
      if (!out.ok) throw new Error("expected ok");
      expect(out.result.boxes.box28).toBeNull();
      expect(out.result.boxes.box31).toBeNull();
      expect(out.result.taxDuePence).toBe(0);
      expect(Number.isNaN(out.result.taxDuePence)).toBe(false);
      // The whole CIS deduction comes back — no tax due against it.
      expect(out.result.overpaidPence).toBe(600_000);
    });
  });

  // THE MAIN-RATE BAND (1–50 g/km, 18% for 2025/26) — the one rate that
  // changes between tax years (14% from 6 April 2026), and until now the only
  // band with no test driving a real cost through to box 25.
  it("puts a main-rate (1-50 g/km) car's allowance in box 25", () => {
    const out = recompute(
      inputWithFirstYearCar({
        costPence: 1_500_000, // £15,000
        co2: 30,
        privateUsePercent: 0,
      }),
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    // £15,000 x 18% = £2,700.
    expect(out.result.capitalAllowancePence).toBe(270_000);
    expect(out.result.boxes.box25).toBe(2_700);
    expect(out.result.boxes.box28).toBe(out.result.boxes.box21 - 2_700);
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

  // Aaron's exception of 2026-08-21 made the AMOUNT insufficient on its own: nothing
  // reaches box 10 until we also know it was not a car. Ordinary kit is the case the
  // pre-existing tests below were written for, so they now say so explicitly.
  const wasKit: Answer = {
    questionId: "disposal_asset_kind",
    kind: "disposal_asset_kind",
    assetKind: "expensed_kit",
  };
  const wasCar: Answer = {
    questionId: "disposal_asset_kind",
    kind: "disposal_asset_kind",
    assetKind: "capital_allowance_asset",
  };

  it("puts declared proceeds in box 10 and NEVER in turnover", () => {
    // Aaron, 2026-08-18: "Don't add it to the CIS sales/turnover figure." Box 9 is
    // the figure the customer declared from their CIS statements, so folding a sale
    // into it misstates the one number they actually asserted.
    const withDisposal = recompute(input({ answers: [sold(45_000), wasKit] }));
    const without = recompute(input({ answers: [] }));
    if (!withDisposal.ok || !without.ok) throw new Error("expected ok");

    expect(withDisposal.result.boxes.box9).toBe(without.result.boxes.box9);
    expect(withDisposal.result.boxes.box10).toBe(450);
    expect(without.result.boxes.box10).toBeNull();
  });

  it("still reaches box 21, because the form's sum includes box 10", () => {
    // The move changes the COMPOSITION, not the tax: SES 1 prints box 21 = box 9 +
    // box 10 − box 20. If box 10 were filled without box 21 following, profit would
    // be understated by exactly the proceeds and every figure below it would agree.
    const withDisposal = recompute(input({ answers: [sold(45_000), wasKit] }));
    const without = recompute(input({ answers: [] }));
    if (!withDisposal.ok || !without.ok) throw new Error("expected ok");

    expect(withDisposal.result.boxes.box21).toBe(
      without.result.boxes.box21 + 450,
    );
    expect(withDisposal.result.taxDuePence).toBeGreaterThan(
      without.result.taxDuePence,
    );
  });

  it("reports NOTHING as withheld now that the proceeds are in the figures", () => {
    // The withheld report existed to make a gap loud while the box was unsigned.
    // With the proceeds actually in box 10, still reporting them would tell the
    // customer their figure is incomplete when it is not.
    const out = recompute(input({ answers: [sold(45_000), wasKit] }));
    if (!out.ok) throw new Error("expected ok");
    expect(out.result.withheldDisposalPence).toBeNull();
    expect(out.result.withheldDisposalReason).toBeNull();
  });

  // AARON'S EXCEPTION, 2026-08-21: "The only important exception is cars, and cars
  // will be dealt with on the capital allowances, so we need to know if the disposal
  // proceeds relate to cars." A car's cost never reached box 20 — it is relieved
  // through box 24.1 or box 25 — so putting its proceeds in box 10 taxes the sale
  // while the allowance side goes unadjusted, and every other figure still agrees.
  it("keeps a CAR's proceeds out of box 10 entirely", () => {
    const withCar = recompute(input({ answers: [sold(45_000), wasCar] }));
    const without = recompute(input({ answers: [] }));
    if (!withCar.ok || !without.ok) throw new Error("expected ok");

    expect(withCar.result.boxes.box10).toBeNull();
    // ...and the profit is untouched, so nothing downstream silently absorbs it.
    expect(withCar.result.boxes.box21).toBe(without.result.boxes.box21);
    // Reported rather than dropped, with the reason, so the customer is told a
    // person will price it against the allowance instead of hearing nothing.
    expect(withCar.result.withheldDisposalPence).toBe(45_000);
    expect(withCar.result.withheldDisposalReason).toBe(
      "capital_allowance_asset",
    );
  });

  it("withholds while we know the amount but not what was sold", () => {
    // The state between the two questions. Placing it would be a guess on half the
    // possible answers, so it withholds and says why.
    const out = recompute(input({ answers: [sold(45_000)] }));
    if (!out.ok) throw new Error("expected ok");
    expect(out.result.boxes.box10).toBeNull();
    expect(out.result.withheldDisposalPence).toBe(45_000);
    expect(out.result.withheldDisposalReason).toBe("asset_kind_outstanding");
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
