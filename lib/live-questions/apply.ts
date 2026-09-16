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
import { claimsFromResolvedLines } from "@/lib/dispositions/claims";
import {
  type ResolvedLine,
  resolveGroupLines,
} from "@/lib/dispositions/resolve";
import type { Disposition } from "@/lib/dispositions/store";
import { workUsePercentFromAnswer } from "@/lib/dispositions/work-use";
import type { MerchantGroup, Proposal } from "@/lib/expense-categorize/types";
import { dispositionKeys } from "@/lib/expense-form/scope";
import { decidingAnswer, effectiveCategory } from "./effective-category";
import {
  type MethodLock,
  type MotorDisposition,
  methodsFromAnswers,
  motorDisposition,
  type Vehicle,
} from "./method-lock";
import { buildQuestions } from "./questions";
import {
  type Answer,
  asConfirmed,
  type ClaimBasis,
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

/**
 * Reduce `pence` by a private-use percentage. Rounds to whole pence.
 *
 * EXPORTED so `lib/expense-form/build.ts` can show a held card's "possible"
 * amount using the identical arithmetic. A second copy of this rounding would
 * be free to drift, and the two figures it produces sit on the same screen —
 * one as "we could claim £1,488" and one as the claim itself.
 */
export function afterPrivateUse(
  pence: number,
  privateUsePercent: number,
): number {
  return Math.round((pence * (100 - privateUsePercent)) / 100);
}

/**
 * The mileage double-claim guard — a refusal that holds WHETHER OR NOT the
 * question was answered, because `questions.ts` stops asking about motor spend
 * once mileage is locked. Leaving such a group merely unanswered would strand
 * it: never asked, never excluded, invisible in all three buckets.
 *
 * Driven by the EFFECTIVE category (what the claim is filed under), never by
 * the categoriser's proposal: on mileage every motor cost is already inside the
 * mileage claim, so claiming it again is exactly what the method lock exists to
 * prevent — and invisible on the page either way.
 */
function refusalBeforeAsking(
  category: ExpenseCategoryId,
  disposition: MotorDisposition,
): string | null {
  return disposition === "drop" && category === "motor_and_fuel"
    ? "Excluded: mileage was claimed instead."
    : null;
}

/**
 * The use-of-home guard — a refusal that only bites ONCE THE CUSTOMER HAS
 * ANSWERED, and deliberately so.
 *
 * Same double-claim shape as mileage-plus-motor-costs: use of home is claimed
 * from HMRC's hours-banded flat rate against the hours the customer declares
 * (`use_of_home_hours`), so that flat rate ALREADY covers this spend and adding
 * the transaction on top counts it twice. Apportioning household bills is also
 * the one method Aaron explicitly declined — "We don't want to get involved in
 * calculating this."
 *
 * WHY THE QUESTION IS STILL ASKED (do not "optimise" it away in questions.ts).
 * `use_of_home` is one of the nine signed-off categories, so the categoriser can
 * propose it — an energy bill paid from the business account is a realistic
 * proposal. Two things follow. A group never asked about is never seen by the
 * customer and is silently unclaimed, which is the invisible under-claim this
 * whole branch exists to prevent; and the question is their ONLY route to
 * correct a mis-proposed category, since a household-looking merchant that was
 * actually materials is perfectly claimable. The categoriser proposes, the
 * customer decides — removing the question removes the decision.
 *
 * The reason string is customer-readable and specific on purpose: it is shown
 * on screen and lands in the HMRC-enquiry backup pack, so it has to read as an
 * explanation a subbie could follow rather than a generic "not claimed".
 */
function refusalAfterAnswering(category: ExpenseCategoryId): string | null {
  return expenseCategoryById(category)?.needsCustomerHours
    ? "Use of home is worked out from the hours you tell us you work at home, not from individual transactions, so this one isn't added separately."
    : null;
}

/**
 * The amount actually claimed, after any private-use percentage the customer
 * supplied — PLUS the record of how it got there.
 *
 * GATED ON THE EFFECTIVE CATEGORY, not merely on the merchant. The
 * apportionment answer is stored per merchant, so a customer who accepts a
 * phone bill, gives 10% private use, then re-answers the merchant as something
 * that needs no apportionment would otherwise keep having 10% shaved off — a
 * silent under-claim. The mirror of `questions.ts`, which only ASKS for a
 * percentage when the effective category needs one.
 *
 * `basis` IS THE POINT OF RETURNING A PAIR. This is the only place that knows
 * why a claim came out below the group's own payment lines, so it is the only
 * place that can say so; returning the bare number is what left the
 * authorisation screen showing an apportioned header over gross lines with
 * nothing to reconcile them. It is null when neither reduction applied — the
 * claim IS the sum of the lines, and there is nothing to explain.
 *
 * `declaredSpentPence` is the CASH portion (null for every other claim), passed
 * in rather than looked up because only the caller's branch knows it came from a
 * `cash_withdrawal` answer. It DOES combine with apportionment — see the £400
 * withdrawn / £300 declared / 20% private use example on `ClaimBasis` — because
 * a cash declaration and a private-use share answer two different questions.
 *
 * A declared WORK AMOUNT (`group_work_amount`, Rich's "Some" box) is different:
 * it is looked up HERE rather than threaded through `declaredSpentPence`,
 * because unlike cash it must NEVER also apply an apportionment on top — see
 * `hasDeclaredWorkAmount` below.
 */
function claimFrom(
  group: MerchantGroup,
  declaredSpentPence: number | null,
  category: ExpenseCategoryId,
  byId: ReadonlyMap<string, Answer>,
): { claimablePence: number; basis: ClaimBasis | null } {
  const basePence = declaredSpentPence ?? group.totalPence;

  // ⚠️ PRECEDENCE, MADE EXPLICIT AND CHECKED DIRECTLY, not inferred from
  // `declaredSpentPence` being non-null: a cash withdrawal's declared portion
  // legitimately COMBINES with apportionment (both reductions on `ClaimBasis`
  // exist for exactly that case), so gating on `declaredSpentPence` alone would
  // also suppress apportionment for cash — wrong. A declared WORK AMOUNT is the
  // one answer that must never also take an apportionment cut: `claimFrom`
  // would otherwise happily double-reduce a group that has already been cut
  // down to its business portion, and the result reconciles perfectly while
  // under-claiming. The form never renders both controls for one group, but
  // that is a presentation fact, not a guarantee this function could otherwise
  // rely on.
  const hasDeclaredWorkAmount =
    byId.get(questionId("group_work_amount", group.merchantKey))?.kind ===
    "group_work_amount";
  const apportion =
    !hasDeclaredWorkAmount &&
    expenseCategoryById(category)?.needsCustomerApportionment
      ? byId.get(questionId("apportionment", group.merchantKey))
      : undefined;
  const privateUsePercent =
    apportion?.kind === "apportionment" ? apportion.privateUsePercent : null;

  return {
    claimablePence:
      privateUsePercent === null
        ? basePence
        : afterPrivateUse(basePence, privateUsePercent),
    // Both reductions absent means the header will equal the lines, so a basis
    // would be a note explaining a difference that isn't there.
    basis:
      declaredSpentPence === null && privateUsePercent === null
        ? null
        : {
            // The GROUP total, never `basePence` — the customer sums the lines,
            // and on a cash claim `basePence` is already the reduced figure.
            grossPence: group.totalPence,
            declaredSpentPence,
            privateUsePercent,
          },
  };
}

/**
 * The work part the customer declared for an ordinary group, or null.
 *
 * Reuses `claimFrom`'s existing `declaredSpentPence` parameter — the same one
 * cash withdrawals use — so a partial group is reduced by exactly the same
 * arithmetic as every other claim. Null means ABSENT, which claims the whole
 * group: the customer said "all for work" and gave no reduction.
 */
function declaredWorkPence(
  group: MerchantGroup,
  byId: ReadonlyMap<string, Answer>,
): number | null {
  const answer = byId.get(questionId("group_work_amount", group.merchantKey));
  return answer?.kind === "group_work_amount" ? answer.workPence : null;
}

/**
 * Has this lead decided EVERY line of this group?
 *
 * ⚠️ ALL, NOT ANY, AND THE DIFFERENCE IS A SILENT UNDER-CLAIM. The disposition
 * path is all-or-nothing about a group but decidedness is not: a later statement
 * can add a line to a merchant the subbie already answered, leaving the old keys
 * decided and the new one not. `claimsFromResolvedLines` DROPS an undecided line
 * (correctly — it has no row, so nobody has accepted it), so an "any" gate would
 * route such a group down the disposition path and make that new spend vanish
 * from the claim, where the group path would have claimed it. Nothing errors and
 * nothing on screen says so; the subbie simply gets less back. Caller-side
 * `splitByScope` staleness would usually strip the group answer first, but
 * `applyAnswers` does not enforce that and `POST /api/dashboard/answers`
 * deliberately does not filter, so it cannot be relied on here.
 *
 * ⚠️ KEYED ON THE GROUP'S OWN LINE KEYS, never on `merchantKey` alone — which
 * "all" now gives for free: after a re-parse reshapes a group none of the stored
 * keys survive, so the group is not fully decided and falls back to the
 * group-keyed path rather than emitting no cluster at all.
 *
 * ⛔⛔ THE FALL-BACK ITSELF OVER-CLAIMS, AND ONE PRECONDITION IS ALL THAT MAKES
 * IT SAFE. Falling back ignores the decided lines entirely — INCLUDING a line the
 * customer marked "not for the business" — and claims the WHOLE group under the
 * group's answer. So a group holding one line excluded by the customer plus one
 * line nobody has decided yet CLAIMS THE EXCLUDED SPEND. That is an over-claim,
 * the same direction the work-share guard below exists to prevent, and saying
 * only that it "matches today's behaviour" answers a different question than the
 * one that matters.
 *
 * ⛔ THE SAFETY CONDITION, WHICH IS NOT PERMANENT: it is safe today ONLY because
 * every disposition row currently mirrors its group answer. The sole writer is
 * the group-level fan-out (`workUsePercentFromAnswer`), so no line can disagree
 * with its siblings and "ignore the lines, claim the group" cannot differ from
 * what the lines said. THE MOMENT A PER-LINE EXCLUSION WRITER EXISTS — a ledger
 * control letting a subbie mark ONE payment as not for the business — this
 * fall-back silently re-claims that payment whenever any sibling line is
 * undecided. Whoever builds that control owns this: either the gate loosens to
 * "any decided" with the undecided remainder surfaced as OUTSTANDING (which
 * `buildQuestions` cannot do until it learns about dispositions), or this
 * function must stop ignoring a decided exclusion. Do not treat the present
 * safety as a property of this code; it is a property of there being only one
 * writer.
 *
 * The `size === 0` short-circuit is not only an optimisation: it is what makes
 * "a lead with no dispositions is byte-identical to today" true by inspection
 * rather than by argument.
 */
function everyLineDecided(
  group: MerchantGroup,
  dispositions: ReadonlyMap<string, Disposition>,
): boolean {
  if (dispositions.size === 0) return false;
  // An empty group has no line anyone could have decided; `every` would return
  // true for it and route a line-less group into a claim of nothing.
  if (group.lines.length === 0) return false;
  return dispositionKeys(group.lines).every((key) => dispositions.has(key));
}

/**
 * The work-use share the GROUP-LEVEL answers imply for this claim, or null when
 * none of them would have reduced it.
 *
 * ⛔ THIS IS AN OVER-CLAIM GUARD, and it is the priority one. The disposition
 * path bypasses `declaredWorkPence` and `claimFrom` entirely, so a
 * `group_work_amount` ("some of it was for work") or an `apportionment` (a
 * private-use share) reaches the claim ONLY through the `work_use_percent` the
 * write side stamped on each row. If that fan-out was missing, partial, or
 * predates the dispositions feature, every line still says 100% work and the
 * disposition path claims the FULL group total where the group path would have
 * cut it down. Every figure is real, the arithmetic reconciles, and the return
 * is wrong in the direction HMRC cares about.
 *
 * ⚠️ PRECEDENCE MIRRORS `claimFrom` EXACTLY — a declared work amount wins, and
 * an apportionment counts only where the effective category actually needs one.
 * Reading them in the other order, or ignoring `needsCustomerApportionment`,
 * would make this guard refuse the disposition path for groups the group path
 * would not have reduced at all.
 *
 * ⚠️ THE CONVERSION IS `workUsePercentFromAnswer`, the SAME function the write
 * side used to fill the column — never a second inversion written out here. That
 * one is where the private-vs-work trap lives (`apportionment` stores PRIVATE
 * use), and two copies of it are how the read side comes to disagree with the
 * rows it is reading.
 */
function groupWorkSharePercent(
  group: MerchantGroup,
  category: ExpenseCategoryId,
  byId: ReadonlyMap<string, Answer>,
): number | null {
  const workAmount = byId.get(
    questionId("group_work_amount", group.merchantKey),
  );
  if (workAmount?.kind === "group_work_amount") {
    return workUsePercentFromAnswer(workAmount, group.totalPence);
  }
  if (!expenseCategoryById(category)?.needsCustomerApportionment) return null;
  const apportion = byId.get(questionId("apportionment", group.merchantKey));
  return apportion?.kind === "apportionment"
    ? workUsePercentFromAnswer(apportion, group.totalPence)
    : null;
}

/**
 * Do the stored per-line shares actually carry the group-level reduction?
 *
 * Lines the customer excluded (`category === null`) are skipped: they claim
 * nothing, so there is no share for them to honour. Every other line must carry
 * the group's own share exactly — anything else means the fan-out did not run,
 * ran against a different answer, or ran before the answer existed, and the only
 * safe response is to fall back to the group path rather than claim a share
 * nobody recorded.
 *
 * ⛔ THIS FALL-BACK DISCARDS PER-LINE CATEGORY CORRECTIONS TOO, AND IT
 * OVER-CLAIMS BY THE SAME ROUTE AS `everyLineDecided`'s. Returning false sends
 * the whole group down the group path, so a line the customer re-categorised is
 * claimed under the group's category instead, and a line the customer marked
 * "not for the business" is claimed at all. The share it protects is the bigger
 * exposure (a missing reduction is the full group total), so the trade is right
 * — but it is a trade, not a free refusal.
 *
 * ⛔ SAME SAFETY CONDITION as `everyLineDecided`: harmless today only because the
 * group fan-out is the sole writer, so no line carries a category or an exclusion
 * its group does not. A per-line control makes both fall-backs lossy in the
 * over-claiming direction on the day it ships.
 *
 * Every line is decided by the time this is called (`everyLineDecided` gates
 * it), so `decided` is not re-checked here.
 */
function dispositionsHonorGroupShare(
  lines: readonly ResolvedLine[],
  expected: number | null,
): boolean {
  if (expected === null) return true;
  return lines.every(
    (line) => line.category === null || line.workUsePercent === expected,
  );
}

// PROPOSAL-DERIVED ANSWERS ONLY — see the file-level comment above for why
// use_of_home_hours, motor_method and missing_vehicle_costs are deliberately
// absent from this function rather than forgotten.
/**
 * `locks` and `knownVehicles` are needed ONLY to build the outstanding question
 * set — the locks tell the method screen it has no choice left to offer, and the
 * known vehicles populate the roster screen. Neither decides a claim: what is
 * claimed comes from this lead's answers, via `caseMethods` below.
 *
 * `dispositions` is this lead's PER-LINE decisions, keyed by `dispositionKeys`
 * — empty for every lead that has never been through the ledger, which is what
 * keeps today's output byte-identical for them. It is appended last and
 * defaulted so every existing call site compiles unchanged. See
 * `hasDecidedLine` below for exactly when it is read, and the branch at the
 * foot of the proposed-outcome path for what it is allowed to decide.
 */
export function applyAnswers(
  proposals: readonly Proposal[],
  answers: readonly Answer[],
  locks: readonly MethodLock[] = [],
  knownVehicles: readonly Vehicle[] = [],
  dispositions: ReadonlyMap<string, Disposition> = new Map(),
): AppliedAnswers {
  const byId = new Map(answers.map((a) => [a.questionId, a]));
  const confirmed: ConfirmedClaim[] = [];
  const excluded: ExcludedGroup[] = [];

  // THIS YEAR'S per-vehicle methods, from this lead's own `motor_method`
  // answers — never from the locks. A van sold two years ago keeps its lock
  // forever (locks are permanent evidence) but cannot own this year's fuel;
  // `methodsFromAnswers` documents the split. Restricted to the roster for the
  // mirror reason: a stale answer for a vehicle since removed must not vote
  // either. questions.ts derives the identical set, which is what stops the two
  // from drifting.
  const rosterAnswer = byId.get(questionId("vehicle_roster"));
  const roster: readonly Vehicle[] =
    rosterAnswer?.kind === "vehicle_roster" ? rosterAnswer.vehicles : [];
  const caseMethods = methodsFromAnswers(answers).filter((m) =>
    roster.some((v) => v.id === m.vehicleId),
  );

  /**
   * What happens to one motor merchant group. THE SAME EXPRESSION questions.ts
   * asks from — a claim applied under one rule and asked about under another is
   * the exact failure `effectiveCategory` exists to prevent, and here it would
   * move money rather than merely a screen.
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

  /**
   * The tail EVERY RESCUE SHARES: a group we proposed to leave out, which the
   * customer has put back into a real category. Two kinds of answer reach it —
   * `personal_spend` (they say our "private spending" reading was wrong) and
   * `deny_list_correction` (they say the deny list's substring match was wrong).
   *
   * ONE code path for both, deliberately. The guards below are the reason: a
   * second copy would be free to drift past the mileage disposition or the
   * use-of-home refusal, which is precisely the defect `effective-category.ts`'s
   * module doc records — guarding in one place and claiming in another. A
   * rescued group is an ORDINARY claim from here on and must meet every check
   * an accepted proposal meets.
   *
   * Pushes into `confirmed` or `excluded`, or into NEITHER when the group is
   * still outstanding (unattributed motor spend on a mixed-method case).
   */
  const claimRescuedGroup = (
    proposal: Proposal,
    category: ExpenseCategoryId,
    answer: Answer,
  ): void => {
    const { group } = proposal;

    const disposition =
      category === "motor_and_fuel"
        ? dispositionFor(group.merchantKey)
        : "claim";
    if (disposition === "unattributed") return;

    // BOTH refusals apply: this helper only ever runs once an answer exists, so
    // there is no before/after distinction to make on it.
    const refusal =
      refusalBeforeAsking(category, disposition) ??
      refusalAfterAnswering(category);
    if (refusal) {
      excluded.push({ group, reason: refusal });
      return;
    }

    // No declared portion on this path — a rescued merchant claims the whole
    // group total, same as a confirmed proposed-category group; the only
    // reduction available is apportionment.
    const { claimablePence, basis } = claimFrom(group, null, category, byId);

    confirmed.push({
      proposal: asConfirmed(proposal, answer),
      category,
      claimablePence,
      // Not "document", though a bank line exists. The CLASSIFICATION rests
      // entirely on the customer contradicting our reading of the merchant,
      // which is more of an assertion than place_unknown, not less — and the
      // backup pack and the second check both key off this field.
      evidence: "customer_assertion",
      basis,
    });
  };

  for (const proposal of proposals) {
    const { group, outcome } = proposal;

    if (outcome.kind === "never_allowable") {
      // The deny list's RULE is regulated content the customer does not
      // overrule; its MATCH is a substring test against a bank narrative, and
      // that they can correct — "payment on account" is builders'-merchant
      // wording as well as HMRC's.
      //
      // The CORRECTION is never asked: there is no `deny_list_correction`
      // member of the `Question` union, and an unanswered deny-list group
      // produces zero questions. ⚠️ But the group's own FOLLOW-UPS are asked
      // once it has been rescued — questions.ts does NOT skip this outcome
      // outright, and reading this comment as though it did is what put the
      // full group total on box 20 with the private share never asked for (spec
      // §4.3, narrowed 10 Sep 2026). `claimRescuedGroup` below depends on that:
      // its `unattributed` early return is only safe because questions.ts is
      // asking which vehicle, and `claimFrom` can only apply a private-use
      // share that questions.ts asked for.
      const answer = decidingAnswer(proposal, byId);
      const correction =
        answer?.kind === "deny_list_correction" ? answer : undefined;
      const category = correction
        ? effectiveCategory(outcome, correction)
        : null;
      if (!correction || category === null) {
        // The deny list's own words, kept verbatim: `matched` is the phrase that
        // triggered it, and the card shows the customer the same phrase so their
        // correction is informed rather than a guess at what we objected to.
        // Also the UNCORRECTED path — an absent correction excludes rather than
        // leaving the group outstanding, because nothing is asking about it.
        excluded.push({
          group,
          reason: `Never allowable (${outcome.matched}).`,
        });
        continue;
      }

      claimRescuedGroup(proposal, category, correction);
      continue;
    }

    if (outcome.kind === "personal") {
      const answer = decidingAnswer(proposal, byId);
      if (!answer) continue; // outstanding, not excluded
      if (answer.kind !== "personal_spend") continue;

      const category = effectiveCategory(outcome, answer);
      if (category === null) {
        // Attributed to the CUSTOMER, not asserted by us. We proposed the
        // exclusion; they confirmed it. The reason string is shown on screen and
        // lands in the HMRC-enquiry backup pack, so it has to read as an
        // explanation a subbie could follow.
        excluded.push({
          group,
          reason: "You told us this was personal spending.",
        });
        continue;
      }

      claimRescuedGroup(proposal, category, answer);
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

      // A motor cost on a mixed-method case whose vehicle nobody has named is
      // OUTSTANDING — neither claimed nor excluded. questions.ts is asking for
      // it; excluding it here would answer a question the customer is still
      // being asked, and claiming it would claim spend that may sit under a
      // mileage van.
      const disposition =
        category === "motor_and_fuel"
          ? dispositionFor(group.merchantKey)
          : "claim";
      if (disposition === "unattributed") continue;

      // BOTH refusals apply here: this branch only ever runs once an answer
      // exists, so there is no before/after distinction to make on it.
      const refusal =
        refusalBeforeAsking(category, disposition) ??
        refusalAfterAnswering(category);
      if (refusal) {
        excluded.push({ group, reason: refusal });
        continue;
      }

      // Cash: only the part the customer says was business — which is also what
      // the basis records, so the screen can say why the claim sits below the
      // withdrawal. An unplaceable merchant: the whole group (null), since they
      // told us what the merchant was.
      const declaredSpentPence =
        answer.kind === "cash_withdrawal" ? answer.spentPence : null;

      const { claimablePence, basis } = claimFrom(
        group,
        declaredSpentPence,
        category,
        byId,
      );

      confirmed.push({
        proposal: asConfirmed(proposal, answer),
        category,
        claimablePence,
        // Neither sub-kind has a document behind it. For cash the statement
        // says CASH; for an unknown merchant the statement said nothing we
        // could place. Both are the customer's own assertion.
        evidence: "customer_assertion",
        basis,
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
    // left outstanding forever. The use-of-home refusal deliberately does NOT
    // run here — questions.ts still asks about those, so excluding one before
    // it has been answered would make it both excluded and outstanding.
    const disposition =
      category === "motor_and_fuel"
        ? dispositionFor(group.merchantKey)
        : "claim";
    // Unattributed motor spend stays outstanding — see the same guard in the
    // unplaceable branch above.
    if (disposition === "unattributed") continue;

    if (category !== null) {
      const refusal = refusalBeforeAsking(category, disposition);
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

    // Now that the customer has answered, the refusals that needed their answer
    // apply. Placed AFTER the accept check so the group was genuinely asked
    // about first — and after the category override, so re-categorising a
    // household-looking merchant to something claimable still claims normally.
    const answeredRefusal = refusalAfterAnswering(category);
    if (answeredRefusal) {
      excluded.push({ group, reason: answeredRefusal });
      continue;
    }

    // ── The per-line disposition path ────────────────────────────────────────
    // ⛔ ITS POSITION IS THE GUARD. It sits at the FOOT of the surviving-group
    // path, so every case-level refusal above has already run: the mileage
    // method lock (`refusalBeforeAsking`), the unattributed-motor hold, the
    // customer's own decline, and the use-of-home flat rate
    // (`refusalAfterAnswering`). A group excluded or held for any of those has
    // already `continue`d and never reaches here, dispositions or not.
    //
    // ⛔ WHY THAT MATTERS. Task 6's write-side fan-out stamps a disposition's
    // `exclusionReason` from the group ANSWER's own kind alone — it can see
    // neither the vehicle roster nor the method lock — so a merchant group this
    // function EXCLUDES can legitimately carry dispositions with a real
    // category and a null `exclusionReason`. Branching before the guards would
    // claim actual fuel costs on top of a mileage-rate claim for the same van: a
    // wrong return in which every figure is real and the arithmetic reconciles.
    //
    // THE LINES DECIDE CATEGORY AND WORK SHARE, AND NOTHING ELSE.
    //
    // TWO ENTRY CONDITIONS, one against each error direction. `everyLineDecided`
    // stops the path UNDER-claiming a line nobody has decided yet;
    // `dispositionsHonorGroupShare` stops it OVER-claiming a group whose stored
    // shares do not carry the reduction the group-level answer already recorded.
    // Either failing falls through to the untouched group path below.
    const lines = everyLineDecided(group, dispositions)
      ? resolveGroupLines(group, proposal, dispositions)
      : null;
    if (
      lines !== null &&
      dispositionsHonorGroupShare(
        lines,
        groupWorkSharePercent(group, category, byId),
      )
    ) {
      // One entry per DISTINCT reason. Two refused clusters sharing a reason are
      // one fact about the group, and `AuthorizationSummary` renders this list
      // verbatim, so pushing twice would show the customer the same sentence
      // twice.
      const refusals = new Set<string>();
      for (const claim of claimsFromResolvedLines(
        group,
        proposal,
        answer,
        lines,
      )) {
        // ⚠️ RE-RUN AGAINST THE CLUSTER'S OWN CATEGORY, not the group's. A line
        // corrected INTO motor spend (or into use of home) inside an otherwise
        // materials group passes every guard above — the group's effective
        // category is materials — and would land the same double claim by the
        // other door. Every case-level exclusion still applies on top of
        // whatever the lines say.
        const clusterDisposition =
          claim.category === "motor_and_fuel"
            ? dispositionFor(group.merchantKey)
            : "claim";
        // Unattributed motor spend is OUTSTANDING, never excluded — the same
        // reading the group path takes two guards up. Excluding it would assert
        // "mileage already claimed this", which may simply be false: the vehicle
        // it belongs to might be the one on actual costs.
        //
        // ⛔ BUT THE GROUP PATH'S SAFETY NET DOES NOT EXTEND HERE, AND THE
        // DIFFERENCE IS NOT OBVIOUS. There, questions.ts is asking which vehicle
        // the spend was for, so "neither bucket" means "we are still asking".
        // Here the group's own category is what `buildQuestions` reads
        // (questions.ts:397 computes `motorDisposed` from it, exactly as this
        // function does), so a line re-categorised INTO motor spend inside a
        // non-motor group is asked about by nobody: not claimed, not excluded,
        // not outstanding. Unreachable while the group fan-out is the only
        // writer of dispositions — a line cannot carry a category its group does
        // not — and a real silent drop the day a per-line category control
        // ships. `buildQuestions` must learn about dispositions before then;
        // pinned by the `leaves an UNATTRIBUTED motor line outstanding` test,
        // which asserts the ABSENCE of the question on purpose.
        if (clusterDisposition === "unattributed") continue;
        const refusal =
          refusalBeforeAsking(claim.category, clusterDisposition) ??
          refusalAfterAnswering(claim.category);
        if (refusal) {
          // ⚠️ RECORDED, NOT DROPPED — and `cardStatusFor` does NOT hide the
          // group's surviving claims because of it. Its order is outstanding >
          // claims > reviewReasons > excluded (lib/expense-form/status.ts:123,
          // 135, 144, 153), so the `excluded` filter is reached only when the
          // card has NO claims: a partly-refused group still returns
          // `ready_for_draft` with the surviving sum. What recording it buys is
          // the fully-refused case, which otherwise fell through to
          // `needs_answer` with an EMPTY `outstandingQuestionIds` — a card
          // asking for an answer to a question `buildQuestions` will never ask
          // again (it stops asking about motor spend once mileage is locked) —
          // and it puts the exclusion in the HMRC-enquiry backup pack, where a
          // silently dropped line appears nowhere at all.
          refusals.add(refusal);
          continue;
        }
        confirmed.push(claim);
      }
      for (const reason of refusals) excluded.push({ group, reason });
      continue;
    }

    // The declared work part of a partly-personal group ("Some" of it was for
    // work), or null when absent — which claims the whole group total, not
    // zero. Apportionment remains the only OTHER reduction available, and
    // `claimFrom`'s own precedence stops the two ever stacking.
    const { claimablePence, basis } = claimFrom(
      group,
      declaredWorkPence(group, byId),
      category,
      byId,
    );

    confirmed.push({
      proposal: asConfirmed(proposal, answer),
      category,
      claimablePence,
      evidence: "document",
      basis,
    });
  }

  return {
    confirmed,
    excluded,
    outstanding: buildQuestions(proposals, answers, locks, knownVehicles),
  };
}
