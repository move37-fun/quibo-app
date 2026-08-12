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

  const motor = caseAnswer(answers, "motor_method");
  const onMileage =
    motor?.kind === "motor_method" && motor.method === "mileage";

  // Mileage. `mileageClaimPence` is the ONE door an amount leaves by — it checks
  // the per-year sign-off itself, so this must never reach `tieredMileagePence`.
  let mileagePence: Pence | null = null;
  if (motor?.kind === "motor_method" && onMileage) {
    mileagePence = mileageClaimPence(motor.businessMiles ?? 0, taxYear);
    if (mileagePence === null) withheld.push("mileage_rates_not_signed_off");
  }

  // Vehicle costs the bank statement never saw (cash fuel, a cash repair).
  // ACTUALS ONLY: under mileage the flat rate already covers running costs, so
  // adding these on top is exactly the double-claim the method lock prevents.
  let missingVehiclePence: Pence = 0;
  const missing = caseAnswer(answers, "missing_vehicle_costs");
  if (
    !onMileage &&
    missing?.kind === "missing_vehicle_costs" &&
    missing.additionalPence !== null
  ) {
    missingVehiclePence = missing.additionalPence;
  }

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
    missingVehiclePence +
    (mileagePence ?? 0) +
    (useOfHomePence ?? 0);

  return {
    confirmedClaimsPence,
    missingVehiclePence,
    mileagePence,
    useOfHomePence,
    totalPence,
    withheld,
  };
}
