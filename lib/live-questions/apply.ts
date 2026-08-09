/**
 * Turn answers into outcomes.
 *
 * THREE buckets, not two. Recompute must distinguish "the customer said no"
 * from "nobody has asked yet" — collapsing them makes an unasked question read
 * as a declined claim, a silent under-claim.
 *
 * PROPOSAL-DERIVED ANSWERS ONLY. The case-level answers (`use_of_home_hours`,
 * `motor_method`, `missing_vehicle_costs`) are persisted here for the recompute
 * step and are deliberately never turned into a claim in this function. Use of
 * home in particular *cannot* be: `ConfirmedClaim` requires a `Confirmed`, which
 * is a branded `Proposal`, and a use-of-home claim has no proposal behind it —
 * no bank line reveals hours worked at a kitchen table. Forcing it through here
 * would mean fabricating a synthetic proposal, i.e. inventing a transaction that
 * never happened; the type system refusing that is the design working, not a
 * gap. `useOfHomeMonthlyRate` / `USE_OF_HOME_MIN_HOURS_PER_MONTH` (in
 * config/expense-categories.ts) are recompute's to call, not this function's.
 */
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { MerchantGroup, Proposal } from "@/lib/expense-categorise/types";
import { excludesMotorSpend, type MethodLock } from "./method-lock";
import { buildQuestions } from "./questions";
import {
  type Answer,
  asConfirmed,
  type ConfirmedClaim,
  type Question,
  questionId,
} from "./types";

export interface ExcludedGroup {
  group: MerchantGroup;
  /** Why it is not claimed — shown to the customer and stored in the backup pack. */
  reason: string;
}

export interface AppliedAnswers {
  confirmed: readonly ConfirmedClaim[];
  excluded: readonly ExcludedGroup[];
  outstanding: readonly Question[];
}

/** Reduce `pence` by a private-use percentage. Rounds to whole pence. */
function afterPrivateUse(pence: number, privateUsePercent: number): number {
  return Math.round((pence * (100 - privateUsePercent)) / 100);
}

// PROPOSAL-DERIVED ANSWERS ONLY — see the file-level comment above for why
// use_of_home_hours, motor_method and missing_vehicle_costs are deliberately
// absent from this function rather than forgotten.
export function applyAnswers(
  proposals: readonly Proposal[],
  answers: readonly Answer[],
  lock: MethodLock | null,
): AppliedAnswers {
  const byId = new Map(answers.map((a) => [a.questionId, a]));
  const confirmed: ConfirmedClaim[] = [];
  const excluded: ExcludedGroup[] = [];
  const dropMotor = excludesMotorSpend(lock);

  for (const proposal of proposals) {
    const { group, outcome } = proposal;

    if (outcome.kind === "never_allowable") {
      excluded.push({ group, reason: `Never allowable (${outcome.matched}).` });
      continue;
    }

    if (outcome.kind === "capital_item") {
      // Set aside, never claimed here — the AIA/WDA work owns its claim route.
      excluded.push({ group, reason: "Set aside for capital allowances." });
      continue;
    }

    if (outcome.kind === "unplaceable") {
      const answer =
        byId.get(questionId("cash_withdrawal", group.merchantKey)) ??
        byId.get(questionId("place_unknown", group.merchantKey));
      if (!answer) continue; // outstanding, not excluded

      // The mileage guard must cover THIS path too, not only the `proposed`
      // one below. A customer on mileage who says a cash withdrawal was for
      // fuel would otherwise produce a motor_and_fuel claim alongside their
      // mileage claim — the exact double-claim the lock exists to prevent,
      // invisible on the page.
      if (
        dropMotor &&
        (answer.kind === "cash_withdrawal" ||
          answer.kind === "place_unknown") &&
        answer.category === "motor_and_fuel"
      ) {
        excluded.push({
          group,
          reason: "Excluded: mileage was claimed instead.",
        });
        continue;
      }

      if (answer.kind === "cash_withdrawal") {
        if (answer.category === null) {
          excluded.push({ group, reason: "Not a business cost." });
          continue;
        }
        confirmed.push({
          proposal: asConfirmed(proposal, answer),
          category: answer.category,
          claimablePence: answer.spentPence,
          // Cash has NO document behind it. The statement says CASH.
          evidence: "customer_assertion",
        });
        continue;
      }
      if (answer.kind === "place_unknown") {
        if (answer.category === null) {
          excluded.push({ group, reason: "Not a business cost." });
          continue;
        }
        confirmed.push({
          proposal: asConfirmed(proposal, answer),
          category: answer.category,
          claimablePence: group.totalPence,
          evidence: "customer_assertion",
        });
      }
      continue;
    }

    if (dropMotor && outcome.category === "motor_and_fuel") {
      excluded.push({
        group,
        reason: "Excluded: mileage was claimed instead.",
      });
      continue;
    }

    const confirmId = questionId(
      outcome.confidence === "high" ? "confirm_batch" : "confirm_group",
      group.merchantKey,
    );
    const answer = byId.get(confirmId);
    if (!answer) continue; // outstanding
    if (answer.kind !== "confirm_batch" && answer.kind !== "confirm_group")
      continue;
    if (!answer.accepted) {
      excluded.push({
        group,
        reason: "The customer said this is not a business cost.",
      });
      continue;
    }

    const category: ExpenseCategoryId = answer.category ?? outcome.category;
    const apportion = byId.get(questionId("apportionment", group.merchantKey));
    const claimablePence =
      apportion?.kind === "apportionment"
        ? afterPrivateUse(group.totalPence, apportion.privateUsePercent)
        : group.totalPence;

    confirmed.push({
      proposal: asConfirmed(proposal, answer),
      category,
      claimablePence,
      evidence: "document",
    });
  }

  return {
    confirmed,
    excluded,
    outstanding: buildQuestions(proposals, answers, lock),
  };
}
