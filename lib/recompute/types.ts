/**
 * Domain types for the recompute step — the corrected figures a customer
 * authorises, derived from what they actually confirmed.
 *
 * Recompute REFUSES rather than approximates. A tax year we hold no signed-off
 * figures for, or a missing turnover, produces a refusal — never a figure. Both
 * would otherwise render perfectly and reconcile against everything else on the
 * page, which is the failure mode every gate in this repo exists to prevent.
 */

import type { AllowanceTreatment } from "@/config/capital-allowances";
import type { DisposalWithheldReason } from "@/config/disposal";
import type { Sa103sBoxFigures } from "@/config/hmrc-boxes";
import type { TaxRegion } from "@/config/tax-rates";
import type { ManualCostItem } from "@/lib/expense-form/manual-costs";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { Answer } from "@/lib/live-questions/types";
import type { Pence } from "@/lib/statement-parse/money";

/**
 * A component we deliberately did not include, and why.
 *
 * Distinct from "the claim is nil": a withheld component means we hold no
 * signed-off figure, so the total is knowingly incomplete and must say so.
 */
export type WithheldReason =
  | "mileage_rates_not_signed_off"
  /**
   * A motorcycle's business miles, which we hold no rate for.
   *
   * HMRC pays 24p a mile for motorcycles against 45p/25p for cars and vans, and
   * `MILEAGE_RATE_TIERS` is the car-and-van table only. Aaron ruled out building
   * the motorcycle rate (2026-08-10) as too rare to be worth it, so those miles
   * are recorded, EXCLUDED from the total, and named here for a human to price.
   *
   * The alternative — running motorcycle miles through the car rate — would
   * claim nearly double the approved amount on a figure the subbie signs, and
   * would reconcile perfectly against every other box. Rarity is an argument
   * about build cost, never about which direction to be wrong in.
   */
  | "mileage_motorcycle_not_supported"
  | "use_of_home_below_minimum"
  /**
   * The hours qualify but the month count has not been given yet.
   *
   * A distinct reason from the below-minimum one, because the two mean opposite
   * things to the customer: one says the method does not apply to them, the
   * other says we are still waiting on them. Collapsing them — or defaulting the
   * count to zero — would render a £0 use-of-home line that looks like a
   * decided nil claim.
   */
  | "use_of_home_months_not_answered"
  /**
   * Vehicle costs given, but the private-use share for that vehicle is not.
   *
   * These costs used to be claimed WHOLE, which over-claimed for anyone with
   * any private use. Withholding rather than claiming at 100% is the same
   * "absent is not zero" rule as use_of_home_months_not_answered — and here it
   * errs toward under-claiming, which is the safe direction.
   */
  | "vehicle_private_use_not_answered";

/** Why recompute produced no figure at all. */
export type RecomputeRefusal =
  | "unsupported_tax_year"
  | "missing_turnover"
  | "manual_van_cost_needs_correction"
  /**
   * A region we hold no signed-off band table for — Scotland today.
   *
   * Derived from `isSupportedTaxRegion`, the SAME predicate behind the
   * calculator's region gate and the prepared-return 400, so re-opening
   * Scotland re-opens every surface at once. Without this, recompute would
   * quietly fall back to rest-of-UK bands via `incomeTaxBandsFor` and hand a
   * Scottish subbie a figure that reconciles against every other box on the
   * form — while the calculator was refusing to estimate for them.
   */
  | "unsupported_tax_region";

export interface RecomputeInput {
  /** e.g. "2025/26". Canonicalised internally; no default — see `recompute`. */
  taxYear: string;
  region: TaxRegion;
  /**
   * Box 9. DECLARED BY THE CUSTOMER — the `turnover_declared` answer, read by
   * `recomputeInputFromAnswers`, which is the only thing that produces this type.
   *
   * ⚠️ This comment used to say "from the RECONCILED CIS statements", which was
   * both false and false in the dangerous direction. No CIS statement has ever
   * reached this field: nothing in the app imports `lib/statement-parse/
   * cis-statement.ts`, and the customer's answer is the sole source. Worse, it
   * described a design the codebase deliberately rejected — CIS statements cover
   * CIS work ONLY, so deriving turnover from them would omit any non-CIS income,
   * understating profit and OVERSTATING the refund, which is the one direction
   * this product must never err in. See the same warning stated at length on the
   * `turnover_declared` answer in lib/live-questions/types.ts.
   *
   * What is true and worth keeping: `ConfirmedClaim[]` is money OUT only, so it
   * can never supply this — which is why it is a required input with no default
   * and nothing stored to fall back on.
   */
  turnoverPence: Pence;
  /**
   * Box 38. Same source — the customer's own `turnover_declared` answer, which
   * carries both figures.
   *
   * CIS statements would be the natural CORROBORATION for this one (unlike box 9,
   * they cover exactly the CIS payments box 38 reports), but they are not its
   * source and nothing currently reads them.
   */
  cisDeductedPence: Pence;
  applied: AppliedAnswers;
  /** Case-level answers: motor_method, use_of_home_hours, missing_vehicle_costs. */
  answers: readonly Answer[];
  /**
   * Months the customer worked from home, or `null` when they have not said.
   *
   * REQUIRED to pass and never defaulted to 12: HMRC's flat rate is per month,
   * so a subbie who started trading in January would otherwise claim a full
   * year. Same instinct as `mileageClaimPence` requiring the tax year rather
   * than assuming the current one.
   *
   * `null` is not zero. Zero would assert they worked no months from home;
   * null withholds the component and says so — see
   * `use_of_home_months_not_answered`.
   */
  monthsWorkedFromHome: number | null;
}

export interface ExpenseComponents {
  /** Σ claimablePence over every ConfirmedClaim. */
  confirmedClaimsPence: Pence;
  /** Saved work costs missing from the statements, declared by the customer. */
  manualCostsPence: Pence;
  /** Itemisation and customer-assertion evidence for that component. */
  manualCosts: readonly ManualCostItem[];
  /** Vehicle costs the statement never saw. Only claimable on ACTUALS. */
  missingVehiclePence: Pence;
  /** Outright van purchase bought in this tax year, after the van's work share. Optional on older saved return snapshots. */
  vanPurchasePence?: Pence;
  /** null = withheld (rates not signed off for this year), never a nil claim. */
  mileagePence: Pence | null;
  /** null = withheld (below the 25-hour floor), never a nil claim. */
  useOfHomePence: Pence | null;
  /** The figure that becomes box 20. Withheld components contribute nothing. */
  totalPence: Pence;
  withheld: readonly WithheldReason[];
}

export interface RecomputeResult {
  /**
   * "provisional" while ANY question is outstanding. A box 20 computed mid-flow
   * is a silent under-claim that reconciles against everything on the page, so
   * the authorisation view must REFUSE to offer authorisation on a provisional
   * result rather than merely labelling it.
   */
  status: "provisional" | "final";
  outstandingCount: number;
  expenses: ExpenseComponents;
  boxes: Sa103sBoxFigures;
  taxDuePence: Pence;
  /** cisDeducted − taxDue. Negative means more tax is owed, not a refund. */
  overpaidPence: Pence;
  /**
   * Sale proceeds of previously-expensed kit that the customer DECLARED but
   * that reach no box, because `DISPOSAL_BOX_SIGNED_OFF` is closed. Null when
   * they declared none, or once the box is settled and the proceeds are in the
   * figures.
   *
   * Deliberately NOT a `WithheldReason`: that list lives on `ExpenseComponents`
   * and every entry there reduces box 20. A disposal is INCOME, so filing it
   * alongside the expense withholdings would read as an expense we left out —
   * the opposite direction, and a reader would draw the wrong conclusion about
   * which way the total is incomplete.
   */
  withheldDisposalPence: Pence | null;
  /**
   * WHY those proceeds are not in the figures, or null when none are withheld.
   *
   * Carried beside the amount so the customer-facing copy is chosen from the actual
   * cause rather than from whichever cause was live when the sentence was written.
   * The reasons point at different next steps — "a person will price your car
   * against the allowance" is not "we are still confirming the box" — and the old
   * single sentence covered only the second, which is now the unreachable one.
   */
  withheldDisposalReason: DisposalWithheldReason | null;
  /**
   * The materials figure the customer read off their CIS statements, carried
   * here EXPLICITLY SO IT IS VISIBLE THAT IT REACHES NO BOX. Null when they
   * declared none or have not been asked yet.
   *
   * Aaron, 2026-08-13: a materials figure on a CIS voucher is not proof a cost
   * was incurred, so it must never reduce profit — the merchant invoices are
   * the proof, and those arrive as ordinary categorised claims. It is NOT
   * subtracted anywhere; carrying it lets the second check compare what they
   * said was on their statements against what they actually claimed.
   *
   * Like `withheldDisposalPence` and for the same reason, this is deliberately
   * not a `WithheldReason`: that list is expenses-only and every entry there
   * reduces box 20, so a reader would take this as a cost we left out when it
   * is the opposite — a cost we were never entitled to count.
   */
  declaredCisMaterialsPence: Pence | null;
  /**
   * The total capital allowance reaching box 25 — pence, before the
   * pence→pounds rounding `computeSa103sBoxes` does on its own.
   *
   * Deliberately NOT part of `ExpenseComponents`: that struct's total becomes
   * box 20, and every entry in its `withheld` list documents something that
   * would otherwise have reduced box 20. A capital allowance reduces box 28
   * instead, so filing it alongside the expense withholdings would tell a
   * reader the opposite of the truth — the same argument `withheldDisposalPence`
   * and `declaredCisMaterialsPence` already make for their own reasons.
   */
  capitalAllowancePence: Pence;
  /**
   * Per-vehicle detail behind `capitalAllowancePence`, including withheld cars
   * — carried here rather than folded into `expenses.withheld` for the same
   * reason as the field above: a car withheld from box 25 is not an expense
   * withheld from box 20, and the two lists must not be confused.
   */
  capitalAllowances: readonly VehicleCapitalAllowance[];
}

export type RecomputeOutcome =
  | { ok: true; result: RecomputeResult }
  | { ok: false; refusal: RecomputeRefusal };

/**
 * Why a car's allowance is not in the figures.
 *
 * DELIBERATELY NOT A `WithheldReason`. That list lives on `ExpenseComponents`
 * and every entry there reduces box 20; a capital allowance reaches box 25 and
 * reduces box 28 instead. Filing them together would read as an expense we left
 * out, which is a different statement about a different box — the same argument
 * `withheldDisposalPence` and `declaredCisMaterialsPence` already make.
 */
export type CapitalAllowanceWithheldReason =
  /** No signed-off rates for this tax year. Only 2025/26 exists. */
  | "capital_allowance_rates_not_signed_off"
  /**
   * The car was not bought this year, so its pool balance is cost minus every
   * prior allowance — a figure we do not hold. Recorded for a human to price
   * rather than estimated, because every estimate here reconciles perfectly.
   */
  | "capital_allowance_not_first_year"
  /** CO2 or private use still outstanding. Waiting on them, not a nil claim. */
  | "capital_allowance_inputs_outstanding"
  /**
   * The finance agreement needs a human. PCP or "not sure" — Aaron, 2026-08-18: "I
   * don't want us automatically treating every agreement the same way based just on
   * the customer calling it PCP. Capture those separately for review until we're
   * satisfied the questions establish the actual nature of the agreement."
   *
   * ⚠️ MUCH RARER SINCE 2026-08-21, AND THE MEANING NARROWED. It used to catch every
   * PCP and every "not sure". Those are now resolved by the owner-option question
   * (`resolveFinanceType`), which sorts them into Aaron's own buckets, so reaching
   * this reason means the customer said "unsure" to THAT too — they could not tell
   * from their own agreement whether they can keep the car. A genuine hold, not a
   * whole category waiting on a policy.
   *
   * ITS OWN REASON RATHER THAN REUSING inputs_outstanding, because these are NOT
   * outstanding: the customer answered, and we are deliberately not acting on the
   * answer. Staff need to be able to find exactly these cases, and the condition for
   * lifting the hold is a judgement, not a missing field.
   */
  | "capital_allowance_finance_type_for_review";

/** One car's outcome. Withheld cars are carried so they are visible, not lost. */
export type VehicleCapitalAllowance =
  | {
      vehicleId: string;
      kind: "allowed";
      allowancePence: Pence;
      /**
       * The TREATMENT, which carries the destination box as well as the rate.
       *
       * Replaced `band: Co2Band` on 2026-08-19. The band no longer identifies the
       * box: a zero-emission car goes to box 24.1 on the 100% first-year allowance
       * but to box 25 at the main rate when second-hand, so a consumer routing on
       * the band would put a used EV's allowance in the wrong box (Aaron,
       * 2026-08-18). The treatment answers both questions at once.
       */
      treatment: AllowanceTreatment;
    }
  | {
      vehicleId: string;
      kind: "withheld";
      reason: CapitalAllowanceWithheldReason;
    };

export interface CapitalAllowanceComponents {
  /**
   * The total reaching BOX 24.1 — the 100% first-year allowance on new, unused
   * zero-emission cars. `0` when no car qualifies, which is a real nil.
   */
  zeroEmissionPence: Pence;
  /**
   * The total reaching BOX 25 — writing-down allowances, main rate and special
   * rate. `0` when there is genuinely no such car on actuals — a real nil, not a
   * withholding, so box 25 stays empty rather than blank-because-we-declined.
   */
  otherPence: Pence;
  /** Per car, including withheld ones. Empty when no car is on actuals. */
  perVehicle: readonly VehicleCapitalAllowance[];
}
