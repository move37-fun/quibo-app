/**
 * ============================================================================
 *  CAPITAL ALLOWANCES ON A CAR — REGULATED FIGURES AND PER-YEAR SIGN-OFF
 * ============================================================================
 *
 *  THE ONLY CAPITAL-ALLOWANCE CASE THE CASH BASIS LEAVES ALIVE. Aaron ruled on
 *  7 August 2026 that every subbie is on the cash basis, which makes tools,
 *  plant and equipment ordinary expenses in the year they are paid — no
 *  threshold, no AIA, no floor cap. A CAR is the exception, because a car
 *  cannot be expensed under the cash basis at all.
 *
 *  Aaron, 7 Aug 2026 22:52: "if they're on actual costs the capital allowances
 *  on the car itself go in box 25 (not box 23 — cars don't qualify for AIA)."
 *
 *  Rates confirmed 2026-08-10 ("3. All rates agreed"), for a car bought from
 *  April 2021:
 *    - 0 g/km, fully electric — 100% first-year allowance
 *    - 1 to 50 g/km          — main-rate writing-down allowance
 *    - over 50 g/km          — special-rate writing-down allowance, 6%
 *
 *  ⚠️ THE YEAR KEY IS THE WHOLE POINT OF THIS SHAPE, exactly as it is for
 *  MILEAGE_RATE_TIERS_BY_TAX_YEAR. The main rate is 18% for 2025/26 and drops
 *  to 14% from 6 April 2026 for Income Tax. Quibo files 2025/26 returns DURING
 *  2026/27, so gov.uk's live page now displays 14% — and a flat, year-blind
 *  constant would invite a well-intentioned "correction" to 14% that is wrong
 *  on every return we actually produce, with nothing in the code or the tests
 *  to resist it. Requiring the year at the call site is the defence.
 *
 *  2026/27's figures are DELIBERATELY ABSENT rather than present-but-unsigned.
 *  We do not file that year, and an unconfirmed figure sitting in the table is
 *  a figure someone can switch on. The change is documented here in prose,
 *  where it warns without arming.
 *
 *  ⚠️ THE POOL RULE, RECORDED BEFORE IT IS BUILT. A writing-down allowance is a
 *  percentage of the WRITTEN-DOWN VALUE of the pool, not of the purchase price,
 *  and a car with private use sits in its own single-asset pool. The pool is
 *  reduced by the FULL allowance while only the business share is CLAIMED.
 *  Today we compute first-year acquisitions only, where the balance IS the
 *  cost, so the distinction does not yet bite. It is written here because the
 *  obvious later implementation — reducing the pool by the restricted amount —
 *  inflates every subsequent year's allowance, and would reconcile perfectly.
 *
 *  ✅ THE `motor_and_fuel` GATE THAT USED TO LIMIT THIS FEATURE IS GONE
 *  (2026-08-25). It is recorded here because the limitation was stated here,
 *  and a reader who finds the old wording elsewhere should treat it as stale.
 *  This flow used to be reachable ONLY when the case had at least one
 *  `motor_and_fuel` bank line: `hasMotorSpend` gated the vehicle roster, and
 *  every question in this file's flow — method, acquisition, CO2, private use —
 *  sits behind that roster. So a subbie who bought a car but pays for fuel in
 *  cash was never asked, got no allowance, and produced no withheld reason
 *  either — indistinguishable from a subbie with no car. Worse, parsing and
 *  categorisation are admin-triggered and default off, so on quibo-live the gate
 *  had never once opened (33 leads, 0 parsed statements, 0 proposals).
 *
 *  The roster is now asked UNCONDITIONALLY, the way `turnover_declared` is
 *  (`use_of_home_hours` left the unconditional set on 8 Sep 2026 and is now
 *  reached through "Anything else?" — see lib/live-questions/questions.ts),
 *  with an explicit "no vehicle" answer as the way out — see the reasoning at
 *  the gate in lib/live-questions/questions.ts. What is
 *  reachable is therefore decided by the customer's own answer, not by what the
 *  categoriser happened to see. Everything else about this module is unchanged:
 *  it still withholds per vehicle rather than estimating.
 */
import { canonicalTaxYear } from "@/config/live-questions";
import type { Pence } from "@/lib/statement-parse/money";

/** Which CO2 band a car falls in. Decides the rate, and nothing else. */
export type Co2Band = "zero_emission" | "low_emission" | "high_emission";

/**
 * How a car's cost is relieved — which decides BOTH the rate and the destination box.
 *
 * ⚠️ ONE PREDICATE, NOT A BAND PLUS A SEPARATE BOX RULE, for the same reason
 * `isSupportedTaxRegion` is one predicate: two surfaces answering the same
 * question must not be able to disagree. Aaron ruled on 2026-08-18 that the 100%
 * zero-emission allowance belongs in box 24.1 while writing-down allowances stay
 * in box 25, AND that a second-hand electric car drops to the main pool. Those are
 * the same question — is this a new, unused, zero-emission car — so it is asked
 * once, here, and both the rate lookup and the box routing read the answer.
 */
export type AllowanceTreatment =
  /** 100% first-year allowance. Box 24.1. */
  | "first_year_zero_emission"
  /** Main-pool writing-down allowance, 18% for 2025/26. Box 25. */
  | "main_pool"
  /** Special-rate writing-down allowance, 6%. Box 25. */
  | "special_rate";

/**
 * How the subbie paid for the car.
 *
 * ⚠️ AARON REJECTED THE OBVIOUS TEST. Asked whether we should simply require
 * outright ownership, he answered (2026-08-18): "I wouldn't make 'do you own it
 * outright?' the test because that would be too restrictive. Hire purchase can
 * qualify for capital allowances even though legal ownership has not yet passed."
 * So this is a five-way question, not a boolean — a yes/no cannot express the
 * difference between HP (can qualify) and PCP (needs looking at).
 */
export type VehicleFinanceType =
  /** Bought outright. Normal capital-allowance calculation. */
  | "outright"
  /** HP or finance under which they will or may become the owner. Can qualify. */
  | "hire_purchase"
  /** Personal Contract Purchase. Held for review — see below. */
  | "pcp"
  /** Lease or contract hire. No allowance on the car's value. */
  | "lease"
  /** They do not know. Held for review, exactly like PCP. */
  | "not_sure";

/**
 * Whether a PCP (or a "not sure") agreement lets the customer end up OWNING the car.
 *
 * The one fact that resolves the holding pen, and it is a question about their own
 * paperwork rather than a tax judgement — which is why it can be asked at all.
 */
export type VehicleOwnerOption =
  /** They can keep the car at the end, typically by making a final payment. */
  | "yes"
  /** The car goes back at the end. No route to ownership. */
  | "no"
  /** They could not tell from the agreement. Stays in the holding pen. */
  | "unsure";

/**
 * Resolve a held finance type against the owner-option answer.
 *
 * ⚠️ THIS ADDS NO NEW TAX RULE, AND THAT IS THE WHOLE POINT. Aaron was asked
 * (2026-08-19) what a further question set would have to establish before he would
 * accept one, and answered "Go for B, and AI should be able to answer this as well
 * as what I can, so just ask that" — which authorised the mechanism but supplied no
 * test. He had, however, already given the test on 2026-08-18, in the category list
 * itself: his second bucket is "hire purchase / finance agreement under which they
 * **will or may become the owner**".
 *
 * So a PCP is not a third thing needing its own treatment. It is his bucket (b) when
 * the agreement gives the customer a route to ownership — the optional final payment
 * is exactly "may become the owner" — and his bucket (d), a lease, when it does not.
 * This function only sorts a PCP into a bucket he has ALREADY ruled on; it never
 * decides what either bucket earns.
 *
 * WHY THAT MATTERS FOR WHAT WE MAY BUILD: his ruling was "I don't want us
 * automatically treating every agreement the same way based just on the customer
 * calling it PCP". A single deterministic question about a documented feature of the
 * agreement is the opposite of that — it stops treating the customer's LABEL as the
 * answer and asks about the SUBSTANCE, which is what he said he wanted before a hold
 * could be lifted. No model is involved, and none should be: the input is a fact the
 * customer can read off their own contract.
 *
 * `unsure` and an absent answer both leave the type UNCHANGED, so the case stays in
 * review. That is the only safe default — guessing either way moves the largest
 * deduction this product can produce.
 */
export function resolveFinanceType(
  financeType: VehicleFinanceType,
  ownerOption: VehicleOwnerOption | null,
): VehicleFinanceType {
  // Only a HELD type is resolvable. An outright purchase, a declared HP or a
  // declared lease are already decided, and the question is never asked of them —
  // so a stray answer must not be able to re-route one.
  if (financeTypeAllowsAllowance(financeType) !== "review") return financeType;
  switch (ownerOption) {
    // His bucket (b): "finance agreement under which they will or may become the
    // owner". Note this deliberately lands on `hire_purchase`, which means the
    // interest exclusion on the cost question applies to it too.
    case "yes":
      return "hire_purchase";
    // His bucket (d): lease / contract hire. No allowance on the car's value; the
    // business share of the payments is relieved as ordinary motor spend instead.
    case "no":
      return "lease";
    default:
      return financeType;
  }
}

/**
 * Whether a finance type can produce a capital allowance — yes, no, or "someone
 * has to look at this".
 *
 * THREE OUTCOMES RATHER THAN A BOOLEAN, because Aaron asked for a holding pen and
 * a hold is not a refusal. On PCP: "I don't want us automatically treating every
 * agreement the same way based just on the customer calling it PCP. Capture those
 * separately for review until we're satisfied the questions establish the actual
 * nature of the agreement." A `false` here would quietly decide those cases as
 * "no allowance", which is a decision he explicitly declined to make.
 *
 * A LEASE IS A REDIRECT, NOT A DEAD END, and that matters to the customer's
 * figure: "the allowable business element of the lease payments is dealt with as
 * an expense instead". Those payments already reach the expense total through
 * categorisation — a monthly lease direct debit is ordinary `motor_and_fuel` bank
 * spend, apportioned for private use like any other motor cost — so this function
 * withholding the ALLOWANCE does not lose the relief. Nothing extra is needed to
 * "move" them; they were never in the allowance to begin with.
 */
export function financeTypeAllowsAllowance(
  financeType: VehicleFinanceType,
): "yes" | "no" | "review" {
  switch (financeType) {
    case "outright":
      return "yes";
    // Aaron: HP "can also potentially get capital allowances, but we shouldn't
    // include the finance/interest element as the cost of the car".
    //
    // ⚠️ THAT EXCLUSION LIVES ENTIRELY IN THE QUESTION'S WORDING — the label in
    // `VehicleAcquisitionQuestion` (components/dashboard/QuestionRunner.tsx) asks
    // what the car itself cost and tells a monthly payer to leave out interest
    // and fees. Nothing here can enforce it: one figure arrives as `costPence`
    // and a cash price is indistinguishable from a total payable once typed. So
    // check that label before trusting this comment — it read "in total" until
    // 2026-08-20, which invited exactly the over-claim Aaron ruled out, and this
    // comment claimed the cash price was being asked for the whole time.
    case "hire_purchase":
      return "yes";
    case "lease":
      return "no";
    // BOTH ARE RESOLVABLE WITHOUT A PERSON since 2026-08-21 — but only through
    // `resolveFinanceType`, which must run BEFORE this. Reaching "review" here means
    // the owner-option question is unanswered or came back "unsure", which is a
    // genuine hold rather than a value nobody has looked at.
    case "pcp":
    case "not_sure":
      return "review";
  }
}

export interface CapitalAllowanceRates {
  /** 0 g/km, new and unused — a 100% first-year allowance, so the whole cost in year one. */
  zeroEmission: number;
  /**
   * The MAIN-POOL writing-down allowance. 18% for 2025/26; 14% from 6 April 2026.
   *
   * RENAMED from `lowEmission` on 2026-08-19, and the rename is the documentation.
   * The field stopped meaning "the 1–50 g/km rate" the moment a SECOND-HAND
   * ZERO-emission car started reading it (Aaron, 2026-08-18: "A second-hand
   * electric car goes into the main pool at 18% for this 2025/26 return"). The main
   * pool is ONE rate with two routes into it, not a coincidence to be preserved by
   * duplicating the number — a second `usedZeroEmission: 0.18` would be two
   * figures to keep in step, and they would drift on the first year the main rate
   * moves.
   */
  mainRate: number;
  /** over 50 g/km — the SPECIAL-rate WDA. */
  highEmission: number;
}

/**
 * The confirmed rates, BY TAX YEAR. See the header for why the key is not
 * optional and why 2026/27 is absent rather than present-and-unsigned.
 */
export const CAPITAL_ALLOWANCE_RATES_BY_TAX_YEAR: Readonly<
  Record<string, CapitalAllowanceRates>
> = {
  "2025/26": { zeroEmission: 1, mainRate: 0.18, highEmission: 0.06 },
};

/**
 * The tax years whose capital-allowance rates Aaron has confirmed.
 *
 * SIGN-OFF IS PER YEAR, NEVER GLOBAL — the same discipline as
 * MILEAGE_RATES_SIGNED_OFF_TAX_YEARS. His 2026-08-10 reply ("3. All rates
 * agreed") was about 2025/26 and says nothing about any other year, so adding
 * a year here requires its own reply from him, not an inference from this one.
 */
export const CAPITAL_ALLOWANCE_RATES_SIGNED_OFF_TAX_YEARS: readonly string[] = [
  "2025/26",
];

/**
 * The band for a CO2 figure, or null when the figure is unusable.
 *
 * Null rather than a fallback band: every band yields a claimable amount, so
 * guessing one for a negative or non-finite input would put a figure on a
 * return that nobody supplied. The 1–50 boundary is exact — 50 is main rate,
 * 51 is special rate, and confusing them costs three times the allowance.
 */
export function co2Band(gramsPerKm: number): Co2Band | null {
  if (!Number.isFinite(gramsPerKm) || gramsPerKm < 0) return null;
  if (gramsPerKm === 0) return "zero_emission";
  return gramsPerKm <= 50 ? "low_emission" : "high_emission";
}

/**
 * How a car is relieved, from its CO2 figure and whether it was new and unused —
 * or null when the CO2 figure is unusable.
 *
 * Aaron, 2026-08-18: "box 24.1 for the 100% zero-emission car allowance; box 25
 * for the normal writing-down allowances on cars", and "A second-hand electric car
 * goes into the main pool at 18% for this 2025/26 return."
 *
 * ⚠️ NEW-AND-UNUSED IS NECESSARY BUT NOT SUFFICIENT. Only a ZERO-emission car can
 * reach the first-year 100%; a brand-new 45 g/km hybrid is main pool, not 100%.
 * Reading `newAndUnused` on its own — without the band — would hand a hybrid the
 * largest deduction this product can produce, and it would reconcile against every
 * other figure on the form. The condition is therefore expressed exactly once,
 * here, rather than at each call site.
 *
 * Built on `co2Band` rather than replacing it: the band is still the CO2
 * classification and is still what a withheld vehicle reports, while the treatment
 * is the tax consequence.
 */
export function allowanceTreatment(
  gramsPerKm: number,
  newAndUnused: boolean,
): AllowanceTreatment | null {
  const band = co2Band(gramsPerKm);
  if (band === null) return null;
  if (band === "zero_emission") {
    // A used EV joins the MAIN POOL, which is the same 18% a 1–50 g/km car gets —
    // one rate, two routes in. Not a coincidence: they are the same pool.
    return newAndUnused ? "first_year_zero_emission" : "main_pool";
  }
  return band === "low_emission" ? "main_pool" : "special_rate";
}

/**
 * The rate for a TREATMENT in a year, INDEPENDENT of the sign-off gate.
 *
 * Split from `capitalAllowancePence` so the arithmetic can be asserted
 * unconditionally while a year's gate is shut — see
 * config/expense-categories.test.ts on why an `if (FLAG) { expect(...) }` guard
 * asserts nothing for its whole useful life. Not for direct use by callers.
 *
 * Keyed on `AllowanceTreatment` rather than `Co2Band` since 2026-08-19: the band
 * no longer determines the rate on its own, because a zero-emission car takes
 * either the 100% or the main rate depending on whether it was new and unused.
 */
export function capitalAllowanceRateFor(
  treatment: AllowanceTreatment,
  taxYear: string,
): number | null {
  const rates = CAPITAL_ALLOWANCE_RATES_BY_TAX_YEAR[canonicalTaxYear(taxYear)];
  if (rates === undefined) return null;
  if (treatment === "first_year_zero_emission") return rates.zeroEmission;
  return treatment === "main_pool" ? rates.mainRate : rates.highEmission;
}

/** Whether Aaron has confirmed the capital-allowance rates for `taxYear`. */
export function capitalAllowanceRatesSignedOff(taxYear: string): boolean {
  return CAPITAL_ALLOWANCE_RATES_SIGNED_OFF_TAX_YEARS.includes(
    canonicalTaxYear(taxYear),
  );
}

/**
 * The allowance claimable on a car, or `null` when no claim may be made.
 *
 * THE ONE DOOR an amount leaves by, the same role `mileageClaimPence` plays for
 * mileage: the per-year sign-off is checked HERE so re-opening a year can never
 * leave one surface claiming while another withholds.
 *
 * Null is NOT zero. Zero is a real answer — a wholly private car earns no
 * allowance, and that is a decided nil. Null says we are declining to place a
 * figure at all.
 *
 * FIRST-YEAR ACQUISITIONS ONLY is enforced by the CALLER, not here: this
 * function is given a cost, and in the year of acquisition the pool balance IS
 * the cost. See lib/recompute/capital-allowance.ts.
 *
 * `newAndUnused` is REQUIRED rather than defaulted, and that is deliberate. It only
 * changes the answer for a zero-emission car, where it is the difference between
 * 100% and 18% — a 5.5x swing on the largest single deduction this product can
 * produce. A default in either direction is wrong and invisible: `true`
 * over-claims a second-hand EV, `false` under-claims a legitimate first-year
 * allowance, and both print a figure that reconciles. Callers with no answer must
 * WITHHOLD rather than pick one.
 */
export function capitalAllowancePence(
  costPence: Pence,
  gramsPerKm: number,
  privateUsePercent: number,
  taxYear: string,
  newAndUnused: boolean,
): Pence | null {
  if (!capitalAllowanceRatesSignedOff(taxYear)) return null;
  if (!Number.isInteger(costPence) || costPence < 0) return null;
  if (
    !Number.isFinite(privateUsePercent) ||
    privateUsePercent < 0 ||
    privateUsePercent > 100
  ) {
    return null;
  }

  const treatment = allowanceTreatment(gramsPerKm, newAndUnused);
  if (treatment === null) return null;

  const rate = capitalAllowanceRateFor(treatment, taxYear);
  if (rate === null) return null;

  // The FULL allowance reduces the pool; only the BUSINESS share is claimed.
  // Only the claimed half is returned today — see the header on why the
  // distinction is recorded before the pool exists.
  const full = Math.round(costPence * rate);
  return Math.round((full * (100 - privateUsePercent)) / 100);
}
