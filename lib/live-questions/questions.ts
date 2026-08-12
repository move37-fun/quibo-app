/**
 * Derive the OUTSTANDING question set.
 *
 * A pure function of (proposals, answers, lock) — there is no step array and no
 * state machine. That is forced by the dependencies rather than chosen for
 * elegance: apportionment questions only exist for categories that survived
 * confirmation, and the method choice decides whether motor questions exist at
 * all. Three properties fall out free — resumability, back-editing, and full
 * unit-testability with no rendering.
 *
 * EVERY category decision here runs through `effectiveCategory` — the same one
 * `apply.ts` files claims under. When the two diverged, the question set was
 * derived from what the AI PROPOSED while the claim was applied to what the
 * customer ANSWERED, so an apportionment question could be missing for a claim
 * that needed one (over-claim) or applied to a claim that no longer did
 * (under-claim). Neither shows on screen.
 */

import type { ExpenseCategoryId } from "@/config/expense-categories";
import {
  expenseCategoryById,
  useOfHomeMonthlyRate,
} from "@/config/expense-categories";
import type { MerchantGroup, Proposal } from "@/lib/expense-categorise/types";
import { isCashWithdrawal } from "./cash";
import { decidingAnswer, effectiveCategory } from "./effective-category";
import { excludesMotorSpend, type MethodLock } from "./method-lock";
import { type Answer, type Question, questionId } from "./types";

/**
 * True when any proposal is motor spend, i.e. the method question is relevant.
 *
 * Counts spend the customer ASSERTED as motor, not only spend the model
 * proposed as motor. A subbie whose fuel arrives as a cash withdrawal or an
 * unplaceable merchant used to get a `motor_and_fuel` claim with NO method lock
 * ever written — so the following year they were asked fresh and could pick
 * mileage, the silent year-to-year switch the lock exists to prevent. They also
 * never saw the vehicle tax/MOT/insurance absence prompt, which is gated on
 * this same predicate.
 */
function hasMotorSpend(
  proposals: readonly Proposal[],
  byId: ReadonlyMap<string, Answer>,
): boolean {
  return proposals.some(
    (p) =>
      effectiveCategory(p.outcome, decidingAnswer(p, byId)) ===
      "motor_and_fuel",
  );
}

/**
 * Push the apportionment question for a group whose EFFECTIVE category needs a
 * private-use percentage, unless it has already been answered.
 *
 * Shared by every branch that can produce a claim — not only `proposed`. A cash
 * withdrawal or unplaceable merchant answered "motor and fuel" or "phone and
 * internet" is just as much an apportionable claim as a proposed one, and
 * skipping it confirmed that spend at 100%.
 */
function pushApportionment(
  questions: Question[],
  answered: ReadonlySet<string>,
  group: MerchantGroup,
  category: ExpenseCategoryId,
): void {
  if (!expenseCategoryById(category)?.needsCustomerApportionment) return;
  const id = questionId("apportionment", group.merchantKey);
  if (answered.has(id)) return;
  questions.push({ id, kind: "apportionment", group, category });
}

export function buildQuestions(
  proposals: readonly Proposal[],
  answers: readonly Answer[],
  lock: MethodLock | null,
): readonly Question[] {
  const answered = new Set(answers.map((a) => a.questionId));
  const byId = new Map(answers.map((a) => [a.questionId, a]));
  const questions: Question[] = [];

  // FIRST, unconditionally: the method choice gates the motor questions below.
  if (hasMotorSpend(proposals, byId) && lock === null) {
    const id = questionId("motor_method");
    if (!answered.has(id)) questions.push({ id, kind: "motor_method" });
    // Nothing motor-related can be asked until this is answered, and asking the
    // rest out of order would show questions we may be about to withdraw.
    return questions;
  }

  const dropMotor = excludesMotorSpend(lock);

  for (const proposal of proposals) {
    const { group, outcome } = proposal;

    // Regulated deny-list hits are stated elsewhere, never asked.
    if (outcome.kind === "never_allowable") continue;

    if (outcome.kind === "unplaceable") {
      const kind = isCashWithdrawal(group)
        ? "cash_withdrawal"
        : "place_unknown";
      const id = questionId(kind, group.merchantKey);
      if (!answered.has(id)) {
        questions.push({ id, kind, group });
        continue;
      }

      // Answered: the category they named may itself need apportioning, which
      // is why this branch is no longer a dead end.
      const category = effectiveCategory(
        outcome,
        decidingAnswer(proposal, byId),
      );
      if (category === null) continue; // "not a business cost" — nothing to ask
      if (dropMotor && category === "motor_and_fuel") continue; // excluded anyway
      pushApportionment(questions, answered, group, category);
      continue;
    }

    // ONE QUESTION PER MERCHANT GROUP, not per transaction — and Aaron approved
    // that on a condition the UI must keep honouring. 7 Aug 2026: "A is
    // defensible provided the subbie can expand a group to see the individual
    // payments before answering, and a single private-use percentage across a
    // merchant group (e.g. the year's phone bills) is exactly how you'd do it
    // manually anyway." So `GroupLines` in components/dashboard/ is not polish:
    // remove it and the model this branch implements is no longer signed off.
    const kind =
      outcome.confidence === "high" ? "confirm_batch" : "confirm_group";
    const id = questionId(kind, group.merchantKey);
    const answer = byId.get(id);
    // The category the claim would actually be filed under — the customer's
    // override where they gave one, the proposal otherwise.
    const category = effectiveCategory(outcome, answer);

    // Mileage drops motor spend entirely, including spend the customer moved
    // INTO motor with an override. apply.ts excludes the same group for the
    // same reason, from the same expression.
    if (dropMotor && category === "motor_and_fuel") continue;

    if (!answered.has(id)) {
      questions.push({
        id,
        kind,
        group,
        // The question states what WE propose; `category` above is what the
        // answer would make of it, which is not a thing to ask about yet.
        category: outcome.category,
        reason: outcome.reason,
      });
      continue;
    }

    // Apportionment only exists for a category the customer has ACCEPTED.
    const accepted =
      (answer?.kind === "confirm_batch" || answer?.kind === "confirm_group") &&
      answer.accepted;
    if (accepted && category !== null) {
      pushApportionment(questions, answered, group, category);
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

  // The month count, asked ONLY once the hours answer actually yields a rate.
  //
  // Conditional, unlike the hours question above, and the asymmetry is
  // deliberate: below the 25-hour floor there is no flat-rate claim at all
  // (useOfHomeMonthlyRate returns null), so asking how many months they did
  // something that earns nothing is pure friction on a question they have
  // already answered "no" to. Gating it the other way — asking months
  // unconditionally — is the mirror mistake and merely wastes a screen.
  const homeAnswer = byId.get(homeId);
  if (
    homeAnswer?.kind === "use_of_home_hours" &&
    // biome-ignore lint/correctness/useHookAtTopLevel: not a React hook — a pure rate lookup in config/expense-categories.ts that Biome matches on the `use` prefix alone.
    useOfHomeMonthlyRate(homeAnswer.hoursPerMonth) !== null
  ) {
    const monthsId = questionId("use_of_home_months");
    if (!answered.has(monthsId))
      questions.push({ id: monthsId, kind: "use_of_home_months" });
  }

  // UNCONDITIONAL, and the one question without which recompute cannot produce
  // anything at all: no bank line, no proposal and no stored lead field carries
  // turnover (see the Answer union's doc for why it is asked rather than
  // derived). A subbie with an empty statement still has a turnover to declare.
  const turnoverId = questionId("turnover_declared");
  if (!answered.has(turnoverId))
    questions.push({ id: turnoverId, kind: "turnover_declared" });

  // Aaron: for a full-year vehicle, tax/MOT/insurance should appear — their
  // ABSENCE is a question, not a conclusion. Only on actuals, and only when
  // there is evidence of a vehicle at all — including a vehicle the customer
  // revealed by answering a cash withdrawal or unknown merchant as fuel.
  if (lock?.method === "actuals" && hasMotorSpend(proposals, byId)) {
    const vehicleId = questionId("missing_vehicle_costs");
    if (!answered.has(vehicleId))
      questions.push({ id: vehicleId, kind: "missing_vehicle_costs" });
  }

  return questions;
}
