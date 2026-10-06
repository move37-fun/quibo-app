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
  categoryAfterMerchantCorrection,
  type ResolvedLine,
  reconciledWorkUsePercent,
  resolveGroupLines,
} from "@/lib/dispositions/resolve";
import type { Disposition } from "@/lib/dispositions/store";
import { workUsePercentFromAnswer } from "@/lib/dispositions/work-use";
import type { MerchantGroup, Proposal } from "@/lib/expense-categorize/types";
import {
  isDefaultSelectedPayment,
  requiresPaymentSelection,
} from "@/lib/expense-form/payment-selection";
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
  /**
   * The merchant groups for which a PER-LINE decision would actually be read.
   *
   * ⛔ THE ONE SOURCE FOR BOTH ENDS OF THE LEDGER'S EDIT CONTROL, and the reason
   * it is produced here rather than derived from a `Proposal`. Whether this
   * function reaches its disposition path is a fact about CASE STATE, not about
   * the proposal's outcome kind: an unattributed motor group, a mileage-lock
   * refusal, a declined group and a use-of-home refusal all sit inside the
   * `proposed` branch and all `continue` before the lines are ever consulted.
   * A predicate over the proposal alone matches the BRANCH and not the STATE, so
   * it offered a control on four kinds of group whose rows nothing reads. This
   * set is built at the exact points the guards fall through, so it cannot
   * disagree with them.
   *
   * ⚠️ REFUSED IS NOT THE SAME AS OUTSTANDING, and only the first is excluded
   * here. A group that is merely still being asked about (unanswered, or motor
   * spend whose vehicle has not been named) IS in this set: its row is read the
   * moment that question is answered, and until then `caseFigureFrom` shows no
   * figure at all, so nothing on screen can appear not to move. A group this
   * function EXCLUDES is the opposite case — the case can be otherwise complete,
   * a figure is on screen, and a per-line edit would change the row and not the
   * total. That is the failure the ledger must decline rather than perform.
   *
   * Rescued groups are included once their category answer makes their
   * individual payment choices actionable.
   */
  lineEditableMerchantKeys: ReadonlySet<string>;
  /**
   * For each line-editable group, the work-use share its GROUP-LEVEL answers
   * imply — a `group_work_amount` or an `apportionment`. Absent means no
   * group-level answer would have reduced that group's claim at all.
   *
   * ⛔ WHAT THE LEDGER SEEDS ITS "CHANGE THIS" CONTROL FROM, and it is produced
   * here for the same reason `lineEditableMerchantKeys` is: the share depends on
   * the case's own answers, which a `Proposal` cannot see. Before it existed the
   * ledger showed an undecided line as 100% work while `reconcileGroupLines`
   * claimed it at the group's share, so pressing Save without changing anything
   * posted that invented 100 back as a `"line"` row — which is deliberately
   * EXEMPT from the cap. Six £100 payments under a 40%-private apportionment
   * became a £400 claim against the group path's £360.
   *
   * ⚠️ FILLED AT THE SAME CALL AS `lineEditableMerchantKeys`, never separately:
   * a group the ledger may offer a control for is exactly a group whose seed
   * value has to be right, so the two facts are recorded by one function
   * (`noteLineEditable`) rather than by two statements that could come apart.
   */
  groupWorkShareByMerchantKey: ReadonlyMap<string, number>;
  /** Merchant corrections used by both the claim and the visible ledger. */
  correctedCategoryByMerchantKey?: ReadonlyMap<string, ExpenseCategoryId>;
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
  categoryChanged = false,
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
    !categoryChanged &&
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
  category: ExpenseCategoryId,
  byId: ReadonlyMap<string, Answer>,
  categoryChanged = false,
): number | null {
  // A previous category's fixed work amount cannot replace the percentage or
  // payment ticks required after a merchant is moved to Phone, Van, or Travel.
  if (
    categoryChanged &&
    (requiresPaymentSelection(category) ||
      expenseCategoryById(category)?.needsCustomerApportionment)
  )
    return null;
  const answer = byId.get(questionId("group_work_amount", group.merchantKey));
  return answer?.kind === "group_work_amount" ? answer.workPence : null;
}

/**
 * Has this lead decided ANY line of this group?
 *
 * ⚠️ THIS USED TO BE `everyLineDecided`, AND THE LOOSENING IS THE WHOLE POINT OF
 * TASK 10A. The old gate sent a part-decided group down the untouched group path,
 * which ignores the lines entirely — INCLUDING a line the customer marked "not
 * for the business" — and claims the WHOLE group total under the group's answer.
 * A group holding one excluded line beside one line nobody has decided yet
 * therefore CLAIMED THE EXCLUDED SPEND. That was unreachable only because the
 * group-level fan-out was the sole writer of dispositions, so no line could
 * disagree with its siblings; the per-line "not for the business" control breaks
 * that, which is why this had to change before it ships.
 *
 * ⚠️ THE UNDER-CLAIM THE OLD GATE WAS PROTECTING AGAINST IS STILL CLOSED, just
 * somewhere else. `claimsFromResolvedLines` DROPS an undecided line (correctly —
 * it has no row, so nobody has accepted it), so loosening this gate on its own
 * would make a newly uploaded fourth payment vanish from a merchant the subbie
 * already answered. `reconcileGroupLines` below is what stops that: an undecided
 * line INHERITS the group's own answer instead of being dropped, so both error
 * directions are handled by the same pass and neither needs an all-or-nothing
 * refusal any more.
 *
 * ⚠️ KEYED ON THE GROUP'S OWN LINE KEYS, never on `merchantKey` alone: after a
 * re-parse reshapes a group none of the stored keys survive, so no line is
 * decided, and the group takes the untouched group path rather than emitting no
 * cluster at all.
 *
 * The `size === 0` short-circuit is not only an optimisation: it is what makes
 * "a lead with no dispositions is byte-identical to today" true by inspection
 * rather than by argument. An empty group needs no separate guard — `some` over
 * no keys is already false.
 */
/**
 * Has the customer said this group is not a business cost?
 *
 * ⛔ ONE DEFINITION, READ BY TWO SITES, AND THAT IS WHY IT IS A FUNCTION. The
 * decline is enforced further down the `proposed` branch as an `excluded` push;
 * the unattributed-motor HOLD sits ABOVE that push and has to consult the same
 * fact to decide whether the group is line-editable. Spelling the test out
 * twice would let the hold go on offering a per-line control after the decline
 * had changed shape, which is the exact class of drift this whole set exists to
 * prevent.
 *
 * `undefined` (no answer at all) is NOT a decline — it is outstanding.
 */
function declinedByCustomer(answer: Answer | undefined): boolean {
  return (
    (answer?.kind === "confirm_batch" || answer?.kind === "confirm_group") &&
    !answer.accepted
  );
}

function anyLineDecided(
  group: MerchantGroup,
  dispositions: ReadonlyMap<string, Disposition>,
): boolean {
  if (dispositions.size === 0) return false;
  return dispositionKeys(group.lines).some((key) => dispositions.has(key));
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
 * is wrong in the direction HMRC cares about. This value is what
 * `reconcileGroupLines` caps each line against, and what it fills an undecided
 * line in with.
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
  categoryChanged = false,
): number | null {
  const confirmation =
    byId.get(questionId("confirm_batch", group.merchantKey)) ??
    byId.get(questionId("confirm_group", group.merchantKey));
  if (
    (confirmation?.kind === "confirm_batch" ||
      confirmation?.kind === "confirm_group") &&
    confirmation.selectedLineKeys !== undefined &&
    category !== "motor_and_fuel" &&
    category !== "travel_and_subsistence" &&
    category !== "phone_and_internet"
  )
    return null;
  if (category === "motor_and_fuel") {
    const roster = byId.get(questionId("vehicle_roster"));
    if (roster?.kind === "vehicle_roster" && roster.vehicles.length === 1) {
      const van = roster.vehicles[0];
      if (van.kind === "van") {
        const use = byId.get(questionId("vehicle_private_use", van.id));
        if (use?.kind === "vehicle_private_use") {
          return 100 - use.privateUsePercent;
        }
      }
    }
  }
  const workAmount = byId.get(
    questionId("group_work_amount", group.merchantKey),
  );
  if (
    workAmount?.kind === "group_work_amount" &&
    (!categoryChanged ||
      (!requiresPaymentSelection(category) &&
        !expenseCategoryById(category)?.needsCustomerApportionment))
  ) {
    return workUsePercentFromAnswer(workAmount, group.totalPence);
  }
  if (!expenseCategoryById(category)?.needsCustomerApportionment) return null;
  const apportion = byId.get(questionId("apportionment", group.merchantKey));
  return apportion?.kind === "apportionment"
    ? workUsePercentFromAnswer(apportion, group.totalPence)
    : null;
}

/**
 * Make a group's resolved lines safe to claim from, in BOTH error directions,
 * without ever discarding what the customer decided per line.
 *
 * ⚠️ THIS REPLACES TWO ALL-OR-NOTHING FALL-BACKS (`everyLineDecided`'s and the
 * old `dispositionsHonorGroupShare`'s), and replacing them is the point of Task
 * 10A. Both used to answer a per-line problem by throwing the lines away and
 * claiming the whole group under its group-level answer — which silently
 * re-claimed a line the customer had excluded and silently re-filed a line they
 * had re-categorised. Both losses were in the OVER-claiming direction, and both
 * were unreachable only while the group fan-out was the sole writer of
 * dispositions. Two narrower rules do the same protecting without the loss:
 *
 * 1. AN UNDECIDED LINE INHERITS THE GROUP'S ANSWER rather than being dropped.
 *    `claimsFromResolvedLines` drops a line with no disposition row, so a later
 *    statement adding a fourth payment to a merchant the subbie already answered
 *    would otherwise make that spend vanish from the claim with nothing on screen
 *    to say so — a pure under-claim. Inheriting keeps exactly what the group path
 *    would have claimed for it, which is what the customer's group-level answer
 *    actually said.
 *
 * 2. A STALE `"bulk"` LINE'S WORK SHARE IS CAPPED AT THE GROUP'S OWN SHARE. The
 *    disposition path bypasses `claimFrom`, so a `group_work_amount` ("some of it
 *    was for work") or an `apportionment` (a private-use share) reaches the claim
 *    ONLY through the `work_use_percent` the write side stamped on each row. If
 *    that fan-out was missing, partial, or predates the dispositions feature,
 *    every line still says 100% work and the lines would claim the FULL group
 *    total where the group path would have cut it down. Every figure is real, the
 *    arithmetic reconciles, and the return is wrong in the direction HMRC cares
 *    about. Capping refuses that without touching a line's CATEGORY, so a
 *    legitimate correction survives a stale share.
 *
 * ⛔ THE CAP IS GATED ON `source`, AND WITHOUT THAT GATE IT DISCARDS DELIBERATE
 * CORRECTIONS. The cap exists for ONE fact pattern: a row the whole-group fan-out
 * wrote, or failed to rewrite, so that it no longer reflects the group answer the
 * customer has since given. Every such row carries `decidedBy: "bulk"`, because
 * the fan-out is a whole-group gesture and has no other value to write. A
 * `"line"` row is the opposite thing entirely: a subbie standing in the ledger
 * saying "this ONE payment was 90% for work" when the group answer said 70.
 * Capping that to 70 is a silent UNDER-claim, and it is exactly the loss this
 * function exists to prevent, arriving from the other side. Not producible while
 * per-line writers only set categories and exclusions; a per-line SHARE control
 * makes it ordinary, so the gate ships with the cap rather than after it.
 *
 * ⚠️ AND IT IS NOT A HOLE IN THE OVER-CLAIM GUARD. The guard is against a share
 * NOBODY recorded. A `"line"` row is a share somebody recorded, deliberately,
 * about that one payment, and later than the group answer it departs from — the
 * same reasoning that already lets the rows' own reduced share govern when no
 * group-level answer survives at all.
 *
 * ⚠️ A CAP, NOT AN OVERWRITE, AND THE ASYMMETRY IS DELIBERATE. A row BELOW the
 * group's share is a narrower statement than the group answer, and honouring the
 * narrower one is the direction that cannot put spend on a return the customer
 * did not put there. A row ABOVE it is the stale-fan-out case, and it is the only
 * one that moves.
 *
 * `expected` is null when no group-level answer would have reduced the claim at
 * all, in which case there is nothing to cap against and the rows govern alone.
 *
 * Lines the customer excluded (`category === null`) pass through untouched: they
 * claim nothing, so their share is never read.
 */
function reconcileGroupLines(
  lines: readonly ResolvedLine[],
  groupCategory: ExpenseCategoryId,
  proposedCategory: ExpenseCategoryId | null,
  expected: number | null,
  financeProvider: string | null,
): readonly ResolvedLine[] {
  return lines.map((resolved) => {
    const correctedCategory = categoryAfterMerchantCorrection(
      resolved.category,
      proposedCategory,
      groupCategory,
    );
    const line =
      correctedCategory === resolved.category
        ? resolved
        : { ...resolved, category: correctedCategory };
    if (requiresPaymentSelection(groupCategory)) {
      if (line.source !== "line") {
        if (
          !isDefaultSelectedPayment(
            groupCategory,
            line.line.description,
            financeProvider,
          )
        ) {
          return { ...line, category: null, decided: false };
        }
        return {
          ...line,
          category: groupCategory,
          workUsePercent: expected ?? 100,
          decided: true,
        };
      }
      // The van's work-use share applies to every selected van payment.
      if (
        groupCategory === "motor_and_fuel" &&
        line.category === "motor_and_fuel" &&
        expected !== null
      ) {
        return {
          ...line,
          workUsePercent: expected,
        };
      }
      return groupCategory === "travel_and_subsistence" &&
        line.category !== null
        ? { ...line, workUsePercent: 100 }
        : line;
    }
    // ⛔ THE SHARE ITSELF COMES FROM `reconciledWorkUsePercent`
    // (lib/dispositions/resolve.ts), NOT FROM ARITHMETIC WRITTEN OUT HERE. The
    // ledger has to seed a row's controls with the share the claim will
    // actually use, and while the two were computed separately they
    // disagreed: the screen showed an undecided line as 100% while this
    // function claimed it at the group's own share, so a Save that changed
    // nothing posted the invented 100 back as a cap-exempt `"line"` row. One
    // function is what stops the display and the claim drifting again.
    const workUsePercent = reconciledWorkUsePercent(
      line.source,
      line.workUsePercent,
      expected,
    );
    if (!line.decided) {
      // `decided`/`source` are synthesized here and never persisted — this array
      // goes straight to `claimsFromResolvedLines` and nowhere near the ledger,
      // whose own `resolveGroupLines` call still reports the honest "suggested".
      // "bulk" is the truthful description of the authority being used: the
      // customer's whole-group answer, which is the same gesture the write-side
      // fan-out records that way.
      return {
        ...line,
        category: groupCategory,
        workUsePercent,
        source: "bulk" as const,
        decided: true,
      };
    }
    return workUsePercent === line.workUsePercent
      ? line
      : { ...line, workUsePercent };
  });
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
  enforceSingleVan = true,
): AppliedAnswers {
  const byId = new Map(answers.map((a) => [a.questionId, a]));
  const confirmed: ConfirmedClaim[] = [];
  const excluded: ExcludedGroup[] = [];
  /**
   * The groups a per-line decision would actually be READ for — see
   * `AppliedAnswers.lineEditableMerchantKeys`.
   *
   * ⛔ FILLED FROM INSIDE THIS LOOP, at the points the guards below actually
   * fall through, and nowhere else. That placement is the whole design: it
   * cannot be a predicate over the proposal, because whether the disposition
   * path is reached depends on case state (the vehicle roster, the method lock,
   * the customer's own decline) that a proposal cannot see. Deriving it here
   * makes it the SAME statement as the control flow rather than a second copy
   * of it, which is what stops the ledger offering a control this function
   * would ignore.
   */
  const lineEditableMerchantKeys = new Set<string>();
  /** See `AppliedAnswers.groupWorkShareByMerchantKey`. */
  const groupWorkShareByMerchantKey = new Map<string, number>();
  const correctedCategoryByMerchantKey = new Map<string, ExpenseCategoryId>();

  /**
   * Record a group whose per-line decisions would actually be read, TOGETHER
   * with the work share its group-level answers imply.
   *
   * ⛔ ONE CALL, TWO FACTS, DELIBERATELY INSEPARABLE. A group the ledger may
   * offer correction controls for is exactly a group whose seed value has to
   * be the share the claim will use — offering the controls while the seed says
   * something else is what turned a no-change Save into an over-claim. Writing
   * the two as separate statements at each of the three sites below would let a
   * fourth site add one and forget the other, which is the same class of drift
   * `lineEditableMerchantKeys` itself exists to prevent.
   *
   * A null `category` (or a group no group-level answer would have reduced)
   * records no share, and the readers then fall back to 100 — today's behaviour,
   * and the only honest one when nothing has been said about the group.
   */
  const noteLineEditable = (
    group: MerchantGroup,
    category: ExpenseCategoryId | null,
    categoryChanged = false,
  ) => {
    lineEditableMerchantKeys.add(group.merchantKey);
    const share =
      category === null
        ? null
        : groupWorkSharePercent(group, category, byId, categoryChanged);
    if (share !== null)
      groupWorkShareByMerchantKey.set(group.merchantKey, share);
  };

  // THIS YEAR'S per-vehicle methods, from this lead's own `motor_method`
  // answers — never from the locks. A van sold two years ago keeps its lock
  // forever (locks are permanent evidence) but cannot own this year's fuel;
  // `methodsFromAnswers` documents the split. Restricted to the roster for the
  // mirror reason: a stale answer for a vehicle since removed must not vote
  // either. questions.ts derives the identical set, which is what stops the two
  // from drifting.
  const rosterAnswer = byId.get(questionId("vehicle_roster"));
  const staysAwayAnswer = byId.get(questionId("stays_away"));
  const roster: readonly Vehicle[] =
    rosterAnswer?.kind === "vehicle_roster" ? rosterAnswer.vehicles : [];
  const oneVan =
    roster.length === 1 && roster[0].kind === "van" ? roster[0] : null;
  const vanDetails = oneVan
    ? byId.get(questionId("van_details", oneVan.id))
    : undefined;
  const financeProvider =
    vanDetails?.kind === "van_details" && vanDetails.onFinance
      ? vanDetails.financeProvider
      : null;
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
   * customer has put back into a real category. Three answers reach it:
   * `personal_spend`, `deny_list_correction`, and `place_unknown` once the
   * customer names a category.
   *
   * ONE code path for all three, deliberately. The guards below are the reason: a
   * second
   * copy would be free to drift past the mileage disposition or the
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

    noteLineEditable(group, category);
    if (requiresPaymentSelection(category)) {
      const lines = reconcileGroupLines(
        resolveGroupLines(group, proposal, dispositions),
        category,
        null,
        groupWorkSharePercent(group, category, byId),
        financeProvider,
      );
      const claims = claimsFromResolvedLines(group, proposal, answer, lines);
      if (claims.length > 0) confirmed.push(...claims);
      else
        confirmed.push({
          proposal: asConfirmed(proposal, answer),
          category,
          claimablePence: 0,
          evidence: "customer_assertion",
          basis: null,
        });
      return;
    }

    // A rescued merchant is answered as a whole until the customer corrects a
    // payment. Once any line is corrected, honour its category or exclusion and
    // let untouched siblings inherit the merchant's answer.
    if (anyLineDecided(group, dispositions)) {
      const lines = reconcileGroupLines(
        resolveGroupLines(group, proposal, dispositions),
        category,
        null,
        groupWorkSharePercent(group, category, byId),
        financeProvider,
      );
      const claims = claimsFromResolvedLines(group, proposal, answer, lines);
      if (claims.length > 0) confirmed.push(...claims);
      else
        confirmed.push({
          proposal: asConfirmed(proposal, answer),
          category,
          claimablePence: 0,
          evidence: "customer_assertion",
          basis: null,
        });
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
    if (
      effectiveCategory(outcome, decidingAnswer(proposal, byId)) ===
        "travel_and_subsistence" &&
      (staysAwayAnswer?.kind !== "stays_away" || !staysAwayAnswer.staysAway)
    ) {
      if (staysAwayAnswer?.kind === "stays_away") {
        excluded.push({
          group,
          reason: "You told us you did not stay away for work.",
        });
      }
      continue;
    }
    if (
      rosterAnswer?.kind === "vehicle_roster" &&
      roster.length === 0 &&
      effectiveCategory(outcome, decidingAnswer(proposal, byId)) ===
        "motor_and_fuel"
    ) {
      excluded.push({
        group,
        reason: "You told us you did not use a van for work.",
      });
      continue;
    }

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

      if (answer.kind === "place_unknown") {
        claimRescuedGroup(proposal, category, answer);
        continue;
      }

      // Cash: only the part the customer says was business — which is also what
      // the basis records, so the screen can say why the claim sits below the
      // withdrawal. Place-unknown merchants took the payment-aware path above.
      const declaredSpentPence = answer.spentPence;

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
        // The statement says CASH; the business purpose is the customer's
        // own assertion.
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
    const categoryChanged =
      outcome.kind === "proposed" && category !== outcome.category;
    if (categoryChanged && category !== null)
      correctedCategoryByMerchantKey.set(group.merchantKey, category);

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
    if (disposition === "unattributed") {
      // ⚠️ LINE-EDITABLE ONLY WHILE THE CUSTOMER HAS NOT DECLINED IT, and that
      // condition is the whole of this branch's correction.
      //
      // The HOLD case is genuinely still editable: the moment the customer
      // names the vehicle, this group either claims (and reads its lines) or is
      // refused, and until then `buildQuestions` pushes `vehicle_attribution`,
      // so `applied.outstanding` is non-empty and `caseFigureFrom` shows NO
      // figure. Nothing on screen can appear not to move.
      //
      // ⛔ A DECLINED GROUP IS NOT THAT CASE, AND THIS GUARD SITS ABOVE THE
      // DECLINE EXCLUSION, so without this test it took the hold's `add()` and
      // `continue`d before the decline was ever considered. `questions.ts`
      // gates `pushAttribution` on `accepted &&`, so a declined group pushes NO
      // question either: `outstanding` can be EMPTY, a figure IS on screen, and
      // a per-line edit would be written and read by nothing. That is exactly
      // the dead control this set exists to prevent, surviving in the one
      // sub-case where the hold and a refusal overlap.
      //
      // ⚠️ TESTED, NOT ASSUMED — the decline test that covers the ordinary path
      // uses a NON-motor group, which is why this survived a review. There is
      // now a declined-AND-unattributed-motor test at both ends.
      //
      // ⚠️ THE GUARDS THEMSELVES ARE NOT REORDERED. Moving the decline check
      // above this one would change which bucket a declined unattributed group
      // lands in (`excluded` rather than neither), which is claim behaviour and
      // is not what this is for. Only the `add()` is conditional.
      if (!declinedByCustomer(answer)) {
        noteLineEditable(group, category, categoryChanged);
      }
      continue;
    }

    if (category !== null) {
      const refusal = refusalBeforeAsking(category, disposition);
      if (refusal) {
        // NOT line-editable: mileage already claims this spend, permanently,
        // and no per-line decision can change that.
        excluded.push({ group, reason: refusal });
        continue;
      }
    }

    // Outstanding, not refused — the group's own question has not been answered
    // (or the stored answer is not a confirmation). A per-line decision here is
    // DEFERRED, not dead: `reconcileGroupLines` honours it the moment the
    // confirmation lands. ⚠️ On a fresh case EVERY group is in this state, so
    // declining here would make the whole ledger read-only at first contact.
    if (
      !answer ||
      (answer.kind !== "confirm_batch" && answer.kind !== "confirm_group")
    ) {
      noteLineEditable(group, category, categoryChanged);
      continue;
    }
    // ⚠️ THE SAME PREDICATE THE UNATTRIBUTED HOLD ABOVE CONSULTS. Identical
    // test, identical body, no reordering: this is the exclusion that has
    // always been here, now expressed once so the hold cannot drift from it.
    if (declinedByCustomer(answer)) {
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
      // NOT line-editable: the use-of-home flat rate already covers this spend,
      // and no per-line decision changes that.
      excluded.push({ group, reason: answeredRefusal });
      continue;
    }

    // ⛔ EVERY CASE-LEVEL REFUSAL ABOVE HAS NOW RUN, which is the definition of
    // "a per-line decision here would be read". Recorded HERE, immediately
    // above the disposition path, so the two can never come apart: this is the
    // same statement as the control flow, not a description of it.
    noteLineEditable(group, category, categoryChanged);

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
    // ONE ENTRY CONDITION, and it is deliberately the weakest one that is still
    // honest: has the customer decided ANY line of this group? A group none of
    // whose current line keys carries a row has nothing per-line to honour (a
    // re-parse reshaped it, or the lead has only ever answered other merchants),
    // so it takes the untouched group path below and today's figure is unchanged.
    //
    // ⚠️ THE TWO ERROR DIRECTIONS ARE NOW HANDLED INSIDE `reconcileGroupLines`,
    // not by refusing the path. That is the Task 10A change: the old pair of
    // all-or-nothing gates protected the same two directions by throwing the
    // lines away, which silently re-claimed a decided exclusion and silently
    // re-filed a decided category. See that function's doc for both rules.
    const lines =
      requiresPaymentSelection(category) || anyLineDecided(group, dispositions)
        ? reconcileGroupLines(
            resolveGroupLines(group, proposal, dispositions),
            category,
            outcome.kind === "proposed" ? outcome.category : null,
            groupWorkSharePercent(group, category, byId, categoryChanged),
            financeProvider,
          )
        : null;
    if (lines !== null) {
      const claims = claimsFromResolvedLines(group, proposal, answer, lines);

      // ⛔ EVERY LINE EXCLUDED BY THE CUSTOMER, WHICH MUST NOT LOOK LIKE A
      // QUESTION. Zero clusters can mean only one thing on this path: every line
      // carries `category: null`. An undecided line has already inherited the
      // group's own category above (never null — `category === null` returned
      // long before here), and `anyLineDecided` guarantees at least one line, so
      // the empty-group reading is unreachable too.
      //
      // Dropping out silently pushes nothing into either bucket, and
      // `cardStatusFor` then falls through its whole order to `needs_answer` with
      // an EMPTY `outstandingQuestionIds`: a card demanding an answer to a
      // question `buildQuestions` will never ask, because the group's own
      // confirmation is already answered. That is the identical defect the
      // fully-refused branch below exists to prevent, arriving by a different
      // route — and it was unreachable only while a group's lines could not
      // disagree with it. A per-line "not for the business" control makes
      // "mark every payment at this merchant personal" an ordinary gesture.
      //
      // ⚠️ ATTRIBUTED TO THE CUSTOMER, because it IS theirs: every line here
      // carries a row they wrote. The wording matches the group-level decline's
      // register, since it lands on the same screen and in the same
      // HMRC-enquiry backup pack.
      if (claims.length === 0) {
        if (requiresPaymentSelection(category)) {
          // The merchant has been reviewed, but none of its individual
          // payments has been selected yet. Keep the card available at £0.
          confirmed.push({
            proposal: asConfirmed(proposal, answer),
            category,
            claimablePence: 0,
            evidence: "document",
            basis: null,
          });
          continue;
        }
        excluded.push({
          group,
          reason: "You told us none of these payments were for the business.",
        });
        continue;
      }

      // One entry per DISTINCT reason. Two refused clusters sharing a reason are
      // one fact about the group, and `AuthorizationSummary` renders this list
      // verbatim, so pushing twice would show the customer the same sentence
      // twice.
      const refusals = new Set<string>();
      for (const claim of claims) {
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
        // ⚠️ AND THE GROUP PATH'S SAFETY NET NOW DOES EXTEND HERE — Task 10A
        // closed the gap this comment used to record as open. `buildQuestions`
        // takes the same disposition map (see the call at the foot of this
        // function) and asks `vehicle_attribution` when ANY LINE of a group is
        // motor spend, not only when the group's own category is. So a line
        // re-categorised INTO motor spend inside a materials group is asked
        // about, and "neither bucket" means "we are still asking" on this path
        // exactly as it does on the group path. Pinned by the `leaves an
        // UNATTRIBUTED motor line outstanding` test, which asserts the PRESENCE
        // of that question; it used to assert its absence, to pin the gap.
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
      declaredWorkPence(group, category, byId, categoryChanged),
      category,
      byId,
      categoryChanged,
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
    lineEditableMerchantKeys,
    groupWorkShareByMerchantKey,
    correctedCategoryByMerchantKey,
    // ⚠️ THE SAME MAP THE CLAIM PATH ABOVE READ. `buildQuestions` needs it to
    // ask `vehicle_attribution` for a group whose LINES are motor spend even
    // though its own category is not — without it, that line is claimed by
    // nobody, excluded by nobody and asked about by nobody. Handing the two
    // halves different maps would reopen exactly that gap from the other side.
    outstanding: buildQuestions(
      proposals,
      answers,
      locks,
      knownVehicles,
      dispositions,
      enforceSingleVan,
    ),
  };
}
