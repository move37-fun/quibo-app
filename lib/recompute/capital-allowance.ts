/**
 * The capital allowance on a car claimed on ACTUAL COSTS — the only
 * capital-allowance case Aaron's cash basis leaves alive.
 *
 * PURE. No network, no clock. Split from expenses.ts on purpose: this does NOT
 * reach box 20. A capital allowance goes in box 25 and reduces box 28, and
 * folding it into `ExpenseComponents` would put it one careless `+` away from
 * understating profit in a way that reconciles against every figure on the page.
 *
 * WITHHOLDS RATHER THAN ESTIMATES on all three of: a tax year we hold no
 * signed-off rates for, a car not bought this year (whose pool balance we
 * cannot know), and outstanding CO2 or private-use answers.
 */
import {
  capitalAllowancePence,
  capitalAllowanceRatesSignedOff,
  co2Band,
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

    const band = co2Band(co2Answer.co2GramsPerKm);
    const allowancePence = capitalAllowancePence(
      acquisition.costPence,
      co2Answer.co2GramsPerKm,
      privateUseAnswer.privateUsePercent,
      taxYear,
    );
    // Both null-checks are the same condition in practice; keeping them
    // separate means a future band change cannot silently produce an allowance
    // with no band to name it.
    if (band === null || allowancePence === null) {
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
      band,
    });
  }

  const totalPence = perVehicle.reduce(
    (sum, v) => (v.kind === "allowed" ? sum + v.allowancePence : sum),
    0,
  );

  return { totalPence, perVehicle };
}
