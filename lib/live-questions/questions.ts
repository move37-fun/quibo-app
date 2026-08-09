/**
 * Derive the OUTSTANDING question set.
 *
 * A pure function of (proposals, answers, lock) — there is no step array and no
 * state machine. That is forced by the dependencies rather than chosen for
 * elegance: apportionment questions only exist for categories that survived
 * confirmation, and the method choice decides whether motor questions exist at
 * all. Three properties fall out free — resumability, back-editing, and full
 * unit-testability with no rendering.
 */
import { expenseCategoryById } from "@/config/expense-categories";
import type { Proposal } from "@/lib/expense-categorise/types";
import { isCashWithdrawal } from "./cash";
import { excludesMotorSpend, type MethodLock } from "./method-lock";
import { type Answer, type Question, questionId } from "./types";

/** True when any proposal is motor spend, i.e. the method question is relevant. */
function hasMotorSpend(proposals: readonly Proposal[]): boolean {
  return proposals.some(
    (p) =>
      p.outcome.kind === "proposed" && p.outcome.category === "motor_and_fuel",
  );
}

export function buildQuestions(
  proposals: readonly Proposal[],
  answers: readonly Answer[],
  lock: MethodLock | null,
): readonly Question[] {
  const answered = new Set(answers.map((a) => a.questionId));
  const questions: Question[] = [];

  // FIRST, unconditionally: the method choice gates the motor questions below.
  if (hasMotorSpend(proposals) && lock === null) {
    const id = questionId("motor_method");
    if (!answered.has(id)) questions.push({ id, kind: "motor_method" });
    // Nothing motor-related can be asked until this is answered, and asking the
    // rest out of order would show questions we may be about to withdraw.
    return questions;
  }

  const dropMotor = excludesMotorSpend(lock);

  for (const { group, outcome } of proposals) {
    // Regulated deny-list hits are stated elsewhere, never asked.
    if (outcome.kind === "never_allowable") continue;

    if (outcome.kind === "unplaceable") {
      const kind = isCashWithdrawal(group)
        ? "cash_withdrawal"
        : "place_unknown";
      const id = questionId(kind, group.merchantKey);
      if (!answered.has(id)) questions.push({ id, kind, group });
      continue;
    }

    if (outcome.kind === "capital_item") {
      const id = questionId("capital_item", group.merchantKey);
      if (!answered.has(id)) {
        // Surfaced and set aside — its claim route is the unbuilt AIA/WDA work.
        // Silently dropping it would discard a legitimate relief.
        questions.push({
          id,
          kind: "capital_item",
          group,
          category: "other",
          reason: outcome.reason,
        });
      }
      continue;
    }

    if (dropMotor && outcome.category === "motor_and_fuel") continue;

    const kind =
      outcome.confidence === "high" ? "confirm_batch" : "confirm_group";
    const id = questionId(kind, group.merchantKey);
    if (!answered.has(id)) {
      questions.push({
        id,
        kind,
        group,
        category: outcome.category,
        reason: outcome.reason,
      });
    }

    // Apportionment only exists for a category the customer has ACCEPTED.
    const accepted = answers.find(
      (a) =>
        a.questionId === id &&
        (a.kind === "confirm_batch" || a.kind === "confirm_group") &&
        a.accepted,
    );
    const category = expenseCategoryById(outcome.category);
    if (accepted && category?.needsCustomerApportionment) {
      const apportionId = questionId("apportionment", group.merchantKey);
      if (!answered.has(apportionId)) {
        questions.push({
          id: apportionId,
          kind: "apportionment",
          group,
          category: outcome.category,
        });
      }
    }
  }

  // Case-level questions, after the per-merchant work.
  //
  // UNCONDITIONAL — no bank line can ever answer this, so it is not gated on
  // any proposal existing (see needsCustomerHours in expense-categories.ts:
  // "no bank line reveals how many hours someone worked at their kitchen
  // table"). Gating it on a proposal would mean a subbie with a clean or
  // empty statement never gets asked and silently loses a legitimate claim —
  // an extra tap to answer "fewer than 25 hours" is cheap; an unasked
  // question costs money and looks like nothing is wrong. Do not "fix" this
  // back into a gated question.
  const homeId = questionId("use_of_home_hours");
  if (!answered.has(homeId))
    questions.push({ id: homeId, kind: "use_of_home_hours" });

  // Aaron: for a full-year vehicle, tax/MOT/insurance should appear — their
  // ABSENCE is a question, not a conclusion. Only on actuals, and only when
  // there is evidence of a vehicle at all.
  if (lock?.method === "actuals" && hasMotorSpend(proposals)) {
    const vehicleId = questionId("missing_vehicle_costs");
    if (!answered.has(vehicleId))
      questions.push({ id: vehicleId, kind: "missing_vehicle_costs" });
  }

  return questions;
}
