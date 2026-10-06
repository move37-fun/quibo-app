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

import {
  co2Band,
  financeTypeAllowsAllowance,
  resolveFinanceType,
} from "@/config/capital-allowances";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import {
  expenseCategoryById,
  useOfHomeMonthlyRate,
} from "@/config/expense-categories";
import type { Disposition } from "@/lib/dispositions/store";
import type { MerchantGroup, Proposal } from "@/lib/expense-categorize/types";
import { excludablePaymentCategory } from "@/lib/expense-form/payment-selection";
import { dispositionKeys } from "@/lib/expense-form/scope";
import { isCashWithdrawal } from "./cash";
import { decidingAnswer, effectiveCategory } from "./effective-category";
import {
  lockForVehicle,
  type MethodLock,
  type MotorDisposition,
  methodsFromAnswers,
  motorDisposition,
  type Vehicle,
  type VehicleMethod,
  vehiclesOnMethod,
} from "./method-lock";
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

/**
 * The vehicles this case is about, as the customer listed them.
 *
 * Read from the roster ANSWER, not from the profile's whole vehicle history: a
 * van sold two years ago still has a lock (locks are permanent evidence) but is
 * not a vehicle this year's motor spend can belong to.
 */
function rosteredVehicles(
  byId: ReadonlyMap<string, Answer>,
): readonly Vehicle[] {
  const answer = byId.get(questionId("vehicle_roster"));
  return answer?.kind === "vehicle_roster" ? answer.vehicles : [];
}

/**
 * Does ANY LINE of this group carry a motor category the customer decided?
 *
 * ⚠️ NOT THE SAME QUESTION AS "is this group motor spend". A group's own
 * effective category is what every other motor check in this file reads, and
 * that was the whole of S2: a line the subbie re-categorised into motor spend
 * inside a materials group is refused by `apply.ts`'s per-cluster `unattributed`
 * check, deliberately NOT recorded as excluded (unattributed means outstanding),
 * and — before this function existed — asked about by nobody. Money disappeared
 * and nothing on screen said so.
 *
 * ⚠️ DECIDED LINES ONLY, matching `claimsFromResolvedLines` exactly. A line with
 * no disposition row inherits the GROUP'S category on `apply.ts`'s reconciled
 * path, so if it were motor the group-level check above would already have it;
 * counting undecided lines here would raise an attribution question about spend
 * nobody has put into motor at all.
 *
 * The `size === 0` short-circuit is what makes "a lead with no dispositions gets
 * byte-identical questions" true by inspection: the golden master and the 41KB
 * of `questions.test.ts` never reach the key derivation below.
 */
function anyLineIsMotorSpend(
  group: MerchantGroup,
  dispositions: ReadonlyMap<string, Disposition>,
): boolean {
  if (dispositions.size === 0) return false;
  return dispositionKeys(group.lines).some(
    (key) => dispositions.get(key)?.category === "motor_and_fuel",
  );
}

/**
 * `dispositions` is this lead's PER-LINE decisions, keyed by `dispositionKeys`
 * — empty for every lead that has never been through the ledger, which is what
 * keeps today's question set byte-identical for them. Appended last and
 * defaulted so every existing call site compiles unchanged. It is read for ONE
 * purpose only (`anyLineIsMotorSpend` above): deciding whether a group whose own
 * category is not motor still needs its vehicle named.
 */
export function buildQuestions(
  proposals: readonly Proposal[],
  answers: readonly Answer[],
  locks: readonly MethodLock[] = [],
  knownVehicles: readonly Vehicle[] = [],
  dispositions: ReadonlyMap<string, Disposition> = new Map(),
  enforceSingleVan = true,
): readonly Question[] {
  const answered = new Set(answers.map((a) => a.questionId));
  const byId = new Map(answers.map((a) => [a.questionId, a]));
  const questions: Question[] = [];
  const motorSpend = hasMotorSpend(proposals, byId);
  const staysAwayAnswer = byId.get(questionId("stays_away"));
  const staysAway =
    staysAwayAnswer?.kind === "stays_away" ? staysAwayAnswer.staysAway : null;
  if (
    staysAway === null &&
    proposals.some(
      (proposal) =>
        effectiveCategory(proposal.outcome, decidingAnswer(proposal, byId)) ===
        "travel_and_subsistence",
    )
  ) {
    questions.push({ id: questionId("stays_away"), kind: "stays_away" });
  }

  // FIRST: which vehicles, then a method for each. Both gate every motor
  // question below, and neither can be skipped — HMRC's rule is per vehicle, so
  // "what did you choose?" has nothing to hang on until "which vehicles?" is
  // answered.
  //
  // UNCONDITIONAL, like turnover_declared below, and for the same reason:
  // NO BANK LINE CAN ANSWER IT. Owning a vehicle is not a merchant group, so
  // gating the roster on `motorSpend` — the categoriser
  // having produced a `motor_and_fuel` group — answered "does this subbie
  // drive?" with evidence that cannot contain the answer. A subbie who buys fuel
  // in cash, or whose car predates the statements, was never asked, got no
  // mileage claim and no allowance, and produced no withheld reason either:
  // silent in both directions. The gate also made the whole vehicle feature
  // unreachable in practice — parsing and categorisation are admin-triggered and
  // default off, so on quibo-live `motorSpend` had been false for every lead
  // there has ever been (33 leads, 0 parsed statements, 0 proposals,
  // 2026-08-25). Mileage is computed from these ANSWERS alone (see
  // `computeExpenses`), never from a bank line, so the gate suppressed a claim
  // its evidence had no bearing on — at 45p/mile the largest deduction this
  // product can produce for most subbies. Decided 2026-08-25 (the to-do "Decide
  // whether the car capital-allowance questions should fire without categorised
  // motor spend"); do not "fix" this back into a gated question.
  //
  // `allowNone` is what makes it safe to ask everyone: with no motor spend the
  // customer can answer "no vehicle" and move on, and that empty answer is a
  // settled "no" rather than an outstanding question. With motor spend it stays
  // false and today's behaviour is unchanged — that spend has to belong to a
  // vehicle, so an empty roster is re-asked rather than accepted.
  const roster = rosteredVehicles(byId);
  const rosterId = questionId("vehicle_roster");
  const oneVan =
    enforceSingleVan && roster.length === 1 && roster[0].kind === "van";
  const oldRosterNeedsVanChoice =
    roster.length > 1 || (roster.length === 1 && roster[0].kind !== "van");
  if (enforceSingleVan && oldRosterNeedsVanChoice) {
    questions.push({
      id: rosterId,
      kind: "vehicle_roster",
      known: knownVehicles,
      allowNone: true,
    });
    return questions;
  }
  if (motorSpend && roster.length === 0 && !answered.has(rosterId)) {
    questions.push({
      id: rosterId,
      kind: "vehicle_roster",
      known: knownVehicles,
      allowNone: true,
    });
    // Nothing motor-related can be asked until this is answered, and asking the
    // rest out of order would show questions we may be about to withdraw.
    return questions;
  }
  if (!motorSpend && !answered.has(rosterId)) {
    questions.push({
      id: rosterId,
      kind: "vehicle_roster",
      known: knownVehicles,
      allowNone: true,
    });
    // DELIBERATELY NO EARLY RETURN, unlike the motor-spend branch above. That
    // return exists so we don't show motor questions we may be about to
    // withdraw — but there is no motor spend here, so the only questions below
    // are the case-level ones (use of home, turnover, CIS materials, disposal),
    // and no roster answer can withdraw any of them. Returning here instead
    // would put every subbie through a lone vehicle screen before they could
    // reach the questions that were previously their whole flow. The motor
    // block below is skipped on its own, since an unanswered roster is empty.
  }

  // A method (and this year's miles) for every rostered vehicle. Gated on
  // whether THIS LEAD has an answer, never on whether a lock exists: answers are
  // per-lead and so per tax year, so a returning subbie is asked again — with
  // the locked method stated rather than offered (see the Question type). Gating
  // on the lock instead would carry the method forward correctly and silently
  // drop the mileage, which is the more expensive half.
  //
  // Gated on the ROSTER, not on `motorSpend`: a vehicle the customer has just
  // listed needs a method whether or not the categoriser ever saw a fuel line —
  // that is the whole point of asking the roster unconditionally, since mileage
  // is computed from this answer alone. When there IS motor spend the roster is
  // non-empty by the early return above, so nothing changes for a case that
  // could reach here before.
  if (roster.length > 0) {
    for (const vehicle of roster) {
      const id = questionId("motor_method", vehicle.id);
      if (answered.has(id)) continue;
      questions.push({
        id,
        kind: "motor_method",
        vehicle,
        locked: lockForVehicle(locks, vehicle.id)?.method ?? null,
      });
    }
    // Nothing motor-related can be asked until every vehicle has a method, and
    // asking the rest out of order would show questions we may be about to
    // withdraw.
    if (questions.length > 0) return questions;
  }

  // THIS YEAR'S methods, read from this lead's own answers rather than from the
  // locks — see `methodsFromAnswers` for why the two are not interchangeable.
  // Restricted to the roster so a stale answer for a vehicle the customer has
  // since removed cannot vote on this year's spend.
  const caseMethods: readonly VehicleMethod[] = methodsFromAnswers(
    answers,
  ).filter((m) => roster.some((v) => v.id === m.vehicleId));

  /**
   * What happens to one motor merchant group, given the case's locks and any
   * attribution the customer has supplied for it.
   *
   * Goes through `motorDisposition` rather than a local boolean so this file and
   * apply.ts cannot drift — a per-case guard left behind here would drop motor
   * spend for BOTH vehicles of a mixed-method subbie, and nothing on the page
   * would show it.
   */
  const dispositionFor = (merchantKey: string): MotorDisposition => {
    const attribution = byId.get(
      questionId("vehicle_attribution", merchantKey),
    );
    return motorDisposition(
      caseMethods,
      attribution?.kind === "vehicle_attribution"
        ? attribution.vehicleId
        : null,
    );
  };

  /** The attribution question for a group whose vehicle is still unnamed. */
  const pushAttribution = (group: MerchantGroup): void => {
    const id = questionId("vehicle_attribution", group.merchantKey);
    if (answered.has(id)) return;
    questions.push({
      id,
      kind: "vehicle_attribution",
      group,
      // Built from the ROSTER so the options come out in the order the customer
      // listed their vehicles, and so an option can never exist without the
      // label that makes it readable.
      choices: roster.flatMap((vehicle) => {
        const method = caseMethods.find((m) => m.vehicleId === vehicle.id);
        return method ? [{ vehicle, method: method.method }] : [];
      }),
    });
  };

  /**
   * The follow-ups a group needs once the customer has named its category —
   * shared by every branch that can reach one, so the three cannot drift.
   *
   * ⚠️ ORDER IS DELIBERATE: which vehicle BEFORE how much of it is private. If
   * it turns out to be the mileage van the group is dropped whole, and the
   * private-use question was friction on spend we never claim.
   *
   * `drop` and `unattributed` are the two motor dead ends, and they are not the
   * same thing: `drop` is decided (apply.ts excludes it with a reason), while
   * `unattributed` is a genuine question — and asking it is what stops
   * apply.ts's matching early return leaving the group in NO bucket at all.
   *
   * Returns nothing; pushes into `questions`, or pushes nothing when the
   * category needs no follow-up (seven of the nine).
   */
  const pushCategoryFollowUps = (
    group: MerchantGroup,
    category: ExpenseCategoryId,
  ): void => {
    if (category === "motor_and_fuel") {
      const disposition = dispositionFor(group.merchantKey);
      if (disposition === "drop") return; // excluded anyway
      if (disposition === "unattributed") {
        pushAttribution(group);
        return;
      }
    }
    if (!(oneVan && category === "motor_and_fuel")) {
      pushApportionment(questions, answered, group, category);
    }
  };

  for (const proposal of proposals) {
    const { group, outcome } = proposal;
    if (
      staysAway !== true &&
      effectiveCategory(outcome, decidingAnswer(proposal, byId)) ===
        "travel_and_subsistence"
    )
      continue;
    // A customer who says they have no van must not be asked to confirm fuel
    // as a work cost. The one-van journey leaves those payments out.
    if (
      roster.length === 0 &&
      answered.has(rosterId) &&
      effectiveCategory(outcome, decidingAnswer(proposal, byId)) ===
        "motor_and_fuel"
    )
      continue;

    if (outcome.kind === "never_allowable") {
      // ⚠️ NEVER ASKED WHETHER IT IS CLAIMABLE. Aaron's deny list is stated,
      // not negotiable, and a subbie must not be interrogated about their own
      // parking fines — so an UNCORRECTED group produces nothing at all, and
      // there is no `deny_list_correction` member of the `Question` union for
      // one to be asked through. The correction is answerable only from the
      // group's own card.
      //
      // But once they have AFFIRMATIVELY corrected the match to a real
      // category, that claim needs the same follow-ups as any other rescue.
      // Skipping them is not neutral: `phone_and_internet` and
      // `motor_and_fuel` both need a private-use share, so the group would put
      // its WHOLE total on the return with nothing having asked for the private
      // part — and a motor group on a mixed-method case would land in none of
      // apply.ts's three buckets.
      const category = effectiveCategory(
        outcome,
        decidingAnswer(proposal, byId),
      );
      // Uncorrected, or corrected to `null` — they agreed with us. Nothing to ask.
      if (category === null) continue;
      pushCategoryFollowUps(group, category);
      continue;
    }

    // A merchant the classifier read as private or household spending. Unlike
    // never_allowable — Aaron's deny list, which is stated and not negotiable —
    // this is a proposal to EXCLUDE that the customer confirms, so it is asked.
    if (outcome.kind === "personal") {
      const id = questionId("personal_spend", group.merchantKey);
      if (!answered.has(id)) {
        questions.push({
          id,
          kind: "personal_spend",
          group,
          reason: outcome.reason,
        });
        continue;
      }

      // Answered. `null` means they agreed to leave it out — nothing more to
      // ask. A category means they overruled us, and that claim needs exactly
      // the same follow-ups as a rescued cash withdrawal or unknown merchant.
      const category = effectiveCategory(
        outcome,
        decidingAnswer(proposal, byId),
      );
      if (category === null) continue;
      pushCategoryFollowUps(group, category);
      continue;
    }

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
      pushCategoryFollowUps(group, category);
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
    // same reason, from the same expression. Now per vehicle: only a group
    // belonging to a MILEAGE vehicle is dropped, so a mixed-method subbie keeps
    // the actual costs of his other van.
    const motorDisposed =
      category === "motor_and_fuel" ? dispositionFor(group.merchantKey) : null;
    if (motorDisposed === "drop") continue;

    // ⛔ A SEPARATE VARIABLE, NEVER A WIDENING OF `motorDisposed`, and the
    // difference is a whole group's worth of spend. Widening it would let the
    // `drop` guard one line above `continue` on a MATERIALS group that happens
    // to hold one mileage-covered fuel line, skipping the group's own
    // confirmation and every follow-up it needs, while `apply.ts` goes on
    // claiming the materials clusters perfectly happily. Only the attribution
    // question below is owed to a per-line motor claim.
    //
    // Null when the group's own category is already motor, because
    // `motorDisposed` has that case and asking twice would push the same
    // question twice.
    const lineMotorDisposed =
      category !== "motor_and_fuel" && anyLineIsMotorSpend(group, dispositions)
        ? dispositionFor(group.merchantKey)
        : null;

    // For the one-van journey, answering Yes to using a van leaves each
    // untouched payment at zero by default. A tick still requires a
    // saved merchant answer before it can reach the claim. Keep older
    // multi-vehicle cases on their existing confirmation path.
    if (
      oneVan &&
      category === "motor_and_fuel" &&
      !answer &&
      !dispositionKeys(group.lines).some((key) =>
        Boolean(dispositions.get(key)?.category),
      )
    )
      continue;

    if (
      !answered.has(id) ||
      ((answer?.kind === "confirm_batch" || answer?.kind === "confirm_group") &&
        (answer.paymentsConfirmed === false ||
          (answer.accepted &&
            answer.selectedLineKeys?.length === 0 &&
            category !== null &&
            excludablePaymentCategory(category))))
    ) {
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
      // An accepted motor group on a mixed-method case still needs its vehicle
      // named before anything else can be asked about it — see pushAttribution.
      if (motorDisposed === "unattributed") {
        pushAttribution(group);
        continue;
      }
      // The same hold, reached by the other door: the GROUP is not motor spend
      // but one of its lines has been re-categorised into it, and on a
      // mixed-method case no bank line says which vehicle that line belongs to.
      // `continue` for the same reason the branch above does — which vehicle
      // comes before how much of it is private, and the group's own
      // apportionment (if its category even needs one) is asked on the next
      // render once the vehicle is named.
      if (lineMotorDisposed === "unattributed") {
        pushAttribution(group);
        continue;
      }
      if (!(oneVan && category === "motor_and_fuel")) {
        pushApportionment(questions, answered, group, category);
      }
    }
  }

  // Case-level questions, after the per-merchant work.
  //
  // ⛔ NO LONGER ASKED UNPROMPTED. v3.3 takes the home-office prompt off the
  // standard flow (spec §10); it is reached through the "Anything else?" card,
  // which is a real trigger a new subbie can pull.
  //
  // The comment that used to sit here argued the opposite, and it argued it
  // correctly on the merits: an unasked question costs money and looks like
  // nothing is wrong. That trade was made deliberately by Gabriel on 8 Sep 2026
  // and the direction of harm — an UNDER-claim for anyone who does paperwork at
  // home and does not mention it — is recorded in the spec. If it proves to cost
  // real claims, put the question back on the page.
  //
  // ⛔ DO NOT "fix" this by gating it on whether a prior answer exists. That
  // question is the ONLY writer of its own answer, so no answer can ever exist,
  // and the gate would ship as permanently dead code that looks like a working
  // conditional.
  const homeId = questionId("use_of_home_hours");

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

  // UNCONDITIONAL, and asked immediately after turnover because it is read off
  // the SAME CIS statements — making the subbie dig them out twice would be the
  // only reason they'd give up here.
  //
  // Asked even though the answer never reduces profit. That is the point: Aaron
  // ruled on 2026-08-13 that the materials figure on a CIS voucher is not proof
  // a cost was incurred, so we must "make it clear we do not use that figure as
  // the cost, so they need to tell us the cost separately". A question we ask
  // and visibly set aside says that far better than a sentence nobody reads,
  // and it gives the second check a declared figure to compare against.
  const materialsId = questionId("cis_materials_declared");
  if (!answered.has(materialsId))
    questions.push({ id: materialsId, kind: "cis_materials_declared" });

  // UNCONDITIONAL for the same reason as turnover: nothing in the pipeline can
  // detect a disposal, so not asking is indistinguishable from "they sold
  // nothing". `groupMoneyOut` classifies money OUT only, so a sale never
  // reaches the categoriser at all — this is the symmetric half of Aaron's cash
  // basis (see config/disposal.ts), and it is on the INCOME side, which is
  // exactly why it is easy to forget.
  //
  // Asked even while DISPOSAL_BOX_SIGNED_OFF is closed: capturing the amount is
  // what makes the gap visible, and a customer who has already answered does
  // not have to be asked again when the box is settled.
  const disposalId = questionId("disposal_proceeds");
  if (!answered.has(disposalId)) {
    questions.push({ id: disposalId, kind: "disposal_proceeds" });
  } else {
    // WHAT they sold, asked only when they sold something. Aaron's exception of
    // 2026-08-21: a car is relieved through box 24.1/25, so its proceeds must not
    // land in box 10 with the tools. A nil disposal skips this entirely — there is
    // nothing to place, and the follow-up would be friction on a settled answer.
    const disposal = byId.get(disposalId);
    if (disposal?.kind === "disposal_proceeds" && disposal.proceedsPence > 0) {
      const assetKindId = questionId("disposal_asset_kind");
      if (!answered.has(assetKindId))
        questions.push({ id: assetKindId, kind: "disposal_asset_kind" });
    }
  }

  // Aaron: for a full-year vehicle, tax/MOT/insurance should appear — their
  // ABSENCE is a question, not a conclusion. Only on actuals, and only for a
  // vehicle the customer has actually rostered.
  //
  // "Evidence of a vehicle" is now the ROSTER ANSWER, not a bank line. It used
  // to be `motorSpend`, which meant the subbie most likely to have unrecorded
  // tax/MOT/insurance — the one whose statements show no motor spend at all —
  // was the one never asked about it. A car bought and run in cash is exactly
  // the case Aaron's point is about, and it was the case the gate excluded.
  //
  // ONE PER ACTUALS VEHICLE, not one per case: two vans on actual costs have two
  // sets of tax/MOT/insurance, and a single case-level question would collect
  // one figure for both — an under-claim that reads as a complete answer. The
  // mileage vehicles of a mixed-method subbie are skipped entirely, since the
  // flat rate already covers their running costs.
  if (roster.length > 0) {
    for (const vehicleId of vehiclesOnMethod(caseMethods, "actuals")) {
      const vehicle = roster.find((v) => v.id === vehicleId);
      if (!vehicle) continue;

      const costsId = questionId("missing_vehicle_costs", vehicleId);
      if (!answered.has(costsId))
        questions.push({ id: costsId, kind: "missing_vehicle_costs", vehicle });

      // ONE private-use share per vehicle, car or van alike: it restricts a
      // car's capital allowance AND apportions this vehicle's missing costs,
      // which were previously claimed at 100%. Aaron required the adjustment on
      // both (2026-08-10).
      const privateUseId = questionId("vehicle_private_use", vehicleId);
      if (!answered.has(privateUseId))
        questions.push({
          id: privateUseId,
          kind: "vehicle_private_use",
          vehicle,
        });

      // CARS ONLY. Under the cash basis a van's purchase is an ordinary expense
      // in the year it is paid, so there is no allowance to compute and no
      // acquisition to ask about. This is the whole reason VehicleKind was
      // split — see method-lock.ts.
      if (vehicle.kind !== "car") continue;

      const acquisitionId = questionId("vehicle_acquisition", vehicleId);
      if (!answered.has(acquisitionId)) {
        questions.push({
          id: acquisitionId,
          kind: "vehicle_acquisition",
          vehicle,
        });
        // The CO2 question below is conditional on this answer, so there is
        // nothing to decide until it arrives.
        continue;
      }

      // CO2 only for a car actually bought this year. Conditional for the same
      // reason use_of_home_months is: with no allowance to compute, the
      // question is friction on one already answered "no".
      const acquisition = byId.get(acquisitionId);
      if (
        acquisition?.kind === "vehicle_acquisition" &&
        acquisition.acquiredInTaxYear
      ) {
        // HOW IT WAS FINANCED, asked BEFORE the CO2 figure. A lease produces no
        // allowance on the car's value at all, and PCP/"not sure" are held for a
        // human (Aaron, 2026-08-18) — so asking a leaseholder to go and read their
        // V5C would be friction on a question that cannot change their figure.
        const financeId = questionId("vehicle_finance_type", vehicleId);
        if (!answered.has(financeId)) {
          questions.push({
            id: financeId,
            kind: "vehicle_finance_type",
            vehicle,
          });
          continue;
        }

        const finance = byId.get(financeId);
        if (finance?.kind !== "vehicle_finance_type") continue;

        // A HELD TYPE GETS ONE MORE QUESTION BEFORE A PERSON IS NEEDED. PCP and
        // "not sure" used to stop dead here and wait for someone to read the
        // agreement. Aaron's own category (b) draws the line at an agreement under
        // which they "will or may become the owner", so asking whether they can keep
        // the car sorts the case into a bucket he has already ruled on — see
        // `resolveFinanceType`. Asked ONLY of the held types, so an outright
        // purchase or a declared lease is never re-litigated.
        let financeType = finance.financeType;
        if (financeTypeAllowsAllowance(financeType) === "review") {
          const ownerOptionId = questionId(
            "vehicle_finance_owner_option",
            vehicleId,
          );
          if (!answered.has(ownerOptionId)) {
            questions.push({
              id: ownerOptionId,
              kind: "vehicle_finance_owner_option",
              vehicle,
            });
            continue;
          }
          const ownerOption = byId.get(ownerOptionId);
          financeType = resolveFinanceType(
            financeType,
            ownerOption?.kind === "vehicle_finance_owner_option"
              ? ownerOption.ownerOption
              : null,
          );
        }

        // Only the finance types that CAN yield an allowance go on to CO2. `review`
        // still stops here — an "unsure" owner-option leaves the case held, and
        // until a person has looked at the agreement we do not know whether a rate
        // will ever be applied, so the CO2 answer would sit unused.
        if (financeTypeAllowsAllowance(financeType) !== "yes") {
          continue;
        }

        const co2Id = questionId("vehicle_co2", vehicleId);
        if (!answered.has(co2Id)) {
          questions.push({ id: co2Id, kind: "vehicle_co2", vehicle });
          // New-and-unused is conditional on the CO2 answer, so there is nothing
          // to decide until it arrives.
          continue;
        }

        // NEW AND UNUSED, only for a ZERO-EMISSION car. Aaron, 2026-08-18: "The
        // 100% allowance is for a qualifying new and unused zero-emission/electric
        // car. A second-hand electric car goes into the main pool at 18%." For
        // anything else the treatment is a writing-down allowance whether the car
        // was new or not, so asking would be friction on an answer that cannot
        // change the figure — the same reasoning that makes CO2 itself conditional.
        const co2Answer = byId.get(co2Id);
        if (
          co2Answer?.kind === "vehicle_co2" &&
          co2Band(co2Answer.co2GramsPerKm) === "zero_emission"
        ) {
          const newAndUnusedId = questionId(
            "vehicle_new_and_unused",
            vehicleId,
          );
          if (!answered.has(newAndUnusedId))
            questions.push({
              id: newAndUnusedId,
              kind: "vehicle_new_and_unused",
              vehicle,
            });
        }
      }
    }
  }

  return questions;
}
