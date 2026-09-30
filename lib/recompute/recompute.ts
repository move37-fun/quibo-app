/**
 * Recompute — the corrected figures a customer authorises.
 *
 * PURE. No network, no secrets, no clock. Runs identically on the server and in
 * a component test.
 *
 * It REFUSES rather than approximates, in two places, for the same reason: both
 * failure modes produce a return that renders perfectly and reconciles against
 * every other figure on the page, so nothing downstream would ever reveal them.
 */
import { disposalPlacement } from "@/config/disposal";
import { computeSa103sBoxes } from "@/config/hmrc-boxes";
import { canonicalTaxYear } from "@/config/live-questions";
import {
  isSupportedTaxRegion,
  PERSONAL_ALLOWANCE,
  TAX_YEAR,
} from "@/config/tax-rates";
import { class4NicOn, incomeTaxOn } from "@/lib/engine/calculator";
import {
  manualCostsFromAnswers,
  manualVanEligible,
} from "@/lib/expense-form/manual-costs";
import { methodsFromAnswers } from "@/lib/live-questions/method-lock";
import type { Answer } from "@/lib/live-questions/types";
import type { Pence } from "@/lib/statement-parse/money";
import { computeCapitalAllowances } from "./capital-allowance";
import { computeExpenseComponents } from "./expenses";
import type { RecomputeInput, RecomputeOutcome } from "./types";

/**
 * Whether we hold signed-off figures for `taxYear`.
 *
 * NOT the same question as "may the customer claim for it". `TAX_YEAR_OPTIONS`
 * offers four years because a subbie can claim four years back, while
 * config/tax-rates.ts holds 2025/26 ONLY. Producing a 2022/23 figure from
 * 2025/26 bands is a wrong number that renders perfectly — the same shape as
 * the wrong-year return the paper-post route now 400s on.
 */
export function recomputeSupportsTaxYear(taxYear: string): boolean {
  return canonicalTaxYear(taxYear) === canonicalTaxYear(TAX_YEAR);
}

/**
 * The pence→pounds boundary, in ONE place.
 *
 * `computeSa103sBoxes` takes pounds and does its own whole-pound rounding, so
 * this is the single point where sub-pound precision is surrendered — and
 * therefore where the still-open SA100/SA103S rounding rule will land once
 * Aaron settles it. Keeping it to one function is what makes that a one-line
 * change rather than a hunt.
 */
function penceToPounds(pence: Pence): number {
  return pence / 100;
}

/**
 * What the customer said they sold previously-expensed kit for, or null when
 * they have not been asked yet.
 *
 * Null and zero are DIFFERENT: zero is "no, I sold nothing" — a real answer —
 * while null means the question is outstanding. Only the first is safe to treat
 * as nothing to add.
 */
function disposalProceedsFrom(answers: readonly Answer[]): Pence | null {
  const answer = answers.find((a) => a.kind === "disposal_proceeds");
  return answer?.kind === "disposal_proceeds" ? answer.proceedsPence : null;
}

/** What they said they sold, or null if they have not been asked yet. */
function disposalAssetKindFrom(answers: readonly Answer[]) {
  const answer = answers.find((a) => a.kind === "disposal_asset_kind");
  return answer?.kind === "disposal_asset_kind" ? answer.assetKind : null;
}

/**
 * What the customer said their CIS statements show as materials.
 *
 * Read only so it can be REPORTED and cross-checked — never so it can be
 * subtracted. See `RecomputeResult.declaredCisMaterialsPence`.
 */
function declaredCisMaterialsFrom(answers: readonly Answer[]): Pence | null {
  const answer = answers.find((a) => a.kind === "cis_materials_declared");
  return answer?.kind === "cis_materials_declared"
    ? answer.materialsPence
    : null;
}

export function recompute(input: RecomputeInput): RecomputeOutcome {
  if (!recomputeSupportsTaxYear(input.taxYear)) {
    return { ok: false, refusal: "unsupported_tax_year" };
  }

  // The region gate, checked HERE rather than at each call site so every caller
  // inherits it. `incomeTaxBandsFor` deliberately DEGRADES a closed gate to
  // rest-of-UK so internal callers always get an answer; that is exactly what
  // makes it unsafe as a customer-facing decision, so the refusal reads
  // `isSupportedTaxRegion` instead — the same predicate the calculator and
  // POST /api/prepared-return use.
  if (!isSupportedTaxRegion(input.region)) {
    return { ok: false, refusal: "unsupported_tax_region" };
  }

  // A zero or non-finite turnover is a MISSING one, not a nil-turnover year:
  // `ConfirmedClaim[]` is money out only, so turnover can only have come from
  // the reconciled CIS statements, and their absence must not become a return
  // declaring no income.
  if (!Number.isFinite(input.turnoverPence) || input.turnoverPence <= 0) {
    return { ok: false, refusal: "missing_turnover" };
  }

  const manualCosts = manualCostsFromAnswers(input.answers);
  if (manualCosts.some((item) => item.group === "van")) {
    const roster = input.answers.find(
      (answer) => answer.kind === "vehicle_roster",
    );
    const vehicles = roster?.kind === "vehicle_roster" ? roster.vehicles : [];
    if (!manualVanEligible(vehicles, methodsFromAnswers(input.answers))) {
      return { ok: false, refusal: "manual_van_cost_needs_correction" };
    }
  }

  // THE INCOME SIDE OF THE CASH BASIS. Aaron, 7 Aug 2026: sale proceeds of kit a
  // subbie previously expensed "count as trading income on the return", and box 10
  // is where they go (confirmed 2026-08-21) — EXCEPT for a car or anything else a
  // capital allowance is claimed on, which he carved out in the same answer. A car's
  // cost never reached box 20, so taxing its proceeds in box 10 while the allowance
  // side goes unadjusted is a wrong return that reconciles perfectly.
  //
  // `disposalPlacement` owns that whole decision and hands back a REASON, so the
  // withholding the customer is shown can never describe the wrong cause.
  //
  // Reported as `withheldDisposalPence` rather than dropped, so a customer who told
  // us about a disposal can see that it is not in the figure yet.
  const declaredDisposalPence = disposalProceedsFrom(input.answers);
  const placement =
    declaredDisposalPence === null
      ? null
      : disposalPlacement(
          declaredDisposalPence,
          disposalAssetKindFrom(input.answers),
        );
  const includedDisposalPence =
    placement?.kind === "include" ? placement.proceedsPence : null;
  // Only a NON-ZERO withheld amount is worth reporting: a customer who answered
  // "no" has nothing missing from their figure and must not be told otherwise.
  // `disposalPlacement` already includes a nil disposal, so this is belt-and-braces.
  const withheldDisposalPence =
    placement?.kind === "withhold" &&
    declaredDisposalPence !== null &&
    declaredDisposalPence > 0
      ? declaredDisposalPence
      : null;
  const withheldDisposalReason =
    withheldDisposalPence === null || placement?.kind !== "withhold"
      ? null
      : placement.reason;

  // Read, reported, and then deliberately IGNORED by every line below. Aaron,
  // 2026-08-13: the materials figure on a CIS voucher is not evidence a cost was
  // incurred, so it must not reduce profit. It is not subtracted from turnover
  // either — that figure is gross and materials are part of it (his answer to
  // the same question). The customer's real materials spend arrives as ordinary
  // categorised claims, evidenced by merchant invoices.
  const declaredCisMaterialsPence = declaredCisMaterialsFrom(input.answers);

  const expenses = computeExpenseComponents(
    input.applied,
    input.answers,
    input.taxYear,
    input.monthsWorkedFromHome,
  );

  // Capital allowances — box 25, NOT box 20. Computed separately from the
  // expense components for exactly that reason: this figure never reduces
  // box 20, it reduces box 28.
  const capital = computeCapitalAllowances(input.answers, input.taxYear);

  // THE single definition of the box arithmetic. Never re-derive box 21 here —
  // a second copy would drift from the one the PDF filler uses.
  const boxes = computeSa103sBoxes({
    // ⚠️ TURNOVER IS CIS SALES ALONE. Disposal proceeds used to be added here, on
    // Aaron's earlier "count as trading income" — he settled it on 2026-08-18: "Put
    // the proceeds into other business income rather than turnover… Don't add it to
    // the CIS sales/turnover figure." Box 9 is customer-declared and never derived,
    // so folding anything else into it also misstates the one figure they asserted.
    turnover: penceToPounds(input.turnoverPence),
    // Box 10. Still reaches box 21 — the form's sum is box 9 + box 10 − box 20 — so
    // the tax is unchanged by the move; what changes is the composition, which is
    // the whole of what he ruled on.
    otherBusinessIncome: penceToPounds(includedDisposalPence ?? 0),
    totalAllowableExpenses: penceToPounds(expenses.totalPence),
    cisDeducted: penceToPounds(input.cisDeductedPence),
    // TWO BOXES, NOT ONE TOTAL (Aaron, 2026-08-18). Box 25 takes the writing-down
    // allowances; box 24.1 takes the 100% first-year allowance on a new, unused
    // zero-emission car. Passing the sum to either would print the whole relief in
    // one box and still reconcile, since box 28 subtracts both.
    capitalAllowances: penceToPounds(capital.otherPence),
    zeroEmissionCarAllowance: penceToPounds(capital.zeroEmissionPence),
  });

  // Tax is computed from the WHOLE-POUND box figures, not from unrounded pence,
  // so the tax shown reconciles with the figures the form actually prints. A
  // sub-pound difference here would surface as a penny the customer cannot
  // account for against boxes 9/20/21.
  //
  // BOX 31, NOT BOX 21. Before a car's capital allowance could populate box 25,
  // box21 === box28 === box31 always held (nothing else populated boxes
  // 22–27/29/30, so the form's own sums collapsed to box21), and reading box21
  // here was harmless. That identity broke the moment box25 could carry a
  // figure: box28 = box21 − box25, and box31 = box28 on this simplified route
  // — so box21 alone now overstates taxable profit by the whole allowance for
  // anyone claiming a car on actual costs. Box31 is the form's own final
  // taxable-profit figure and already carries the box-25 subtraction.
  // `?? 0` preserves the pre-existing loss behaviour exactly: box31 is null
  // both when box21 was never positive AND when the allowance wipes out an
  // otherwise-positive box21, and incomeTaxOn/class4NicOn already floor a
  // zero-or-negative profit at zero, so this can never produce a NaN.
  const profit = boxes.box31 ?? 0;
  const taxDue =
    incomeTaxOn(profit - PERSONAL_ALLOWANCE, input.region) +
    class4NicOn(profit);
  const taxDuePence = Math.round(taxDue * 100);

  // Negative means more tax is owed than CIS covered — a real outcome, not an
  // error, so it is returned rather than clamped to zero.
  const overpaidPence = Math.round(boxes.box38 * 100) - taxDuePence;

  const outstandingCount = input.applied.outstanding.length;

  return {
    ok: true,
    result: {
      status: outstandingCount > 0 ? "provisional" : "final",
      outstandingCount,
      expenses,
      boxes,
      taxDuePence,
      overpaidPence,
      withheldDisposalPence,
      withheldDisposalReason,
      declaredCisMaterialsPence,
      // The WHOLE relief, for display only — never for routing to a box. Summed
      // explicitly at the one place that wants a single number, so the addition is
      // visible rather than hidden behind a field that looks box-shaped.
      capitalAllowancePence: capital.zeroEmissionPence + capital.otherPence,
      capitalAllowances: capital.perVehicle,
    },
  };
}
