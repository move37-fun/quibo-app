/**
 * The capital allowance on a car claimed on ACTUAL COSTS — the only
 * capital-allowance case Aaron's cash basis leaves alive.
 *
 * PURE. No network, no clock. Split from expenses.ts on purpose: this does NOT
 * reach box 20. A capital allowance goes in box 25 and reduces box 28, and
 * folding it into `ExpenseComponents` would put it one careless `+` away from
 * understating profit in a way that reconciles against every figure on the page.
 *
 * WITHHOLDS RATHER THAN ESTIMATES on: a tax year we hold no signed-off rates for,
 * a car not bought this year (whose pool balance we cannot know), outstanding CO2,
 * private-use or new-and-unused answers, and a finance agreement that needs a human
 * (PCP or "not sure").
 *
 * ONE CASE IS A DECIDED NIL RATHER THAN A WITHHOLDING, and the difference is
 * visible to the customer: a LEASED car earns no allowance on its value at all, so
 * it produces no entry — not an entry saying we held something back. Its payments
 * are relieved as ordinary motor expenses through categorisation instead.
 */
import {
  allowanceTreatment,
  capitalAllowancePence,
  capitalAllowanceRatesSignedOff,
  co2Band,
  financeTypeAllowsAllowance,
  resolveFinanceType,
} from "@/config/capital-allowances";
import {
  methodsFromAnswers,
  vehiclesOnMethod,
} from "@/lib/live-questions/method-lock";
import type { Answer } from "@/lib/live-questions/types";
import type {
  CapitalAllowanceComponents,
  VehicleCapitalAllowance,
} from "./types";

/** The answer of `kind` for one vehicle, or undefined when unanswered. */
function vehicleAnswer(
  answers: readonly Answer[],
  kind: Answer["kind"],
  vehicleId: string,
): Answer | undefined {
  return answers.find(
    (a) => a.kind === kind && "vehicleId" in a && a.vehicleId === vehicleId,
  );
}

export function computeCapitalAllowances(
  answers: readonly Answer[],
  taxYear: string,
): CapitalAllowanceComponents {
  const roster = answers.find((a) => a.kind === "vehicle_roster");
  const vehicles = roster?.kind === "vehicle_roster" ? roster.vehicles : [];

  // ACTUALS ONLY. Aaron: "If mileage claimed then no capital allowances
  // anyway", which is also gov.uk's rule from the other side ("You cannot claim
  // simplified expenses for a vehicle you've already claimed capital allowances
  // for"). Restricted to the ROSTER so a stale answer for a vehicle the
  // customer has since removed cannot claim an allowance.
  const actuals = new Set(
    vehiclesOnMethod(methodsFromAnswers(answers), "actuals"),
  );

  const perVehicle: VehicleCapitalAllowance[] = [];

  for (const vehicle of vehicles) {
    if (!actuals.has(vehicle.id)) continue;
    // CARS ONLY — a van's purchase is an ordinary expense in the year it is
    // paid under the cash basis, so it has no allowance and no withholding
    // either. Nothing to report, so nothing is pushed.
    if (vehicle.kind !== "car") continue;

    if (!capitalAllowanceRatesSignedOff(taxYear)) {
      perVehicle.push({
        vehicleId: vehicle.id,
        kind: "withheld",
        reason: "capital_allowance_rates_not_signed_off",
      });
      continue;
    }

    // HOW IT WAS FINANCED decides whether there is an allowance to compute at all
    // (Aaron, 2026-08-18). Checked BEFORE acquisition and CO2 because a lease earns
    // none whatever those say, and PCP/"not sure" are held for a human — computing
    // a figure first and discarding it would leave the withheld reason depending on
    // which check happened to run first.
    const finance = vehicleAnswer(answers, "vehicle_finance_type", vehicle.id);
    if (finance?.kind !== "vehicle_finance_type") {
      perVehicle.push({
        vehicleId: vehicle.id,
        kind: "withheld",
        reason: "capital_allowance_inputs_outstanding",
      });
      continue;
    }
    // RESOLVE A HELD TYPE FIRST. A PCP or a "not sure" is sorted into one of Aaron's
    // own buckets by the owner-option answer (see `resolveFinanceType`); anything
    // else passes through untouched. Done BEFORE the allowance question so there is
    // exactly one place a finance type turns into a treatment.
    const ownerOption = vehicleAnswer(
      answers,
      "vehicle_finance_owner_option",
      vehicle.id,
    );
    const financeType = resolveFinanceType(
      finance.financeType,
      ownerOption?.kind === "vehicle_finance_owner_option"
        ? ownerOption.ownerOption
        : null,
    );
    const allows = financeTypeAllowsAllowance(financeType);
    if (allows === "review") {
      perVehicle.push({
        vehicleId: vehicle.id,
        kind: "withheld",
        reason: "capital_allowance_finance_type_for_review",
      });
      continue;
    }
    if (allows === "no") {
      // A LEASE, and this is a NIL rather than a withholding: there is no allowance
      // on a leased car's value, full stop, so nothing is being held back. The
      // allowable business share of the payments is relieved as an ordinary expense
      // instead — it arrives through categorisation as motor spend, apportioned for
      // private use like any other motor cost, so the customer loses nothing here.
      // Pushing no entry at all keeps it out of both totals and off the withheld
      // list, which is what "decided nil" looks like everywhere else in this module.
      continue;
    }

    const acquisition = vehicleAnswer(
      answers,
      "vehicle_acquisition",
      vehicle.id,
    );
    if (acquisition?.kind !== "vehicle_acquisition") {
      perVehicle.push({
        vehicleId: vehicle.id,
        kind: "withheld",
        reason: "capital_allowance_inputs_outstanding",
      });
      continue;
    }

    // NOT THE YEAR OF ACQUISITION. The balance is cost minus every prior
    // allowance, which nothing here holds — recorded for a human rather than
    // approximated, because an approximation reconciles perfectly.
    if (!acquisition.acquiredInTaxYear || acquisition.costPence === null) {
      perVehicle.push({
        vehicleId: vehicle.id,
        kind: "withheld",
        reason: "capital_allowance_not_first_year",
      });
      continue;
    }

    const co2Answer = vehicleAnswer(answers, "vehicle_co2", vehicle.id);
    const privateUseAnswer = vehicleAnswer(
      answers,
      "vehicle_private_use",
      vehicle.id,
    );
    if (
      co2Answer?.kind !== "vehicle_co2" ||
      privateUseAnswer?.kind !== "vehicle_private_use"
    ) {
      perVehicle.push({
        vehicleId: vehicle.id,
        kind: "withheld",
        reason: "capital_allowance_inputs_outstanding",
      });
      continue;
    }

    // NEW AND UNUSED, and REQUIRED ONLY FOR A ZERO-EMISSION CAR. That is the only
    // case where the answer changes anything — Aaron, 2026-08-18: "The 100%
    // allowance is for a qualifying new and unused zero-emission/electric car. A
    // second-hand electric car goes into the main pool at 18%." A main-rate or
    // special-rate car takes a writing-down allowance whether new or used, so
    // withholding one for a missing answer it cannot use would deny a claim for no
    // reason.
    //
    // Where it IS required and missing we WITHHOLD rather than default. `true`
    // over-claims (£30,000 instead of £5,400 on his own example) and `false`
    // under-claims a legitimate first-year allowance; both print a figure that
    // reconciles against every other box on the form.
    const isZeroEmission = co2Band(co2Answer.co2GramsPerKm) === "zero_emission";
    const newAndUnusedAnswer = vehicleAnswer(
      answers,
      "vehicle_new_and_unused",
      vehicle.id,
    );
    if (
      isZeroEmission &&
      newAndUnusedAnswer?.kind !== "vehicle_new_and_unused"
    ) {
      perVehicle.push({
        vehicleId: vehicle.id,
        kind: "withheld",
        reason: "capital_allowance_inputs_outstanding",
      });
      continue;
    }
    // For a non-zero-emission car this value cannot affect the treatment, so the
    // fallback is inert rather than an assumption about the vehicle.
    const newAndUnused =
      newAndUnusedAnswer?.kind === "vehicle_new_and_unused"
        ? newAndUnusedAnswer.newAndUnused
        : false;

    const treatment = allowanceTreatment(co2Answer.co2GramsPerKm, newAndUnused);
    const allowancePence = capitalAllowancePence(
      acquisition.costPence,
      co2Answer.co2GramsPerKm,
      privateUseAnswer.privateUsePercent,
      taxYear,
      newAndUnused,
    );
    // Both null-checks are the same condition in practice; keeping them
    // separate means a future treatment change cannot silently produce an
    // allowance with no treatment to route it to a box.
    if (treatment === null || allowancePence === null) {
      perVehicle.push({
        vehicleId: vehicle.id,
        kind: "withheld",
        reason: "capital_allowance_inputs_outstanding",
      });
      continue;
    }

    perVehicle.push({
      vehicleId: vehicle.id,
      kind: "allowed",
      allowancePence,
      treatment,
    });
  }

  // TWO TOTALS, ROUTED BY TREATMENT — box 24.1 takes the 100% first-year
  // zero-emission allowance, box 25 the writing-down allowances (Aaron,
  // 2026-08-18). There is deliberately NO combined `totalPence`: box 28 subtracts
  // the sum of both, so a lingering total would be one careless `+` away from
  // relieving the same car twice, and that arithmetic reconciles perfectly on the
  // page. Callers that want the whole relief add the two themselves, at which
  // point the double-count is visible in the expression.
  const zeroEmissionPence = perVehicle.reduce(
    (sum, v) =>
      v.kind === "allowed" && v.treatment === "first_year_zero_emission"
        ? sum + v.allowancePence
        : sum,
    0,
  );
  const otherPence = perVehicle.reduce(
    (sum, v) =>
      v.kind === "allowed" && v.treatment !== "first_year_zero_emission"
        ? sum + v.allowancePence
        : sum,
    0,
  );

  return { zeroEmissionPence, otherPence, perVehicle };
}
