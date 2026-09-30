/**
 * The expense side of recompute — every component that can reach box 20.
 *
 * Split from `recompute.ts` so the component arithmetic can be asserted on its
 * own, without a turnover or a tax-year refusal standing in the way.
 *
 * WITHHOLDING IS NOT A NIL CLAIM. A component we hold no signed-off figure for
 * returns `null` and names itself in `withheld`; it contributes nothing to the
 * total, and the total is knowingly incomplete. Returning `0` would assert the
 * claim is nil, which is a different — and wrong — statement.
 */
import { useOfHomeMonthlyRate } from "@/config/expense-categories";
import { mileageClaimPence } from "@/config/live-questions";
import {
  manualCostsFromAnswers,
  manualCostTotal,
} from "@/lib/expense-form/manual-costs";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { Answer } from "@/lib/live-questions/types";
import { type Pence, sumPence } from "@/lib/statement-parse/money";
import type { ExpenseComponents, WithheldReason } from "./types";

/**
 * The case-level answer of a given kind.
 *
 * Case-level answers carry no merchant, so their `questionId` IS the kind and
 * there can only be one of each. Matched on `kind` rather than on the id string
 * so a future id change cannot silently drop a component from the total.
 */
function caseAnswer(
  answers: readonly Answer[],
  kind: Answer["kind"],
): Answer | undefined {
  return answers.find((a) => a.kind === kind);
}

/**
 * EVERY answer of a given kind — for the PER-VEHICLE kinds, which `caseAnswer`
 * must never be used on.
 *
 * `motor_method` and `missing_vehicle_costs` stopped being case-level when the
 * method lock was re-keyed to the vehicle: a two-van subbie has one of each PER
 * VAN. `caseAnswer`'s `.find` would silently return whichever came back first,
 * so a subbie on mileage for the van he uses least would have his other van's
 * actual costs dropped — a wrong figure that reconciles perfectly and shows
 * nothing on the page. This is the exact "a per-person guard that silently keeps
 * working against a per-vehicle lock" failure the re-key was warned about.
 */
function caseAnswers(
  answers: readonly Answer[],
  kind: Answer["kind"],
): readonly Answer[] {
  return answers.filter((a) => a.kind === kind);
}

function monthInTaxYear(monthValue: string, taxYear: string): boolean {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthValue)) return false;
  const startYear = Number(taxYear.slice(0, 4));
  const [year, month] = monthValue.split("-").map(Number);
  return (
    (year === startYear && month >= 4) || (year === startYear + 1 && month <= 3)
  );
}

/** The same outright-van amount shown during review and included at authorisation. */
export function vanPurchaseClaimPence(
  answers: readonly Answer[],
  taxYear: string,
): Pence {
  const roster = caseAnswer(answers, "vehicle_roster");
  const oneVan =
    roster?.kind === "vehicle_roster" &&
    roster.vehicles.length === 1 &&
    roster.vehicles[0].kind === "van"
      ? roster.vehicles[0]
      : null;
  const vanDetails = caseAnswers(answers, "van_details").find(
    (answer) =>
      answer.kind === "van_details" && answer.vehicleId === oneVan?.id,
  );
  if (
    vanDetails?.kind !== "van_details" ||
    vanDetails.onFinance ||
    vanDetails.boughtMonth === null ||
    vanDetails.boughtMonth === "before" ||
    !monthInTaxYear(vanDetails.boughtMonth, taxYear) ||
    vanDetails.purchasePence === null ||
    !caseAnswers(answers, "motor_method").some(
      (answer) =>
        answer.kind === "motor_method" &&
        answer.vehicleId === oneVan?.id &&
        answer.method === "actuals",
    )
  )
    return 0;
  const privateUse = caseAnswers(answers, "vehicle_private_use").find(
    (answer) =>
      answer.kind === "vehicle_private_use" &&
      answer.vehicleId === vanDetails.vehicleId,
  );
  if (privateUse?.kind !== "vehicle_private_use") return 0;
  return Math.round(
    (vanDetails.purchasePence * (100 - privateUse.privateUsePercent)) / 100,
  );
}

export function computeExpenseComponents(
  applied: AppliedAnswers,
  answers: readonly Answer[],
  taxYear: string,
  monthsWorkedFromHome: number | null,
): ExpenseComponents {
  const withheld: WithheldReason[] = [];

  const confirmedClaimsPence = sumPence(
    applied.confirmed.map((c) => c.claimablePence),
  );
  const manualCosts = manualCostsFromAnswers(answers);
  const manualCostsPence = manualCostTotal(manualCosts);
  const confirmedCisMaterialsPence = sumPence(
    caseAnswers(answers, "cis_materials_declared").flatMap((answer) =>
      answer.kind === "cis_materials_declared" && answer.claimAsExpense
        ? [answer.materialsPence]
        : [],
    ),
  );

  // The method chosen for each vehicle this year. PER VEHICLE since the lock was
  // re-keyed — a person may run mileage on one van and actual costs on another.
  const motorAnswers = caseAnswers(answers, "motor_method");
  const mileageVehicles = new Set(
    motorAnswers.flatMap((a) =>
      a.kind === "motor_method" && a.method === "mileage" ? [a.vehicleId] : [],
    ),
  );

  // Mileage. `mileageClaimPence` is the ONE door an amount leaves by — it checks
  // the per-year sign-off itself, so this must never reach `tieredMileagePence`.
  //
  // MILES ARE TOTALLED ACROSS VEHICLES AND TIERED ONCE, which is a deliberate
  // choice and the conservative one. HMRC's 45p applies to "the first 10,000
  // miles"; whether that threshold is per vehicle or per person is NOT settled by
  // anything Aaron has confirmed — his 2026-08-10 reply confirmed the rates
  // (45p/25p for 2025/26) and the per-vehicle method rule, and says nothing about
  // the threshold. Tiering per vehicle would give each van its own 10,000 miles
  // at 45p and can only ever produce a LARGER claim, so it is the direction this
  // product must not guess in. Aggregating consumes the 45p tier once and errs
  // toward under-claiming. Flagged for Aaron — see the task note; if he confirms
  // per-vehicle, this loop is where it changes.
  // MOTORCYCLES ARE EXCLUDED FROM THE TIERED TOTAL, not run through it. HMRC's
  // motorcycle rate is 24p against the 45p/25p car-and-van table these tiers
  // hold, so including those miles would claim nearly double the approved
  // amount — on a figure the subbie signs, and it would reconcile perfectly
  // against every other box. Their miles are recorded and named in `withheld`
  // for a human to price. See VehicleKind for the decision behind this.
  const roster = caseAnswer(answers, "vehicle_roster");
  const motorcycleIds = new Set(
    roster?.kind === "vehicle_roster"
      ? roster.vehicles.flatMap((v) => (v.kind === "motorcycle" ? [v.id] : []))
      : [],
  );

  let mileagePence: Pence | null = null;
  const mileageOnAMotorcycle = [...mileageVehicles].some((id) =>
    motorcycleIds.has(id),
  );
  // Only the car-and-van vehicles reach the rate table.
  const pricedMileageVehicles = [...mileageVehicles].filter(
    (id) => !motorcycleIds.has(id),
  );

  if (pricedMileageVehicles.length > 0) {
    const totalBusinessMiles = motorAnswers.reduce(
      (miles, a) =>
        a.kind === "motor_method" &&
        a.method === "mileage" &&
        !motorcycleIds.has(a.vehicleId)
          ? miles + (a.businessMiles ?? 0)
          : miles,
      0,
    );
    mileagePence = mileageClaimPence(totalBusinessMiles, taxYear);
    if (mileagePence === null) withheld.push("mileage_rates_not_signed_off");
  }

  // Pushed independently of the branch above: a subbie whose ONLY vehicle is a
  // motorcycle has no priced vehicles at all, so nothing else would tell them
  // their miles were left out. `mileagePence` stays null in that case, which is
  // "withheld", never a nil claim.
  if (mileageOnAMotorcycle) {
    withheld.push("mileage_motorcycle_not_supported");
  }

  // Vehicle costs the bank statement never saw (cash fuel, a cash repair).
  // ACTUALS ONLY and PER VEHICLE, as before — under mileage the flat rate
  // already covers that vehicle's running costs.
  //
  // NOW APPORTIONED FOR PRIVATE USE. Aaron, 2026-08-10: "any personal usage
  // adjustments needs to apply to motor expenses and the capital allowance
  // claim." These were previously summed WHOLE, so a van used 20% privately
  // claimed 100% of its tax, MOT and insurance — an over-claim that reconciled
  // against everything on the page. Bank-statement motor spend was already
  // apportioned per merchant group, so this was the only unapportioned motor
  // cost left.
  //
  // An UNANSWERED share withholds rather than claiming whole: absent is not
  // zero, the same rule as use_of_home_months_not_answered.
  const privateUseByVehicle = new Map(
    caseAnswers(answers, "vehicle_private_use").flatMap((a) =>
      a.kind === "vehicle_private_use"
        ? [[a.vehicleId, a.privateUsePercent] as const]
        : [],
    ),
  );

  let missingVehicleWithheld = false;
  const missingVehiclePence: Pence = sumPence(
    caseAnswers(answers, "missing_vehicle_costs").flatMap((a) => {
      if (
        a.kind !== "missing_vehicle_costs" ||
        a.additionalPence === null ||
        mileageVehicles.has(a.vehicleId)
      ) {
        return [];
      }
      const privateUsePercent = privateUseByVehicle.get(a.vehicleId);
      if (privateUsePercent === undefined) {
        missingVehicleWithheld = true;
        return [];
      }
      return [
        Math.round((a.additionalPence * (100 - privateUsePercent)) / 100),
      ];
    }),
  );
  if (missingVehicleWithheld) withheld.push("vehicle_private_use_not_answered");

  // Finance repayments enter through the statement; outright purchases enter once.
  const vanPurchasePence = vanPurchaseClaimPence(answers, taxYear);

  // Use of home, from HMRC's hours-banded flat rate. The rate is PER MONTH, so
  // the month count is a required argument — see `RecomputeInput`'s comment on
  // why it is never defaulted to a full year.
  let useOfHomePence: Pence | null = null;
  const hours = caseAnswer(answers, "use_of_home_hours");
  if (hours?.kind === "use_of_home_hours") {
    // biome-ignore lint/correctness/useHookAtTopLevel: not a React hook — a pure rate lookup in config/expense-categories.ts that Biome matches on the `use` prefix alone. Recompute is its first caller, which is why this only surfaces here.
    const monthlyRate = useOfHomeMonthlyRate(hours.hoursPerMonth);
    if (monthlyRate === null) {
      withheld.push("use_of_home_below_minimum");
    } else if (monthsWorkedFromHome === null) {
      // Qualifying hours but no month count yet. Withheld rather than computed
      // at zero: a £0 line here reads as a decided nil claim, when in fact we
      // are waiting on them.
      withheld.push("use_of_home_months_not_answered");
    } else {
      // The band rate is whole £/month; × 100 to reach pence.
      useOfHomePence = Math.round(monthlyRate * 100 * monthsWorkedFromHome);
    }
  }

  const totalPence =
    confirmedClaimsPence +
    manualCostsPence +
    confirmedCisMaterialsPence +
    missingVehiclePence +
    vanPurchasePence +
    (mileagePence ?? 0) +
    (useOfHomePence ?? 0);

  return {
    confirmedClaimsPence,
    manualCostsPence,
    manualCosts,
    missingVehiclePence,
    vanPurchasePence,
    mileagePence,
    useOfHomePence,
    totalPence,
    withheld,
  };
}
