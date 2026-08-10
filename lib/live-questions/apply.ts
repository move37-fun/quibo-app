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
import {
  type ExpenseCategoryId,
  expenseCategoryById,
} from "@/config/expense-categories";
import type { MerchantGroup, Proposal } from "@/lib/expense-categorise/types";
import { decidingAnswer, effectiveCategory } from "./effective-category";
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

/**
 * The mileage double-claim guard, in ONE place for both claim branches.
 *
 * Driven by the EFFECTIVE category (what the claim is filed under), never by
 * the categoriser's proposal: on mileage every motor cost is already inside the
 * mileage claim, so claiming it again is exactly what the method lock exists to
 * prevent — and invisible on the page either way.
 */
function mileageRefusal(
  category: ExpenseCategoryId,
  dropMotor: boolean,
): string | null {
  return dropMotor && category === "motor_and_fuel"
    ? "Excluded: mileage was claimed instead."
    : null;
}

/**
 * The amount actually claimed, after any private-use percentage the customer
 * supplied.
 *
 * GATED ON THE EFFECTIVE CATEGORY, not merely on the merchant. The
 * apportionment answer is stored per merchant, so a customer who accepts a
 * phone bill, gives 10% private use, then re-answers the merchant as something
 * that needs no apportionment would otherwise keep having 10% shaved off — a
 * silent under-claim. The mirror of `questions.ts`, which only ASKS for a
 * percentage when the effective category needs one.
 */
function claimableAfterApportionment(
  basePence: number,
  category: ExpenseCategoryId,
  merchantKey: string,
  byId: ReadonlyMap<string, Answer>,
): number {
  if (!expenseCategoryById(category)?.needsCustomerApportionment) {
    return basePence;
  }
  const apportion = byId.get(questionId("apportionment", merchantKey));
  return apportion?.kind === "apportionment"
    ? afterPrivateUse(basePence, apportion.privateUsePercent)
    : basePence;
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
      const answer = decidingAnswer(proposal, byId);
      if (!answer) continue; // outstanding, not excluded
      // A stored answer whose `kind` doesn't match the id it lives under is
      // not something this branch can act on — outstanding, never a claim.
      if (answer.kind !== "cash_withdrawal" && answer.kind !== "place_unknown")
        continue;

      const category = effectiveCategory(outcome, answer);
      if (category === null) {
        excluded.push({ group, reason: "Not a business cost." });
        continue;
      }

      const refusal = mileageRefusal(category, dropMotor);
      if (refusal) {
        excluded.push({ group, reason: refusal });
        continue;
      }

      // Cash: only the part the customer says was business. An unplaceable
      // merchant: the whole group, since they told us what the merchant was.
      const basePence =
        answer.kind === "cash_withdrawal"
          ? answer.spentPence
          : group.totalPence;

      confirmed.push({
        proposal: asConfirmed(proposal, answer),
        category,
        claimablePence: claimableAfterApportionment(
          basePence,
          category,
          group.merchantKey,
          byId,
        ),
        // Neither sub-kind has a document behind it. For cash the statement
        // says CASH; for an unknown merchant the statement said nothing we
        // could place. Both are the customer's own assertion.
        evidence: "customer_assertion",
      });
      continue;
    }

    const answer = decidingAnswer(proposal, byId);

    // THE ONE EXPRESSION that decides what category this claim is filed under,
    // computed BEFORE any guard on purpose. Guarding on `outcome.category` while
    // claiming under `answer.category` is precisely how a confirm answer
    // overriding to motor_and_fuel got confirmed under a mileage lock. Every
    // check below and the claim itself must read THIS value — never
    // `outcome.category`.
    const category = effectiveCategory(outcome, answer);

    // Runs whether or not the question was answered: an unanswered motor group
    // under a mileage lock is EXCLUDED (questions.ts stops asking about it), not
    // left outstanding forever.
    if (category !== null) {
      const refusal = mileageRefusal(category, dropMotor);
      if (refusal) {
        excluded.push({ group, reason: refusal });
        continue;
      }
    }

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
    // Unreachable for a `proposed` outcome — it always carries a category, and a
    // confirm answer's null means "no override" rather than "not business". Kept
    // as a fail-closed floor (outstanding, never a claim) instead of a cast.
    if (category === null) continue;

    confirmed.push({
      proposal: asConfirmed(proposal, answer),
      category,
      claimablePence: claimableAfterApportionment(
        group.totalPence,
        category,
        group.merchantKey,
        byId,
      ),
      evidence: "document",
    });
  }

  return {
    confirmed,
    excluded,
    outstanding: buildQuestions(proposals, answers, lock),
  };
}
