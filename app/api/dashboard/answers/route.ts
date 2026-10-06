/**
 * POST /api/dashboard/answers — persist one live-question answer.
 *
 * TWO OWNERSHIP PROOFS, one write path. Called once per Answer produced by
 * components/dashboard/ExpenseFormPage.tsx or QuestionRunner.tsx: a single
 * individual question, or one call per merchant group out of the batch sweep —
 * this route still has no "whole screen" shape to accept, deliberately, so it
 * cannot become the place a batch collapses back into one row.
 *
 * ⚠️ THE ONE EXCEPTION, AND IT IS NOT A BATCH ENDPOINT: `body.answers` takes a
 * two-element confirm+amount or phone-share pair for ONE merchant group, so
 * "Some work" lands atomically — see `parseAnswerPair` for why splitting it into two
 * requests over-claims in one order and is refused in the other. Every other
 * control on the page keeps using the single `body.answer` shape, unchanged.
 *
 * - `{kind:"session", leadId}` — a signed-in customer (Supabase auth cookie via
 *   requireCustomerApiSession, which also enforces the MFA assurance level; not
 *   the admin gate — this is /dashboard, not /admin).
 * - `{kind:"token", token}` — the holder of the case's `/upload/<token>` link,
 *   so a subbie can answer the AI's findings without an email round-trip. Added
 *   10 Sep 2026 for the campaign flow.
 *
 * ⛔ THE ONE RULE THIS ROUTE EXISTS TO ENFORCE, AND BOTH BRANCHES KEEP IT:
 * NOTHING IN THE BODY IS A CREDENTIAL.
 *
 * In the session branch the claimed `leadId` is re-checked against
 * `findAdoptableCases(profile.email)` — the SESSION's own verified email, never
 * anything read from this request — and rejected if it falls outside that
 * re-derived set. Skipping this re-check would let any signed-in customer write
 * an answer onto a stranger's tax case merely by knowing (or guessing) their
 * lead id; see lib/live-questions/adopt.ts's module doc, which calls this exact
 * discipline out as the only thing standing between that function and case
 * enumeration.
 *
 * In the token branch the lead is resolved from the token SERVER-SIDE via
 * `findLeadForUnexpiredToken`, and the body's `leadId` is ignored entirely —
 * `TokenAnswerOwnership` has no such field, so there is nothing for a caller to
 * assert in the first place.
 *
 * ⚠️ THE TWO BRANCHES DIFFER IN EXACTLY FOUR FACTS and then converge: the lead,
 * the tax year, which owner the per-person artefacts belong to
 * (lib/live-questions/owner.ts), and who is attributable for the answer (NULL
 * on the token path — nobody's identity has been proved). Validation, the
 * visibility refusal and the method-lock enforcement below are shared, so the
 * paths cannot drift on any of them.
 *
 * `answer` is likewise untrusted input — `isValidAnswer` below checks its shape
 * against every one of the twenty-five `QuestionKind` values before it ever
 * reaches the store, including that a supplied category is one of the real
 * nine expense categories.
 */

import { NextResponse } from "next/server";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import {
  EXPENSE_TAXONOMY_SIGNED_OFF,
  type ExpenseCategoryId,
  expenseCategoryById,
} from "@/config/expense-categories";
import { MILEAGE_OPEN_TO_NEW_VEHICLES } from "@/config/live-questions";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import type { SaveDispositionInput } from "@/lib/dispositions/store";
import { getDispositionStore } from "@/lib/dispositions/store";
import { workUsePercentFromAnswer } from "@/lib/dispositions/work-use";
import type { MerchantGroup, Proposal } from "@/lib/expense-categorize/types";
import {
  groupScopedMerchantKey,
  splitByScope,
} from "@/lib/expense-form/answer-scope";
import {
  buildExpenseForm,
  canPostGroupWorkAmount,
} from "@/lib/expense-form/build";
import type { ExclusionReason } from "@/lib/expense-form/exclusion-reason";
import { visibleCardFields } from "@/lib/expense-form/fields";
import { validateManualCostAnswer } from "@/lib/expense-form/manual-costs";
import {
  asWorkUsePercent,
  privateUsePercentFromWorkUse,
} from "@/lib/expense-form/percent";
import {
  dispositionKeys,
  lineKeys,
  scopeDigest,
  scopeLineCount,
} from "@/lib/expense-form/scope";
import {
  type CardAnswerValue,
  type CardField,
  EXPENSE_FORM_RULE_VERSION,
  type ExpenseCard,
  type ExpenseForm,
} from "@/lib/expense-form/types";
import { getLeadStore } from "@/lib/leads/store";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import {
  type AnswerOwnership,
  parseAnswerOwnership,
} from "@/lib/live-questions/answer-ownership";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import {
  decidingAnswer,
  effectiveCategory,
} from "@/lib/live-questions/effective-category";
import {
  isVehicleKind,
  lockFromAnswer,
  methodsFromAnswers,
  type Vehicle,
  type VehicleKind,
} from "@/lib/live-questions/method-lock";
import type { ArtefactOwner } from "@/lib/live-questions/owner";
import { promoteLeadArtefacts } from "@/lib/live-questions/promote";
import { buildQuestions } from "@/lib/live-questions/questions";
import {
  getLiveQuestionStore,
  type SaveAnswerInput,
} from "@/lib/live-questions/store";
import type {
  Answer,
  ApportionmentWorkUseDraft,
  VehicleWorkUseDraft,
} from "@/lib/live-questions/types";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

/**
 * Every Pence-typed field (`additionalPence`, `spentPence`) must be a
 * non-negative INTEGER, not merely a finite number. `question_submissions` is
 * append-only (DB trigger — see the migration), so a malformed figure that
 * slips past this check can never be corrected, only superseded, and it sits
 * permanently in an evidence trail promised as HMRC-enquiry backup. "Money is
 * integer pence" is stated as an invariant in that migration's header and
 * enforced NOWHERE else, because the column itself is `jsonb` — this is the one
 * gate.
 *
 * PENCE ONLY. See `isNonNegativeFinite` for why the count fields are not held
 * to this.
 */
function isNonNegativeInteger(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

/**
 * The count fields (`hoursPerMonth`, `businessMiles`) — non-negative and
 * finite, deliberately NOT integer.
 *
 * They were briefly held to `isNonNegativeInteger` on the "money is integer
 * pence" rationale, which does not reach them: hours and miles are counts, not
 * money, and 37.5 hours a month or 8,200.5 miles are perfectly ordinary
 * answers. The UI has always accepted them (`inputMode="decimal"`), so the
 * stricter server rule produced an enabled button, a 400 and a question that
 * came back unanswerable on every reload. Same shape as `privateUsePercent`
 * below, which is fractional for the same reason.
 */
function isNonNegativeFinite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

/** A non-empty string — used for the `vehicles.id` references below. */
function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

/** `null` or a real id from config/expense-categories.ts — never an invented string. */
function isValidCategory(v: unknown): v is ExpenseCategoryId | null {
  if (v === null) return true;
  return typeof v === "string" && expenseCategoryById(v) !== undefined;
}

/**
 * Shape-check an untrusted request body against the twenty-five `Answer` kinds.
 *
 * A type-predicate cast in the same spirit as `asProposal`/`asConfirmed` —
 * trusted once this returns true, checked exhaustively (one branch per
 * `QuestionKind`) so a body claiming a kind this union doesn't have, or
 * missing that kind's required field, is rejected before touching the store.
 */
function isValidAnswer(value: unknown): value is Answer {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.questionId !== "string" || v.questionId.length === 0) {
    return false;
  }

  switch (v.kind) {
    // The vehicle id is REQUIRED here, and is checked for ownership separately
    // in POST — a shape check cannot tell whose vehicle it is, and the method
    // lock hangs off exactly this id.
    case "motor_method":
      return (
        isNonEmptyString(v.vehicleId) &&
        (v.method === "mileage" || v.method === "actuals") &&
        (v.businessMiles === null || isNonNegativeFinite(v.businessMiles))
      );
    case "vehicle_attribution":
      return isNonEmptyString(v.vehicleId);
    case "use_of_home_hours":
      return isNonNegativeFinite(v.hoursPerMonth);
    case "stays_away":
      return v.questionId === "stays_away" && typeof v.staysAway === "boolean";
    // A count of months, so finite-and-in-range rather than integer: a subbie
    // who started mid-month can legitimately answer 7.5. Capped at 12 because a
    // tax year has twelve months and a larger figure would inflate a flat-rate
    // claim without anything downstream noticing.
    case "use_of_home_months":
      return (
        isNonNegativeFinite(v.monthsWorkedFromHome) &&
        v.monthsWorkedFromHome <= 12
      );
    // Money, so integer pence on both fields — and BOTH are required, because a
    // turnover with no CIS figure would silently compute a refund of the whole
    // tax due. Neither may be null: recompute refuses a missing turnover, and
    // an absent CIS deduction is a real answer of zero, not an unknown.
    case "turnover_declared":
      return (
        isNonNegativeInteger(v.turnoverPence) &&
        isNonNegativeInteger(v.cisDeductedPence)
      );
    // Integer pence, NOT nullable: zero is "my statements show no materials",
    // a real answer, while an absent one means still outstanding. No upper
    // bound against turnover here on purpose — the two arrive as separate
    // answers and either order is legitimate, so a cross-field rule would
    // reject a truthful materials figure typed before the turnover it exceeds.
    // Their relationship is a second-check concern, not a validity one.
    case "cis_materials_declared":
      return isNonNegativeInteger(v.materialsPence);
    // Integer pence, and NOT nullable: zero is the "no, I sold nothing" answer
    // and must be storable, while an absent answer means the question is still
    // outstanding. Allowing null here would collapse those two into one value
    // and let an unanswered case reach a final figure.
    case "disposal_proceeds":
      return isNonNegativeInteger(v.proceedsPence);
    case "missing_vehicle_costs":
      return (
        isNonEmptyString(v.vehicleId) &&
        (v.additionalPence === null || isNonNegativeInteger(v.additionalPence))
      );
    // Not accepted here: `vehicle_roster` arrives with null ids for vehicles the
    // customer has just named, so it is not yet an `Answer` at all. It goes
    // through `isValidRosterInput` + `resolveRoster` below, which mint the ids.
    case "vehicle_roster":
      return false;
    case "confirm_batch":
    case "confirm_group":
      return (
        typeof v.accepted === "boolean" &&
        isValidCategory(v.category) &&
        (v.reviewGroup === undefined ||
          (v.category === "travel_and_subsistence" &&
            (v.reviewGroup === "food" ||
              v.reviewGroup === "travel_and_accommodation"))) &&
        (v.paymentsConfirmed === undefined ||
          (v.category === "travel_and_subsistence" &&
            typeof v.paymentsConfirmed === "boolean")) &&
        (v.selectedLineKeys === undefined ||
          (Array.isArray(v.selectedLineKeys) &&
            v.selectedLineKeys.length <= 10000 &&
            v.selectedLineKeys.every(isNonEmptyString) &&
            new Set(v.selectedLineKeys).size === v.selectedLineKeys.length &&
            (v.accepted || v.selectedLineKeys.length === 0)))
      );
    case "place_unknown":
      return isValidCategory(v.category);
    // `null` means "not a business cost" here, not "no override" — see the
    // question kind's doc in lib/live-questions/types.ts.
    case "personal_spend":
      return isValidCategory(v.category);
    // Identical shape and semantics to `personal_spend` above: `null` means
    // "agreed, leave it out" (the deny-list match stands), a real category
    // rescues it as business spend — see `effectiveCategory`'s doc. Validated
    // against the real category list, never a bare string check, so an
    // unrecognised id is refused here rather than reaching a claim.
    case "deny_list_correction":
      return isValidCategory(v.category);
    case "cash_withdrawal":
      return isValidCategory(v.category) && isNonNegativeInteger(v.spentPence);
    case "apportionment":
      // A percentage, not a Pence/count field — fractional is legitimate
      // (e.g. 12.5%), so this stays a finite-number-in-range check rather
      // than an integer one.
      return (
        typeof v.privateUsePercent === "number" &&
        Number.isFinite(v.privateUsePercent) &&
        v.privateUsePercent >= 0 &&
        v.privateUsePercent <= 100
      );
    // Same percentage bounds as `apportionment` above, but per vehicle and
    // required on every ACTUALS vehicle (car or van) rather than per merchant
    // group — see the type's doc.
    case "vehicle_private_use":
      return (
        isNonEmptyString(v.vehicleId) &&
        typeof v.privateUsePercent === "number" &&
        Number.isFinite(v.privateUsePercent) &&
        v.privateUsePercent >= 0 &&
        v.privateUsePercent <= 100
      );
    case "van_details":
      return (
        isNonEmptyString(v.vehicleId) &&
        typeof v.onFinance === "boolean" &&
        (v.onFinance
          ? typeof v.financeProvider === "string" &&
            v.financeProvider.trim().length > 0 &&
            v.financeProvider.length <= 120 &&
            v.boughtMonth === null &&
            v.purchasePence === null
          : v.financeProvider === null &&
            (v.boughtMonth === "before" ||
              (typeof v.boughtMonth === "string" &&
                /^\d{4}-(0[1-9]|1[0-2])$/.test(v.boughtMonth))) &&
            (v.boughtMonth === "before"
              ? v.purchasePence === null
              : isNonNegativeInteger(v.purchasePence) && v.purchasePence > 0))
      );
    case "vehicle_acquisition":
      return (
        isNonEmptyString(v.vehicleId) &&
        typeof v.acquiredInTaxYear === "boolean" &&
        // The cost is present EXACTLY when the car was bought this year. A cost
        // on a car bought earlier would be read as a pool balance it is not;
        // a missing cost on one bought this year has nothing to compute from.
        (v.acquiredInTaxYear
          ? isNonNegativeInteger(v.costPence)
          : v.costPence === null)
      );
    case "vehicle_co2":
      return (
        isNonEmptyString(v.vehicleId) &&
        typeof v.co2GramsPerKm === "number" &&
        Number.isFinite(v.co2GramsPerKm) &&
        v.co2GramsPerKm >= 0
      );
    case "vehicle_finance_type":
      // An allow-list, never a free string: two of the five values route to a
      // human review queue and one suppresses the allowance entirely, so an
      // unrecognised value must be rejected rather than stored and later read as
      // whichever branch a switch happens to fall through to.
      return (
        isNonEmptyString(v.vehicleId) &&
        (v.financeType === "outright" ||
          v.financeType === "hire_purchase" ||
          v.financeType === "pcp" ||
          v.financeType === "lease" ||
          v.financeType === "not_sure")
      );
    case "disposal_asset_kind":
      // An allow-list, and note there is NO vehicleId: this is a case-level answer
      // about one disposal figure, not a per-vehicle one, so it must not join the
      // ownsVehicle check below — doing so would 404 every legitimate answer.
      return (
        v.assetKind === "expensed_kit" ||
        v.assetKind === "capital_allowance_asset"
      );
    case "vehicle_finance_owner_option":
      // An allow-list for the same reason as the finance type above: "yes" routes
      // the car into Aaron's hire-purchase bucket and "no" into his lease bucket,
      // so an unrecognised value must be rejected rather than stored and later read
      // as whichever branch a switch falls through to. "unsure" is a REAL answer
      // that keeps the car held — not a synonym for absent.
      return (
        isNonEmptyString(v.vehicleId) &&
        (v.ownerOption === "yes" ||
          v.ownerOption === "no" ||
          v.ownerOption === "unsure")
      );
    case "vehicle_new_and_unused":
      // A strict boolean, never a truthy value. This is the condition on a 100%
      // first-year allowance (Aaron, 2026-08-18), so coercing `"false"` or `0`
      // here would decide the largest deduction on the return from a client
      // typo — and an absent answer already has a correct meaning (withhold),
      // so there is nothing to gain by accepting a loose one.
      return (
        isNonEmptyString(v.vehicleId) && typeof v.newAndUnused === "boolean"
      );
    // No `capital_item` case: the outcome was deleted with Aaron's cash-basis
    // ruling (7 Aug 2026), so plant is claimed as an ordinary expense through
    // the confirm_* kinds. A stale client still posting that kind falls to
    // `default` and is REJECTED rather than stored — the right direction, since
    // an acknowledged-only answer mints no claim and would leave the spend
    // neither claimed nor excluded.
    // Integer pence, never nullable — a blank box is an ABSENT answer, which is
    // still pending. Accepting null here would let "I don't know" be stored as a
    // decided figure. No upper bound against the group total at this layer: the
    // shape check cannot see the group, so Task 13's visibility-and-bounds check
    // owns that.
    case "group_work_amount":
      return (
        isNonEmptyString(v.merchantKey) && isNonNegativeInteger(v.workPence)
      );
    // An EMPTY array is valid and is how the card is closed. The full list is
    // checked against the case tax year and vehicle method after ownership.
    case "additional_expenses":
      return (
        Array.isArray(v.items) &&
        v.items.every(
          (row: unknown) =>
            typeof row === "object" &&
            row !== null &&
            typeof (row as Record<string, unknown>).id === "string" &&
            isNonEmptyString((row as Record<string, unknown>).label) &&
            typeof (row as Record<string, unknown>).group === "string" &&
            typeof (row as Record<string, unknown>).category === "string" &&
            typeof (row as Record<string, unknown>).month === "string" &&
            isNonNegativeInteger((row as Record<string, unknown>).workPence),
        )
      );
    // Not accepted here, exactly like `vehicle_roster` above: these carry a
    // WORK-use percentage and are converted to private use by the route before
    // anything is stored. Accepting one as an answer would store 80 where 20
    // belongs — a four-fold under-claim that errors nowhere.
    case "apportionment_work_use":
    case "vehicle_work_use":
      return false;
    default:
      return false;
  }
}

/**
 * THE ONE BATCH SHAPE THIS ROUTE ACCEPTS: a merchant group's confirmation and
 * its work amount or phone work share, for the SAME merchant, in that order. Anything else in
 * `body.answers` is null here, which the caller turns into a 400.
 *
 * ⚠️ NARROW ON PURPOSE — NOT a general batch endpoint, and it must not grow
 * into one. This route also mints vehicles, converts work-use drafts, checks
 * vehicle ownership and enforces the mileage-vs-actuals lock; an arbitrary
 * array would multiply every one of those paths. Neither kind in this pair is
 * vehicle-scoped, so the pair needs none of that machinery and reaches the
 * shared tail through the same preamble as a single answer.
 *
 * ⚠️ ORDER MATTERS FOR VALIDATION, NOT FOR STORAGE. The two carry different
 * question ids and `listAnswers` is latest-wins PER ID, so insert order cannot
 * change which value wins. What the order decides is the visibility check: the
 * amount is only answerable in a rebuild where the confirmation is present, so
 * the caller folds BOTH in before judging either (see `answerScope`'s doc).
 *
 * ⛔ AND IT MUST BE ONE REQUEST, in either direction. Posted confirm-then-
 * amount, a failed second request leaves `confirm{accepted:true}` with no
 * amount, which `priorAnswersForGroup` (lib/expense-form/build.ts) reads back
 * as ALL — the group's full total claimed from a customer who said only part of
 * it was for work, every figure real and reconciling perfectly. Posted
 * amount-then-confirm, the amount is refused `not_answerable` because nothing
 * has revealed its field yet.
 */
function parseAnswerPair(value: unknown): readonly [Answer, Answer] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [confirm, amount] = value;
  if (!isValidAnswer(confirm)) return null;
  if (confirm.kind !== "confirm_batch" && confirm.kind !== "confirm_group") {
    return null;
  }
  if (isValidWorkUseDraft(amount) && amount.kind === "apportionment_work_use") {
    if (!confirm.accepted || confirm.category !== "phone_and_internet")
      return null;
    if (!confirm.questionId.endsWith(`:${amount.merchantKey}`)) return null;
    if (amount.questionId !== `apportionment:${amount.merchantKey}`)
      return null;
    return [confirm, answerFromWorkUseDraft(amount)];
  }
  if (!isValidAnswer(amount)) return null;
  if (amount.kind !== "group_work_amount") return null;
  // Same merchant, or the pair is not a pair. `questionId` is
  // `${kind}:${merchantKey}` (lib/live-questions/types.ts), so the
  // confirmation's suffix is the merchant the amount must also name.
  if (!confirm.questionId.endsWith(`:${amount.merchantKey}`)) return null;
  // ⚠️ AND THE AMOUNT'S OWN ID MUST NAME THAT MERCHANT TOO. The check above
  // ties the confirmation to `amount.merchantKey`, and nothing tied
  // `amount.questionId` to anything — so a hand-rolled body could carry
  // `merchantKey: "ee"` beside `questionId: "group_work_amount:shell"`, and the
  // two derivations that read them would disagree about which merchant the
  // request is about: `refusalMerchantKey` (answerScope) reads the field, while
  // `scopeForGroupScopedAnswer` and `splitByScope` read the id. No claim widens
  // today — the row is stored under its id, the total bound is taken from the
  // card the id resolves to, and this is a self-directed write either way — but
  // an internally inconsistent row on an append-only, HMRC-enquiry table is not
  // something to leave possible for one line.
  if (amount.questionId !== `group_work_amount:${amount.merchantKey}`) {
    return null;
  }
  return [confirm, amount];
}

/**
 * A ceiling on the roster, so one request cannot create unbounded rows in a
 * table nothing can delete from. Well above any real subbie's fleet.
 */
const MAX_VEHICLES = 10;

/**
 * The wire shape of a roster answer, BEFORE the server mints ids.
 *
 * `id: null` means "a vehicle I have not told you about yet" — the route creates
 * it. A non-null id claims an existing vehicle and is re-checked for ownership
 * in POST, never trusted: the method lock hangs off this id, so an unchecked one
 * would let a customer record a regulated choice against a stranger's vehicle
 * (the same class of hole `leadId` is re-derived to close).
 */
interface RosterInput {
  questionId: string;
  kind: "vehicle_roster";
  vehicles: readonly {
    id: string | null;
    label: string;
    /**
     * Car/van or motorcycle. Honoured only when `id` is null (a NEW vehicle);
     * for an existing one the stored kind wins — see the resolve loop.
     */
    kind: VehicleKind;
  }[];
}

function isValidRosterInput(value: unknown): value is RosterInput {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v.kind !== "vehicle_roster") return false;
  if (typeof v.questionId !== "string" || v.questionId.length === 0) {
    return false;
  }
  if (!Array.isArray(v.vehicles)) return false;
  // EMPTY IS A VALID ANSWER — "I didn't use a vehicle". The roster is now asked
  // of everyone rather than only of a case with categorised motor spend (see
  // buildQuestions), so a subbie with no vehicle needs a way to settle the
  // question; refusing empty here is what would leave them on a dead-end screen.
  //
  // It cannot strand motor spend, and that is enforced upstream rather than
  // here: `buildQuestions` offers the "no vehicle" answer only when there is no
  // motor spend, and re-asks the roster whenever motor spend exists with an
  // empty roster. So an empty roster posted against a case with fuel lines —
  // by a stale client or a hand-rolled POST — is self-healing: the customer is
  // simply asked again. Re-adding a length check here would instead 400 a
  // legitimate "no vehicle" answer.
  if (v.vehicles.length > MAX_VEHICLES) return false;
  return v.vehicles.every((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return false;
    const e = entry as Record<string, unknown>;
    const idOk = e.id === null || isNonEmptyString(e.id);
    // Mirrors the `length(btrim(label)) between 1 and 60` CHECK on the table, so
    // a bad label is a 400 here rather than a 500 from Postgres.
    const labelOk =
      typeof e.label === "string" &&
      e.label.trim().length >= 1 &&
      e.label.trim().length <= 60;
    // REQUIRED, not defaulted. Defaulting an absent kind to car/van would put
    // a motorcycle on the 45p rate the moment a client forgot to send it —
    // silently, and in the over-claiming direction. A 400 is the safe failure.
    const kindOk = isVehicleKind(e.kind);
    return idOk && labelOk && kindOk;
  });
}

/**
 * A work-use percentage, as the customer answered it. Converted here and never
 * stored as given.
 *
 * ⚠️ THE ONE PLACE a work-use number becomes a private-use number. Rich's form
 * asks "What percentage was for work?"; every consumer we have —
 * `afterPrivateUse`, `claimFrom`, `recompute` — reads private use. Server-side
 * on purpose: a client bug must not be able to produce a wrong claim.
 */
function isValidWorkUseDraft(
  value: unknown,
): value is ApportionmentWorkUseDraft | VehicleWorkUseDraft {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (!isNonEmptyString(v.questionId)) return false;
  if (typeof v.workUsePercent !== "number") return false;
  if (asWorkUsePercent(v.workUsePercent) === null) return false;
  if (v.kind === "apportionment_work_use")
    return isNonEmptyString(v.merchantKey);
  if (v.kind === "vehicle_work_use") return isNonEmptyString(v.vehicleId);
  return false;
}

/** Draft → the private-use `Answer` we actually store. */
function answerFromWorkUseDraft(
  draft: ApportionmentWorkUseDraft | VehicleWorkUseDraft,
): Answer {
  const work = asWorkUsePercent(draft.workUsePercent);
  // Non-null: isValidWorkUseDraft already refused anything else.
  const privateUsePercent = privateUsePercentFromWorkUse(work as never);
  return draft.kind === "apportionment_work_use"
    ? {
        questionId: draft.questionId,
        kind: "apportionment",
        privateUsePercent,
      }
    : {
        questionId: draft.questionId,
        kind: "vehicle_private_use",
        vehicleId: draft.vehicleId,
        privateUsePercent,
      };
}

/**
 * Kinds that answer a fact about the WHOLE TAX CASE, not one card — turnover,
 * disposals, home-working hours/months, and the vehicle roster. These bypass
 * `findFieldCard` below rather than relying on it to return null, because two
 * of them (`additional_expenses`, `use_of_home_hours`) DO carry a real field
 * on the "Anything else?" card that `buildExpenseForm` always produces.
 *
 * `use_of_home_hours` is the sharp case: its field is revealed by a
 * client-only toggle ("works_from_home") whose OWN field has
 * `questionId: null` — it can never be posted to this route, so it can never
 * appear in a server-rebuilt answer set, and a generic visibility check would
 * refuse `use_of_home_hours` FOREVER rather than only until answered. Treating
 * every kind in this list as always-answerable is what keeps a legitimate
 * case-level answer from 400ing and killing the flow.
 */
const CASE_LEVEL_ANSWER_KINDS: ReadonlySet<Answer["kind"]> = new Set<
  Answer["kind"]
>([
  "turnover_declared",
  "cis_materials_declared",
  "disposal_proceeds",
  "disposal_asset_kind",
  "additional_expenses",
  "use_of_home_hours",
  "stays_away",
  "use_of_home_months",
  "vehicle_roster",
]);

/**
 * Which `CardField` (and its card) carries this `questionId`, or null if none
 * does.
 *
 * A miss is either a genuine case-level question (handled above, before this
 * is ever called) or a kind the new expense-form UI simply does not render —
 * the older per-vehicle QuestionRunner kinds (`motor_method`,
 * `vehicle_attribution`, `missing_vehicle_costs`, `vehicle_acquisition`,
 * `vehicle_co2`, `vehicle_finance_owner_option`, `vehicle_new_and_unused`),
 * plus the group's OWN rescue/confirm answers, where a card may be absent or
 * rebuilt after the answer was posted. These must stay answerable regardless
 * of what a prior field revealed. Both cases are handled the same way by the caller:
 * allow rather than refuse, since refusing here would 400 a legitimate
 * answer this form was never built to gate.
 *
 * ⚠️ `confirm_batch` is NOT in that list, though this comment used to say it
 * was. A high-confidence group's choice field mints exactly that id
 * (`confirmQuestionIdForOutcome`, lib/expense-form/build.ts), so it IS found
 * here — and must be, since it is the answer that reveals the group's
 * work-amount field and therefore decides what is answerable next.
 *
 * ⚠️ NOR ARE `group_work_amount` AND `apportionment` — a miss for either of
 * THESE is handled specially by `answerScope`, below, rather than folded
 * into the generic allow-on-miss above. Both are gated by a PRIOR
 * confirm/rescue field OR question, so unlike `place_unknown` etc. they
 * genuinely can be answerable for one merchant and not another, by TWO
 * separate tests that must BOTH hold before refusing:
 *
 *  1. A card genuinely exists under this merchant's key — never true when
 *     `proposals` degraded to `[]` (a read outage; see the caller's own
 *     comment on that) or the merchant is simply unknown to this case, which
 *     must stay a silent allow exactly as it always has, rather than a
 *     visibility rule blocking a save this route has no data to judge.
 *  2. The question is not ASKABLE — `buildQuestions` would not produce it for
 *     this case even with any answer already stored under its own id ignored
 *     (`isAskableQuestion` below). That is the SAME legitimacy signal
 *     `answerScope` applies to card fields via `visibleCardFields`, and the
 *     one that matters for a `personal`/`unplaceable`/`never_allowable` group
 *     the customer has RESCUED into a category that needs apportioning:
 *     `pushApportionment` (lib/live-questions/questions.ts) asks exactly that
 *     `apportionment:<key>` question through the still-mounted runner, ahead
 *     of any card ever carrying a field for it. A "does a card exist" test
 *     ALONE cannot see this — the card exists (with `fields: []`) at the same
 *     time the runner is legitimately asking — so refusing on that alone
 *     stranded the customer with the question answerable from NO surface.
 *
 * ⚠️ ASKABLE, NOT OUTSTANDING, AND THE DIFFERENCE IS A SECOND DEFECT. This
 * used to test outstandingness against an answer set that deliberately
 * EXCLUDES the current request — right for a first save, and exactly wrong for
 * a RE-answer: once the apportionment is on record `buildQuestions` correctly
 * stops asking it, so `stillOutstanding` went false, the rescued card still
 * existed with `fields: []`, and every correction 400ed for ever while
 * `ChangeAnswerPanel` went on offering it. Ignoring the answer stored under
 * the id being posted is the whole of the widening, and it cannot reopen the
 * original fail-open: `group_work_amount` is never minted by `buildQuestions`
 * at all (it is one of the three `QuestionKind`s with no `Question`
 * counterpart — lib/live-questions/types.ts), so it stays refused whether it
 * has been answered before or not.
 */
function findFieldCard(
  form: ExpenseForm,
  questionId: string,
): { card: ExpenseCard; field: CardField } | null {
  for (const card of form.cards) {
    const field = card.fields.find((f) => f.questionId === questionId);
    if (field) return { card, field };
  }
  return null;
}

/**
 * The merchant key of an answer that is a CANDIDATE FOR REFUSAL on a
 * `findFieldCard` miss — `group_work_amount` and `apportionment` only, null
 * for every other kind. `group_work_amount` carries its own `merchantKey`;
 * `apportionment`'s only lives in its `questionId` suffix
 * (`apportionment:<key>`, `lib/live-questions/types.ts` `questionId()`).
 *
 * ⛔ DELIBERATELY NARROWER THAN THE SCOPE SET, and it must stay that way.
 * `groupScopedMerchantKey` (lib/expense-form/answer-scope.ts) covers five
 * prefixes, because five kinds of answer carry a scope `splitByScope` later
 * compares. Only these TWO are gated by a prior confirm/rescue field or
 * question, so only these two can ever be illegitimate on a miss — see the
 * warning on `findFieldCard` above. WIDENING WHAT GETS A SCOPE STAMPED MUST
 * NOT WIDEN WHAT GETS REFUSED: folding the two together would either 400 a
 * legitimate `confirm_batch` (no card carries one for a motor group, and none
 * ever will) or, read the other way, reopen the fail-open the scope stamp
 * closed. Two decisions, two derivations, on purpose.
 */
function refusalMerchantKey(answer: Answer): string | null {
  if (answer.kind === "group_work_amount") return answer.merchantKey;
  if (answer.kind === "apportionment") {
    return answer.questionId.slice("apportionment:".length);
  }
  return null;
}

/**
 * Rebuilds the "answers already on this card, keyed by FIELD id"
 * `visibleCardFields` needs. Read straight off `card.fields` rather than kept
 * as a second copy: `fieldsFor`'s `field()` helper already stamped each
 * field's `answer` from exactly this map when the card was built
 * (lib/expense-form/fields.ts), so this is the same map, reconstructed.
 */
function priorFromCard(
  card: ExpenseCard,
): ReadonlyMap<string, CardAnswerValue> {
  const out = new Map<string, CardAnswerValue>();
  for (const f of card.fields) {
    if (f.answer !== null) out.set(f.id, f.answer);
  }
  return out;
}

/** What the three scope columns are stamped with, or nothing at all. */
interface AnswerScopeStamp {
  scopeDigest: string;
  scopeLineCount: number;
  ruleVersion: string;
}

/**
 * ⛔ THE ONE CORRECT SOURCE OF A GROUP-SCOPED ANSWER'S SCOPE: THE MERCHANT
 * GROUP ITSELF, straight off the proposal.
 *
 * `splitByScope` (lib/expense-form/answer-scope.ts) only ever compares a
 * stored digest against `scopeDigest(lineKeys(oneGroup.lines))` for a SINGLE
 * merchant group — the one named by the question id's own suffix. So the
 * digest stamped here has to be over that same one group's lines and nothing
 * else. Any wider set (a card's aggregated `lines`, say) produces a digest
 * that can NEVER equal what the read side computes, which is not a harmless
 * mismatch: an unmatched digest reads as stale, the group is aged out on the
 * very next render, the question is re-asked, and — because a motor group has
 * no card field able to answer it — it is re-asked for ever.
 */
function scopeFromGroup(group: MerchantGroup): AnswerScopeStamp {
  return {
    scopeDigest: scopeDigest(lineKeys(group.lines)),
    scopeLineCount: scopeLineCount(group),
    ruleVersion: EXPENSE_FORM_RULE_VERSION,
  };
}

/**
 * The scope for a group-scoped answer, derived from its OWN merchant group in
 * `proposals` — never from a card.
 *
 * ⚠️ A CARD IS THE WRONG SOURCE, not merely a less convenient one, and this
 * function exists so no branch can reach for one:
 *
 *  - A MOTOR group has no per-merchant card at all. `buildExpenseForm` pushes
 *    it onto `motorGroups` and `continue`s (lib/expense-form/build.ts), and
 *    the vehicle card that aggregates it is keyed on the VEHICLE id with
 *    `merchantKey: ""` fields — so `findFieldCard` misses it AND
 *    `form.cards.find(c => c.id === merchantKey)` returns nothing. Scoping
 *    from a card therefore stamped NOTHING for the everyday motor case, which
 *    is the defect this closes.
 *  - The aggregated vehicle card's `lines` are several groups' concatenated
 *    lines, so a digest over them could never match the single-group digest
 *    `splitByScope` computes — it would read stale immediately.
 *
 * Returns null when the id is not group-scoped (case-level or per-vehicle:
 * nothing goes stale, nothing is compared), or when this case has no proposal
 * for that merchant at all — a proposals-read outage or an unknown merchant,
 * where there is genuinely nothing to scope against and `null` is the honest
 * answer, per lib/expense-form/scope.ts's own contract.
 */
function scopeForGroupScopedAnswer(
  proposals: readonly Proposal[],
  questionId: string,
): AnswerScopeStamp | null {
  const merchantKey = groupScopedMerchantKey(questionId);
  if (merchantKey === null) return null;
  const proposal = proposals.find((p) => p.group.merchantKey === merchantKey);
  return proposal ? scopeFromGroup(proposal.group) : null;
}

/**
 * The scope for an answer settled by a field found on `card` whose question id
 * is NOT group-scoped — the vehicle card's `vehicle_private_use:<id>` and
 * `vehicle_finance_type:<id>` fields (`fields.ts`'s "vehicle" case also mints
 * a `vehicle_roster` field, but that kind is in `CASE_LEVEL_ANSWER_KINDS` and
 * `answerScope` returns `scope: null` for it long before reaching here, so it
 * can never arrive at this function).
 *
 * ⚠️ DIAGNOSTIC ONLY. `splitByScope` never looks at a non-group-scoped id, so
 * nothing ever compares this digest — which is exactly why the aggregation
 * over `card.groups` is acceptable HERE and nowhere else. A group-scoped id
 * must go through `scopeForGroupScopedAnswer` instead; the comment that used
 * to sit here claimed this call "covers both the ordinary one-group card and
 * the aggregated vehicle card", and that claim is what invited scoping a real
 * group from a card.
 */
function scopeFromCard(card: ExpenseCard): AnswerScopeStamp {
  return {
    scopeDigest: scopeDigest(lineKeys(card.lines)),
    scopeLineCount: card.groups.reduce((sum, g) => sum + scopeLineCount(g), 0),
    ruleVersion: EXPENSE_FORM_RULE_VERSION,
  };
}

/**
 * Is this answer answerable right now, and if so, what scope should it be
 * stamped with?
 *
 * VISIBILITY IS AUTHORITATIVE HERE — the client reveals fields live for
 * responsiveness only; without this a group answered "None for work" could
 * still carry a work amount, and the stored claim would not match the answer
 * the subbie gave.
 *
 * `form` is rebuilt by the caller with `answer` ALREADY INCLUDED among the
 * answers it was built from. That is deliberate, not an oversight: a
 * `group_work_amount` and the confirmation ("some") it depends on are two
 * separate saves — the confirmation is read back under whichever kind the
 * proposal's confidence asks for, `confirm_batch` for a high-confidence
 * proposal or `confirm_group` otherwise (`confirmQuestionIdForOutcome`,
 * lib/expense-form/build.ts) — and `priorAnswersForGroup` only reads "some"
 * back once a `group_work_amount` answer EXISTS, so judging visibility off
 * the state BEFORE this save would refuse the very answer that completes the
 * pair, forever. Judging it off the state that RESULTS from this save is
 * what makes that pair resolvable at all — a genuinely wrong answer (a group
 * already answered "None") still fails, because its own prior confirmation
 * already disagrees regardless of what is added.
 *
 * Also enforces the money bounds `isValidAnswer` cannot: a shape check has no
 * visibility into the group total.
 *
 * `askable` runs `buildQuestions` over the same `(proposals, locks,
 * knownVehicles)` the caller built `form` from, but over a DIFFERENT answer
 * set — it differs from the form's in THREE ways, all load-bearing:
 *
 *  1. `answer` is NOT folded in. This is the state the runner rendered the
 *     question against; folding the just-posted answer in would mark its own
 *     question answered, so the check meant to admit it would refuse it.
 *  2. Whatever is ALREADY STORED under the id being asked about is removed
 *     too. Without that the check is "is it outstanding", which a RE-answer
 *     can never satisfy — `buildQuestions` rightly stops asking a question
 *     once it has an answer — so every correction to an apportionment on a
 *     fieldless card 400ed permanently.
 *  3. It is SCOPE-FILTERED (`splitByScope`). The rendering surfaces filter,
 *     so an unfiltered set here let the route and the customer's screen
 *     disagree about what was still being asked.
 *
 * It is the legitimacy test for a `group_work_amount`/`apportionment` miss
 * below: see that branch's comment for why a "does a card exist" proxy is
 * wrong on its own, and why (2) cannot widen the refusal set beyond
 * `apportionment` — `buildQuestions` mints no `group_work_amount` question for
 * this probe to find, answered or not.
 *
 * `proposals` is here for one reason only: a group-scoped answer's scope comes
 * from its own merchant group, never from a card. See
 * `scopeForGroupScopedAnswer`.
 */
function answerScope(
  form: ExpenseForm,
  askable: (questionId: string) => boolean,
  proposals: readonly Proposal[],
  answer: Answer,
  fullWorkCorrection: "none" | "paired" | "restoring" = "none",
): { ok: true; scope: AnswerScopeStamp | null } | { ok: false } {
  if (CASE_LEVEL_ANSWER_KINDS.has(answer.kind)) {
    // No group to be scoped to — null correctly means "scope unknown", per
    // lib/expense-form/scope.ts's own contract.
    return { ok: true, scope: null };
  }

  // The scope this answer must carry if it is allowed, computed the SAME way
  // for both branches below and from the SAME source — its own merchant
  // group. Null for a per-vehicle id, or for a merchant this case has no
  // proposal for.
  const groupScope = scopeForGroupScopedAnswer(proposals, answer.questionId);

  const found = findFieldCard(form, answer.questionId);
  if (!found) {
    // ⚠️ NOT a blanket allow for `group_work_amount`/`apportionment` — see
    // `findFieldCard`'s doc for the two tests, BOTH required, before
    // refusing. `refusalMerchantKey` is null for every other kind, so this
    // whole block is a no-op for them — they keep the generic allow below.
    //
    // ⛔ THE REFUSAL SET IS NARROWER THAN THE SCOPE SET, DELIBERATELY. It is
    // derived from `refusalMerchantKey` (two kinds) and NOT from
    // `groupScope` (five prefixes), so stamping a scope for a
    // `confirm_batch`/`confirm_group` miss below does not make one refusable
    // here. See `refusalMerchantKey`'s own doc.
    const merchantKey = refusalMerchantKey(answer);
    const card =
      merchantKey !== null
        ? (form.cards.find((c) => c.id === merchantKey) ?? null)
        : null;
    // After All personal, old line exclusions can temporarily make the
    // just-accepted group look excluded during this pre-save rebuild. Its
    // ordinary fields disappear, but a paired full-amount correction must be
    // allowed so the old partial amount can be replaced atomically.
    if (
      fullWorkCorrection === "restoring" &&
      answer.kind === "group_work_amount" &&
      card !== null &&
      canPostGroupWorkAmount(card.presentationCategory) &&
      answer.workPence === card.statementTotalPence
    ) {
      return { ok: true, scope: groupScope };
    }
    if (card !== null && !askable(answer.questionId)) {
      return { ok: false };
    }
    // ⚠️ STAMP A REAL SCOPE FOR ANY GROUP-SCOPED ANSWER — not `scope: null`,
    // and NOT conditioned on a card being found. Persisting
    // `scope_digest: null` was the defect this branch kept having, one step
    // further downstream each time it was patched: `splitByScope` reads a
    // PRESENT key with a null digest as "predates the scope columns", so the
    // group is stale on the very NEXT render, `deriveReviewSurface` re-asks
    // the question, the card has no field able to answer it, the runner asks
    // it again, and the re-answer saves with a null scope again —
    // `questions.length > 0` stays true for ever and the customer can never
    // authorise their return.
    //
    // ⚠️ THE MOTOR CASE IS WHY "a card was found" WAS THE WRONG CONDITION,
    // and motor is the everyday case, not a corner: a motor group has NO
    // per-merchant card (`build.ts` aggregates it onto the vehicle card,
    // whose id is the vehicle's), so `confirm_batch:<key>` and
    // `apportionment:<key>` both persisted unscoped. Reachable with one van
    // on actuals and one fuel merchant.
    return { ok: true, scope: groupScope };
  }

  const { card, field } = found;
  const visible = visibleCardFields(card.fields, priorFromCard(card)).some(
    (f) => f.id === field.id,
  );
  if (
    !visible &&
    !(
      fullWorkCorrection !== "none" &&
      answer.kind === "group_work_amount" &&
      answer.workPence === card.statementTotalPence
    )
  )
    return { ok: false };

  // A work part cannot exceed what was actually spent — otherwise the stored
  // claim would not match the answer the subbie gave. `isValidAnswer` cannot
  // check this: it never sees the group total.
  if (
    answer.kind === "group_work_amount" &&
    answer.workPence > card.statementTotalPence
  ) {
    return { ok: false };
  }

  // The group's own scope wins wherever there is one; `scopeFromCard` covers
  // only the vehicle card's per-vehicle field ids, which nothing compares.
  return { ok: true, scope: groupScope ?? scopeFromCard(card) };
}

export async function POST(request: Request) {
  // BOTH GATES FIRST, before the session is even read.
  //
  // CUSTOMER_DASHBOARD_ENABLED: both /dashboard pages notFound() on this flag,
  // and this route is the only write behind them. Without it, "the customer
  // dashboard is dark" meant the screens were hidden while any signed-in user
  // with a matching lead could still write permanent, trigger-protected rows
  // into question_submissions. The repo's convention is that the flag 404s
  // the API too — every /api/admin/* route (14 of them) 404s on its flag inside
  // requireAdminApi() before anything else happens.
  //
  // EXPENSE_TAXONOMY_SIGNED_OFF: spec §12 — "the flow refuses outright". This
  // route records the ANSWERS every downstream claim will be built from (no
  // `Confirmed` is minted at runtime yet — nothing calls `applyAnswers` outside
  // its tests), so if the taxonomy sign-off were ever withdrawn it must stop
  // recording answers against an unsigned taxonomy rather than carry on. Inert
  // while the
  // flag is true, which is exactly the posture the other sign-off gates keep.
  //
  // EXPENSE_TAXONOMY_SIGNED_OFF gates BOTH ownership branches; the dashboard
  // flag gates only the session one — see the per-branch check below for why
  // the token branch must not ride it.
  //
  // A 404, not a 403: this route must not confirm that it exists while it is
  // off.
  if (!EXPENSE_TAXONOMY_SIGNED_OFF) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  let body: {
    ownership?: unknown;
    leadId?: unknown;
    answer?: unknown;
    /** The confirm+amount pair only — see `parseAnswerPair`. */
    answers?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  // ⚠️ THE BODY IS NOW PARSED BEFORE THE SESSION GATE, because the body is what
  // says WHICH gate applies. A signed-out caller sending a well-formed session
  // request still gets the same 401 it always did; only a malformed body now
  // reports 400 before 401, which discloses nothing either way.
  //
  // ⚠️ THE `?? { kind: "session", leadId }` FALLBACK IS A DEPLOY-WINDOW SHIM,
  // not a second supported shape. Both client posters send `ownership` as of
  // this change, but a tab holding the previous bundle across a deploy would
  // otherwise 400 on every answer until the customer reloaded. Safe because it
  // resolves to the SAME re-derivation the session branch has always done —
  // it grants no path the explicit discriminant does not. Delete it once no
  // pre-deploy bundle can still be open (a day is ample).
  const legacyLeadId = typeof body.leadId === "string" ? body.leadId : "";
  const ownership: AnswerOwnership | null =
    parseAnswerOwnership(body.ownership) ??
    (legacyLeadId ? { kind: "session", leadId: legacyLeadId } : null);
  if (!ownership) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  // ⚠️ `answers` IS CHECKED FIRST AND NEVER FALLS BACK TO `answer`. A body
  // carrying an `answers` field that is not a well-formed pair is a 400 in its
  // own right, so a client bug that mangles the array cannot degrade into
  // persisting HALF the pair — the confirmation alone, which reads back as ALL.
  const answerPair =
    body.answers === undefined ? null : parseAnswerPair(body.answers);
  if (body.answers !== undefined && !answerPair) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const rosterInput =
    !answerPair && isValidRosterInput(body.answer) ? body.answer : null;
  // A work-use draft (Task 13): converted to a private-use `Answer` below,
  // never accepted as one directly — `isValidAnswer` already refuses both
  // draft kinds outright, exactly like `vehicle_roster`.
  const workUseDraft =
    !answerPair && !rosterInput && isValidWorkUseDraft(body.answer)
      ? body.answer
      : null;
  if (
    !answerPair &&
    !rosterInput &&
    !workUseDraft &&
    !isValidAnswer(body.answer)
  ) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  // ==========================================================================
  //  THE OWNERSHIP BRANCH — the only place the two proofs differ.
  // ==========================================================================
  //
  // Each branch must leave the same four facts behind, and NOTHING below this
  // point may consult `ownership` again: the lead, the tax year, which owner
  // the per-person artefacts belong to, and who (if anyone) is attributable for
  // the answer. Everything after is identical for both callers, which is what
  // stops the two paths drifting on validation, the visibility refusal or the
  // method lock.
  let leadId: string;
  let taxYear: string | null;
  let artefactOwner: ArtefactOwner;
  /** NULL on the token path — nobody's identity has been proved. */
  let answeredByProfileId: string | null;

  switch (ownership.kind) {
    case "session": {
      // The dashboard flag gates THIS branch only. Both /dashboard pages
      // notFound() on it and this is the only write behind them, so without it
      // "the customer dashboard is dark" meant the screens were hidden while
      // any signed-in user with a matching lead could still write permanent,
      // trigger-protected rows.
      if (!CUSTOMER_DASHBOARD_ENABLED) {
        return NextResponse.json({ error: "not_found" }, { status: 404 });
      }

      // Session AND assurance level. The 401 body is this route's own published
      // contract, so the gate reports signed-out without dictating one; a caller
      // who owes a second factor gets 403, because they ARE authenticated.
      const gate = await requireCustomerApiSession();
      if (gate.status === "signed-out") {
        return NextResponse.json({ error: "unauthorized" }, { status: 401 });
      }
      if (gate.status === "mfa-required") return gate.response;
      const { profile } = gate;

      // Re-derive from the VERIFIED session email — never from anything in this
      // request. profile.email can itself be null (a signed-in user with no
      // verified address on the profile row); findAdoptableCases would refuse an
      // empty string anyway, but short-circuiting here keeps that call's contract
      // ("email must be the caller's own verified address") visibly honoured
      // rather than relying on the callee to reject an empty one.
      const cases = profile.email
        ? await findAdoptableCases(profile.email)
        : [];
      const ownedCase = cases.find((c) => c.leadId === ownership.leadId);
      if (!ownedCase) {
        // 404, not 403: this must not confirm or deny that the claimed lead
        // exists at all, only that it isn't reachable from this session.
        return NextResponse.json({ error: "not_found" }, { status: 404 });
      }

      // A verified session has just proved it owns this case, which is the
      // exact moment lead-scoped artefacts become promotable. Idempotent, and
      // it runs BEFORE the roster is read below so a vehicle declared on the
      // token surface is visible to `ownsVehicle` on this very request —
      // otherwise the first answer after signing in would 404 against a
      // vehicle the customer can see on screen.
      //
      // A failed promotion is deliberately NOT fatal: the artefacts stay
      // lead-scoped, the next request retries, and refusing the answer would
      // punish the customer for our write failure.
      await promoteLeadArtefacts(ownedCase.leadId, profile.id);

      leadId = ownedCase.leadId;
      taxYear = ownedCase.taxYear;
      artefactOwner = { kind: "profile", profileId: profile.id };
      answeredByProfileId = profile.id;
      break;
    }
    case "token": {
      // ⛔ NO DASHBOARD FLAG HERE. This branch serves /upload/[token], which is
      // not the dashboard and must not go dark when the dashboard does — the
      // campaign journey ends on the token surface. EXPENSE_TAXONOMY_SIGNED_OFF
      // above is the gate that actually protects the regulated claim, and it
      // covers both branches.
      //
      // ⛔ AND NO SESSION. Deliberate: requiring one here would reintroduce the
      // email round-trip this whole surface exists to remove.
      const resolved = await getCisDocumentStore().findLeadForUnexpiredToken(
        ownership.token,
      );
      if (!resolved) {
        // The SAME 404 an unowned case gets. `findLeadForUnexpiredToken`
        // already collapses unknown / expired / bogus into one null, and this
        // keeps that property: nothing here reveals which it was.
        return NextResponse.json({ error: "not_found" }, { status: 404 });
      }

      // ⛔ `body.leadId` IS NOT READ ON THIS PATH, and `parseAnswerOwnership`
      // does not carry one through either. The lead comes from the token and
      // only from the token — that is the single thing standing between this
      // branch and writing an answer onto a stranger's tax case.
      leadId = resolved;
      taxYear = await getLeadStore().taxYearFor(resolved);
      // Lead-scoped, never profile-scoped. A token proves the CASE, never the
      // PERSON — see lib/live-questions/owner.ts.
      artefactOwner = { kind: "lead", leadId: resolved };
      // Nobody's identity has been proved, so nobody is attributable. Recorded
      // as NULL rather than guessed at from the lead's (unverified) email.
      answeredByProfileId = null;
      break;
    }
  }

  // REJECT rather than default when the lead has no tax year on file — never
  // guess. `leads.tax_year` is optional at capture (lib/leads/store.ts), so
  // this is a real, not hypothetical, gap: silently stamping the current
  // TAX_YEAR onto this answer (and, worse, onto the method-choice entry's
  // firstTaxYear — the sole record of which year a mileage-vs-actuals
  // choice was locked for) would be invisible in the UI, since taxYear is
  // never shown, and a subbie can legitimately be claiming several years
  // back. This repo has already been bitten by exactly this class of bug:
  // app/api/prepared-return/route.ts 400s rather than guessing a tax year
  // for the same reason ("a wrong-year return that looks perfectly filled
  // in"). A distinct machine-readable reason, not the 404 above — this is a
  // different condition, and conflating them would hide it. The real fix is
  // upstream: leads.tax_year should be non-null by capture; this reject just
  // makes that gap visible instead of silently wrong.
  if (!taxYear) {
    return NextResponse.json(
      { error: "lead_missing_tax_year" },
      { status: 400 },
    );
  }

  const store = getLiveQuestionStore();

  // THE VEHICLES THIS OWNER ACTUALLY OWNS — re-derived from the owner the
  // branch above established, never read from the request. Every vehicle id
  // below is checked against this set, for the same reason the lead is
  // re-derived: an unchecked id would let a caller write a regulated method
  // choice, or attribute their fuel, against a stranger's vehicle.
  const ownedVehicles = await store.listVehicles(artefactOwner);
  const ownsVehicle = (id: string) => ownedVehicles.some((v) => v.id === id);
  const ownedVehicle = (id: string) => ownedVehicles.find((v) => v.id === id);
  // Hoisted out of the motor_method-only check below: the visibility/scope
  // rebuild further down also needs this person's locks (buildExpenseForm's
  // `locks` input), and fetching it once serves both rather than reading it
  // twice.
  const existingLocks = await store.listMethodLocks(artefactOwner);

  // ⚠️ ONE OR TWO, THREADED AS AN ARRAY so everything below runs ONCE over
  // whatever this request carries rather than gaining a second copy for the
  // pair. Length 2 only for the confirm+amount pair, whose two kinds are
  // neither roster, draft, nor vehicle-scoped.
  let answers: readonly Answer[];
  if (answerPair) {
    answers = answerPair;
  } else if (rosterInput) {
    // Mint a row for each vehicle the customer has just named, and keep the
    // ones they picked from their own history. The stored answer carries only
    // server-minted ids.
    const resolved: Vehicle[] = [];
    for (const entry of rosterInput.vehicles) {
      if (entry.id !== null) {
        const owned = ownedVehicle(entry.id);
        if (!ownsVehicle(entry.id) || !owned) {
          return NextResponse.json({ error: "not_found" }, { status: 404 });
        }
        // The KIND comes from the stored row, never from the request. It
        // decides whether HMRC's car-and-van mileage rate may be applied at
        // all, so letting a body re-declare an existing motorcycle as a van
        // would be a way to buy the 45p rate — the exact over-claim this
        // question exists to prevent. The label is the customer's own words
        // and is theirs to change; the kind is a regulated fact about the
        // vehicle and is not.
        resolved.push({
          id: entry.id,
          label: entry.label.trim(),
          kind: owned.kind,
        });
        continue;
      }
      const created = await store.createVehicle(
        artefactOwner,
        entry.label.trim(),
        entry.kind,
        leadId,
        taxYear,
      );
      if (!created) {
        return NextResponse.json({ error: "save_failed" }, { status: 500 });
      }
      resolved.push(created);
    }
    answers = [
      {
        questionId: rosterInput.questionId,
        kind: "vehicle_roster",
        vehicles: resolved,
      },
    ];
  } else if (workUseDraft) {
    // Convert FIRST, then fall through to the SAME ownsVehicle check every
    // other vehicle-scoped kind already runs below — `vehicle_private_use` is
    // already in that list, so converting before checking reuses it rather
    // than adding a second copy of it.
    answers = [answerFromWorkUseDraft(workUseDraft)];
  } else {
    // Narrowed by the isValidAnswer check above; answerPair/rosterInput/
    // workUseDraft being null are the only other branches those checks permit.
    answers = [body.answer as Answer];
  }

  for (const answer of answers) {
    if (
      (answer.kind === "motor_method" ||
        answer.kind === "vehicle_attribution" ||
        answer.kind === "missing_vehicle_costs" ||
        answer.kind === "vehicle_private_use" ||
        answer.kind === "van_details" ||
        answer.kind === "vehicle_acquisition" ||
        answer.kind === "vehicle_co2" ||
        answer.kind === "vehicle_new_and_unused" ||
        answer.kind === "vehicle_finance_type" ||
        answer.kind === "vehicle_finance_owner_option") &&
      !ownsVehicle(answer.vehicleId)
    ) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    if (answer.kind === "van_details") {
      if (ownedVehicle(answer.vehicleId)?.kind !== "van") {
        return NextResponse.json({ error: "not_found" }, { status: 404 });
      }
      if (answer.boughtMonth !== null && answer.boughtMonth !== "before") {
        const startYear = Number(taxYear.slice(0, 4));
        const [year, month] = answer.boughtMonth.split("-").map(Number);
        const inYear =
          (year === startYear && month >= 4) ||
          (year === startYear + 1 && month <= 3);
        if (!inYear) {
          return NextResponse.json({ error: "bad_request" }, { status: 400 });
        }
      }
    }
  }

  // ⚠️ READ BEFORE THE METHOD LOCK IS WRITTEN, and that ordering is the whole
  // point of reading it here rather than beside its use below.
  //
  // A `motor_method` answer writes a PERMANENT, append-only mileage-vs-actuals
  // lock (`saveMethodLock`, a few lines down). If this read were left where it
  // is used, a failed scopes read would 503 AFTER that lock had committed: the
  // customer is told the save failed, retries with the other method, and gets
  // a 409 `method_locked` for ever — for a choice they were told was not
  // recorded. Hoisting the read costs nothing and makes the refusal come
  // before the only irreversible write on this path.
  //
  // ⚠️ THE 503 STAYS A REFUSAL — do not weaken it to a fail-open.
  // lib/live-questions/store.ts's `listAnswerScopes` returns `null` ONLY on a
  // failed read, never for "no answers" (that is an empty map), and its doc
  // requires every caller to refuse: "we could not read what these answers
  // were about" must never be treated as "they have no scope", which would
  // apply every stored answer as still current and reopen the claim-widening
  // defect. `POST /api/dashboard/authorize` already returns this same
  // `answer_scopes_unavailable` 503.
  const answerScopes = await store.listAnswerScopes(leadId);
  if (answerScopes === null) {
    return NextResponse.json(
      { error: "answer_scopes_unavailable" },
      { status: 503 },
    );
  }

  // THE LOCK IS ENFORCED HERE, and this is the only place it can be.
  //
  // Under the old per-person key the lock was enforced by SILENCE — questions.ts
  // simply stopped asking once a choice existed. It cannot be now: the method
  // question is asked every year to collect that year's mileage (see the
  // Question type), so the route has to be the thing that refuses a contradicting
  // method. Without this, a subbie re-answering "actual costs" for a van locked
  // to mileage would write a second lock row; the store would keep ignoring it
  // (earliest-per-vehicle wins), so his answer and his claim would silently
  // disagree — the claim right, the screen wrong, and nothing to show which.
  //
  // gov.uk: "Once you use the flat rates for a vehicle, you must continue to do
  // so as long as you use that vehicle for your business."
  for (const answer of answers) {
    if (answer.kind === "motor_method") {
      const locked = existingLocks.find(
        (l) => l.vehicleId === answer.vehicleId,
      );
      if (locked && locked.method !== answer.method) {
        return NextResponse.json(
          { error: "method_locked", lockedMethod: locked.method },
          { status: 409 },
        );
      }
      // ⛔ NO NEW MILEAGE (Rich, 22 Sep 2026). Refused HERE and not only in the
      // UI, because a `motor_method` answer WRITES A LOCK: a crafted request
      // would bind a vehicle to mileage for as long as the subbie uses it, and
      // gov.uk gives us no way back out of that.
      //
      // ⚠️ `!locked` IS THE WHOLE CONDITION, and widening it would break the
      // same rule from the other side. A vehicle ALREADY on mileage cannot be
      // moved to actual costs, so it must keep answering "mileage" every year
      // to record that year's miles. This refuses the first such answer for a
      // vehicle, never the next one.
      if (
        !locked &&
        answer.method === "mileage" &&
        !MILEAGE_OPEN_TO_NEW_VEHICLES
      ) {
        return NextResponse.json(
          { error: "mileage_withdrawn" },
          { status: 409 },
        );
      }
    }
  }

  // THE VISIBILITY REFUSAL. Rebuild the SAME form the customer's screen is
  // built from, from data this route already loads, with `answer` folded into
  // the answers it reads back — see `answerScope`'s doc for why the fold-in is
  // necessary rather than checking the pre-save state. Any read failure here
  // degrades `proposals` to empty (never blocks a save on a proposals-read
  // outage) — a merchant-scoped answer whose card cannot be located that way
  // simply falls through `findFieldCard`'s "not found" branch, same as a kind
  // the form doesn't render at all.
  const storedAnswers = await store.listAnswers(leadId);
  const previousAnswersById = new Map<string, Answer>(
    storedAnswers.map((answer) => [answer.questionId, answer]),
  );
  // A merchant-wide personal answer replaces payment-level choices. Its
  // reversal must do the same, including for both passes of an answer pair.
  const resetLineDecisionsFor = new Set<string>();
  for (const answer of answers) {
    if (answer.kind !== "confirm_batch" && answer.kind !== "confirm_group")
      continue;
    const previous = previousAnswersById.get(answer.questionId);
    const wasPersonal =
      (previous?.kind === "confirm_batch" ||
        previous?.kind === "confirm_group") &&
      !previous.accepted;
    if (
      answer.accepted &&
      !wasPersonal &&
      answer.selectedLineKeys === undefined
    )
      continue;
    const merchantKey = groupScopedMerchantKey(answer.questionId);
    if (merchantKey !== null) resetLineDecisionsFor.add(merchantKey);
  }
  for (const answer of answers) {
    if (
      answer.kind === "additional_expenses" &&
      !validateManualCostAnswer(
        answer,
        taxYear,
        ownedVehicles,
        methodsFromAnswers(storedAnswers),
      )
    ) {
      return NextResponse.json({ error: "bad_request" }, { status: 400 });
    }
  }
  const proposalsResult = await loadCaseProposals(leadId, {
    allowIncompleteForQuestions: true,
  });
  // ⚠️ THE PER-LINE DECISIONS THE REBUILD BELOW MUST SEE. `buildExpenseForm`
  // and the `askableQuestion` probe both decide whether a question is still
  // open, and `buildQuestions` asks `vehicle_attribution` for a group only some
  // of whose LINES are motor spend — so without this map this route's notion of
  // "outstanding" disagrees with the screen the customer is looking at, and a
  // legitimate answer 400s as `not_answerable`.
  //
  // ⚠️ A FAILED READ DEGRADES TO EMPTY HERE, DELIBERATELY, and this is the ONE
  // place in the chain that does. This is the visibility refusal, not a figure:
  // it decides whether an answer the customer has already given is recorded at
  // all, and `proposals` a few lines above degrades the same way for the same
  // reason. Refusing the write on OUR read failure costs the customer their
  // answer; the money paths (`caseFigureFrom`'s callers) all refuse instead,
  // because there the cost of carrying on is a wrong figure.
  const dispositions =
    (await getDispositionStore().listDispositions(leadId)) ?? new Map();
  const proposals =
    proposalsResult.kind === "ready" ? proposalsResult.proposals : [];
  for (const answer of answers) {
    if (
      (answer.kind !== "confirm_batch" && answer.kind !== "confirm_group") ||
      answer.selectedLineKeys === undefined
    )
      continue;
    const merchantKey = groupScopedMerchantKey(answer.questionId);
    const proposal = proposals.find(
      (item) => item.group.merchantKey === merchantKey,
    );
    const validKeys = proposal
      ? new Set(dispositionKeys(proposal.group.lines))
      : null;
    const selectedCategory = proposal
      ? effectiveCategory(proposal.outcome, answer)
      : null;
    if (
      !validKeys ||
      selectedCategory === "motor_and_fuel" ||
      selectedCategory === "phone_and_internet" ||
      answer.selectedLineKeys.some((key) => !validKeys.has(key))
    ) {
      return NextResponse.json({ error: "bad_request" }, { status: 400 });
    }
  }
  // ⚠️ BOTH MEMBERS OF A PAIR ARE FOLDED IN, and the pair is then judged
  // against THIS one form. Judged member-by-member against the pre-request
  // state instead, the amount is invisible — `work_amount_minor` is revealed
  // by `business_use === "some"`, which `priorAnswersForGroup` only
  // reconstructs from the confirmation PLUS an amount — so the pair would be
  // refused exactly as the sequential amount-first POST is.
  const form = buildExpenseForm({
    proposals,
    answers: [...storedAnswers, ...answers],
    locks: existingLocks,
    knownVehicles: ownedVehicles,
    dispositions,
    taxYear,
  });
  // ⚠️ SCOPE-FILTERED, NOT the raw `storedAnswers` — this must match what
  // `deriveReviewSurface` (lib/expense-form/review-surface.ts) actually
  // rendered the runner against, or the two disagree about what is
  // "outstanding" and a customer can be permanently stranded. It used to say
  // "matching what the runner actually rendered this question against"
  // while reading UNFILTERED answers — false, because the runner renders
  // against the SCOPE-FILTERED set: a group-scoped answer with a null or
  // stale scope digest reads as answered here but re-asked there, so this
  // route's own "is it still outstanding?" check (`answerScope`, below)
  // disagreed with the screen the customer was actually looking at.
  // `answerScopes` was read (and its failure refused) above the method-lock
  // write — see the comment there for why that ordering matters.
  const { inScope: scopedStoredAnswers } = splitByScope(
    storedAnswers,
    proposals,
    answerScopes,
  );
  // ⚠️ WOULD THE DERIVER ASK THIS QUESTION AT ALL, ignoring whatever is already
  // stored under its own id? The legitimacy signal `answerScope`'s
  // miss-branch refusal turns on — see its doc for both halves of that test.
  //
  // ⚠️ IGNORING THE ANSWER IS THE WHOLE POINT, and the same probe
  // `editableAnswers` (lib/live-questions/editable-answers.ts) performs for
  // exactly the same reason: to ask what the deriver WOULD want for this id.
  // The previous version tested plain outstandingness against
  // `scopedStoredAnswers`, which is right for a FIRST save (nothing stored, so
  // the question is genuinely outstanding) and wrong for a RE-answer: by then
  // the answer is on record, `buildQuestions` correctly stops asking, and a
  // correction the `ChangeAnswerPanel` was still offering 400ed for ever.
  //
  // ⚠️ THIS REBUILD IS PRE-SAVE. Neither `answers` (this request's) nor a
  // widened set is folded in: folding them would mark their own questionIds
  // answered, which is the failure this probe already removes by hand for the
  // single id it is asked about.
  const askableQuestion = (id: string): boolean =>
    buildQuestions(
      proposals,
      scopedStoredAnswers.filter((a) => a.questionId !== id),
      existingLocks,
      ownedVehicles,
      // ⚠️ THE SAME MAP `buildExpenseForm` was given above. This probe and that
      // form are compared against each other by `answerScope`, so handing them
      // different maps would make the route refuse an answer its own rebuilt
      // form says is open.
      dispositions,
    ).some((q) => q.id === id);

  // ⛔ EVERY MEMBER IS JUDGED BEFORE ANY IS SAVED. A refusal on either half of
  // a pair must insert NEITHER: a stored `confirm{accepted:true}` with no
  // amount reads back as ALL, so a half-landed pair claims the group's full
  // total from a customer who declared part of it.
  const saveInputs: SaveAnswerInput[] = [];
  for (const answer of answers) {
    const pairedFullWorkCorrection =
      answerPair !== null &&
      answer === answerPair[1] &&
      answer.kind === "group_work_amount" &&
      (answerPair[0].kind === "confirm_batch" ||
        answerPair[0].kind === "confirm_group") &&
      answerPair[0].accepted;
    const answerability = answerScope(
      form,
      askableQuestion,
      proposals,
      answer,
      pairedFullWorkCorrection
        ? resetLineDecisionsFor.has(answer.merchantKey)
          ? "restoring"
          : "paired"
        : "none",
    );
    if (!answerability.ok) {
      // ⚠️ THE SINGLE-`answer` BODY'S 400 STAYS EXACTLY
      // `{error:"not_answerable"}` — that is this route's published contract
      // and every other control on the questions page reads it. A pair adds
      // `questionId` because a two-member request is the only one that has to
      // say WHICH member was refused.
      return NextResponse.json(
        answerPair
          ? { error: "not_answerable", questionId: answer.questionId }
          : { error: "not_answerable" },
        { status: 400 },
      );
    }

    const saveInput: SaveAnswerInput = {
      leadId,
      // NULL on the token path — see SaveAnswerInput.profileId. It is never
      // backfilled on a later sign-in: the table is append-only and the answer
      // really was given before any identity was proved.
      profileId: answeredByProfileId,
      taxYear,
      answer,
    };
    const field = form.cards
      .flatMap((card) => card.fields)
      .find((candidate) => candidate.questionId === answer.questionId);
    saveInput.prompt = field?.label ?? null;
    saveInput.questionVersion = form.ruleVersion;
    saveInput.choices = field?.options ?? null;
    // Stamped whenever there is a real group (or vehicle card) to scope
    // against — omitted entirely, not set to null, for a case-level answer or a
    // merchant this case has no proposal for, so a caller inspecting the exact
    // save payload sees no scope fields at all rather than three nulls.
    // ⚠️ The column still reads back as NULL either way (`listAnswerScopes`
    // returns `scope_digest ?? null` for every current row), and a NULL on a
    // GROUP-SCOPED id is what `splitByScope` treats as stale — which is why
    // `answerScope` above stamps from the merchant group rather than from a
    // card that may not exist.
    if (answerability.scope) {
      saveInput.scopeDigest = answerability.scope.scopeDigest;
      saveInput.scopeLineCount = answerability.scope.scopeLineCount;
      saveInput.ruleVersion = answerability.scope.ruleVersion;
    }
    saveInputs.push(saveInput);
  }

  // The in-memory adapter keeps its small independent stores. Production's
  // Supabase adapter waits until the line effects are ready and writes one row.
  if (!store.saveAnswersWithDispositions) {
    for (const answer of answers) {
      const lock = lockFromAnswer(answer, taxYear, new Date().toISOString());
      if (lock && !(await store.saveMethodLock(artefactOwner, lock))) {
        return NextResponse.json({ error: "save_failed" }, { status: 500 });
      }
    }
    const saved = answerPair
      ? await store.saveAnswers(saveInputs)
      : await store.saveAnswer(saveInputs[0]);
    if (!saved) {
      return NextResponse.json({ error: "save_failed" }, { status: 500 });
    }
  }

  // Build the line decisions implied by this group answer. The Supabase store
  // appends them with the answers in one submission; the in-memory test store
  // keeps the same projections in separate arrays.
  //
  // ⛔ WHICH ANSWERS QUALIFY is decided by `groupScopedMerchantKey`
  // (lib/expense-form/answer-scope.ts), the SAME check `scopeForGroupScopedAnswer`
  // above already runs to decide what to scope-stamp — both derive from the
  // one `groupScopedMerchantKey` accessor, so the set fanned out here can never
  // disagree with the set treated as group-scoped elsewhere in this route. A
  // case-level answer (turnover, disposal, use-of-home, every vehicle question)
  // has no merchant-group prefix at all and is skipped outright.
  const answersById = new Map<string, Answer>(
    [...storedAnswers, ...answers].map((a) => [a.questionId, a]),
  );

  // ⛔ READ BEFORE WRITING. An ordinary group re-answer must not overwrite a
  // per-line choice. An explicit All personal answer, or a return from it to
  // work, is the exception: those choices replace the earlier line decisions.
  //
  // Re-answering a merchant's confirmation is a supported gesture
  // (`ChangeAnswerPanel` / `editableAnswers`), and the fan-out below writes one
  // `decidedBy: "bulk"` row per line of the group. Reads are latest-wins, so
  // without this the second answer silently buried the first: a subbie who had
  // marked ONE £310 Screwfix payment "not for the business" got it stamped back
  // to `materials, 100%` by re-confirming Screwfix, the £310 returned to the
  // return, and the ledger then attributed that to them ("You changed this").
  // Nothing on any screen said so.
  //
  // A failed read refuses the production submission: without the earlier line
  // decisions, this request cannot safely decide which lines a group answer
  // may change. The in-memory stub has already saved its answer at this point.
  const existingDispositions = await getDispositionStore()
    .listDispositions(leadId)
    .catch(() => null);
  if (existingDispositions === null) {
    if (!store.saveAnswersWithDispositions)
      return NextResponse.json({ ok: true }, { status: 201 });
    return NextResponse.json(
      { error: "dispositions_unavailable" },
      { status: 503 },
    );
  }
  const allDispositionInputs: SaveDispositionInput[] = [];
  for (const answer of answers) {
    const merchantKey = groupScopedMerchantKey(answer.questionId);
    if (merchantKey === null) continue; // case-level or per-vehicle: no group to fan out over
    if (proposalsResult.kind !== "ready") continue; // no batch to key rows on
    const proposal = proposals.find((p) => p.group.merchantKey === merchantKey);
    if (!proposal) continue; // no known group for this merchant — nothing to key rows on

    // The SAME category-resolution logic every other reader of a group's
    // category goes through (lib/live-questions/effective-category.ts) —
    // never a second, hand-kept notion of "what category does this group
    // carry", which is exactly how `apply.ts` and `questions.ts` used to
    // disagree before that module existed.
    const decided = decidingAnswer(proposal, answersById);
    const effective = effectiveCategory(proposal.outcome, decided);
    const previousCategory = effectiveCategory(
      proposal.outcome,
      decidingAnswer(proposal, previousAnswersById),
    );
    // A confirm+amount pair is one request. Both fan-out passes must use the
    // new merchant category; the second must not restore a line's old one.
    const merchantCategoryChanged =
      effective !== previousCategory &&
      answers.some(
        (candidate) =>
          (candidate.kind === "confirm_batch" ||
            candidate.kind === "confirm_group") &&
          groupScopedMerchantKey(candidate.questionId) === merchantKey,
      );
    // Reclassifying into Food or Travel starts with no payments ticked. The
    // old category's bulk rows cannot silently become work trips or meals.
    // Individual inclusion decisions stay editable, but old categories cannot
    // survive a merchant-wide category change.
    const movedToPaymentSelection =
      merchantCategoryChanged &&
      effective === "travel_and_subsistence" &&
      previousCategory !== "travel_and_subsistence";
    // Named directly off THIS answer's own kind and value — never
    // re-derived from `apply.ts`'s downstream double-claim refusals (the
    // mileage lock, the use-of-home flat rate), which need vehicle/lock
    // state this fan-out has no reason to load and which nothing reads a
    // disposition's `exclusionReason` for yet. `declined` and
    // `never_allowable` are the only two reasons visible directly on the
    // group-scoped answer kinds this loop ever sees.
    const exclusionReason: ExclusionReason | null =
      (answer.kind === "confirm_batch" || answer.kind === "confirm_group") &&
      !answer.accepted
        ? "declined"
        : answer.kind === "deny_list_correction" && answer.category === null
          ? "never_allowable"
          : null;
    const category =
      exclusionReason ||
      (movedToPaymentSelection &&
        (answer.kind !== "confirm_batch" && answer.kind !== "confirm_group"
          ? true
          : answer.selectedLineKeys === undefined))
        ? null
        : effective;
    const selectedLineKeys =
      (answer.kind === "confirm_batch" || answer.kind === "confirm_group") &&
      answer.selectedLineKeys !== undefined
        ? new Set(answer.selectedLineKeys)
        : null;
    // ⛔ THE INVERSION GUARD LIVES IN THIS ONE HELPER — see its own doc for
    // why `apportionment` must be inverted (private use stored, work use
    // wanted) and `group_work_amount` must NOT be (already a work figure).
    const workUsePercent = workUsePercentFromAnswer(
      answer,
      proposal.group.totalPence,
    );

    const dispositionInputs: SaveDispositionInput[] = [];
    for (const lineKey of dispositionKeys(proposal.group.lines)) {
      const existing = existingDispositions.get(lineKey);
      const base = {
        leadId,
        profileId: answeredByProfileId,
        batchId: proposalsResult.batchId,
        lineKey,
        merchantKey,
        ruleVersion: EXPENSE_FORM_RULE_VERSION,
      };
      if (selectedLineKeys !== null) {
        const selected = selectedLineKeys.has(lineKey);
        dispositionInputs.push({
          ...base,
          category: selected ? category : null,
          workUsePercent: selected ? 100 : 0,
          exclusionReason: selected ? null : "declined",
          decidedBy: effective === "travel_and_subsistence" ? "line" : "bulk",
        });
        continue;
      }

      // ⛔ A `"line"` ROW'S CATEGORY IS NEVER OVERWRITTEN BY A GROUP ANSWER, AND
      // ITS SHARE IS CAPPED RATHER THAN LEFT ALONE. Two separate rules, and the
      // second one was missing.
      //
      // The category rule is the C1 fix: the narrower, payment-specific
      // statement wins, and the customer can change that one payment back in
      // the ledger, which is a gesture they can see.
      //
      // ⛔ THE SHARE RULE IS THE ORDERING THE CAP'S OWN JUSTIFICATION ASSUMES,
      // ENFORCED HERE BECAUSE HERE IS WHERE IT IS KNOWN. `reconcileGroupLines`
      // exempts a `"line"` row from the group-share cap on the reasoning that
      // such a row is "later and more specifically than the group answer it
      // departs from". On a FRESH CASE that is false, and every group is in
      // that state at first contact: no group answer exists yet, so the ledger
      // shows a line at 100%, a Save that changes nothing mints a cap-exempt
      // `"line"` row at 100, and the apportionment answered MINUTES LATER can
      // no longer reduce it. Six £100 payments at 40% private became a £400
      // claim against the group path's £360 — the same magnitude and the same
      // gesture as the defect the ledger's own reconciliation already closed,
      // arriving from the other side of the clock.
      //
      // At READ time the ordering cannot be recovered: `Answer` carries no
      // timestamp, and the `"bulk"` rows whose `decided_at` would proxy for one
      // are hidden by the latest-per-line read as soon as a `"line"` row
      // supersedes them. At WRITE time it is free — this answer IS the later
      // event, by construction — so the reduction is applied here.
      //
      // ⚠️ `Math.min`, SO IT REMAINS A CAP AND NOT AN OVERWRITE. A row BELOW the
      // group's share is the narrower statement and must survive: a subbie who
      // said one payment was 40% work keeps 40 when the group answer says 60.
      // Only a row ABOVE it moves, which is the stale direction.
      if (
        existing?.decidedBy === "line" &&
        !resetLineDecisionsFor.has(merchantKey)
      ) {
        const capped = movedToPaymentSelection
          ? 100
          : Math.min(existing.workUsePercent, workUsePercent);
        const lineCategory = movedToPaymentSelection
          ? null
          : merchantCategoryChanged && existing.category !== null
            ? effective
            : existing.category;
        // Nothing to say: the group answer does not reduce this line. Skipping
        // keeps a re-answer over an untouched group a genuine no-op rather than
        // appending a row per line per answer to an append-only table.
        if (
          capped === existing.workUsePercent &&
          lineCategory === existing.category
        )
          continue;
        dispositionInputs.push({
          ...base,
          category: lineCategory,
          exclusionReason:
            lineCategory === null ? existing.exclusionReason : null,
          workUsePercent: capped,
          // ⚠️ `"line"`, NOT `"bulk"`, AND THE CHOICE IS THE CATEGORY'S. This
          // row still carries a category the customer picked payment by
          // payment, so the ledger must keep saying "You changed this";
          // relabelling it "From your group answer" would tell them we had
          // overridden a choice we have in fact preserved. See the narrowed
          // rule on `decidedBy` in app/api/dashboard/dispositions/route.ts:
          // that route is the only place a `"line"` row is MINTED from fresh
          // input, and this is the only place one is REDUCED.
          decidedBy: "line",
        });
        continue;
      }

      dispositionInputs.push({
        ...base,
        category,
        workUsePercent,
        exclusionReason,
        decidedBy: "bulk",
      });
    }

    if (!store.saveAnswersWithDispositions) {
      if (dispositionInputs.length > 0) {
        try {
          await getDispositionStore().saveDispositions(dispositionInputs);
        } catch (error) {
          console.error("[dispositions] in-memory fan-out failed", error);
        }
      }
    } else {
      allDispositionInputs.push(...dispositionInputs);
    }
  }

  // The answer and every line effect are one immutable JSON submission.
  // A database refusal leaves neither part committed.
  if (store.saveAnswersWithDispositions) {
    if (
      !(await store.saveAnswersWithDispositions(
        saveInputs,
        allDispositionInputs,
      ))
    ) {
      return NextResponse.json({ error: "save_failed" }, { status: 500 });
    }
  }

  const savedRoster = answers.find(
    (answer) => answer.kind === "vehicle_roster",
  );
  return NextResponse.json(
    {
      ok: true,
      ...(savedRoster?.kind === "vehicle_roster" &&
      savedRoster.vehicles.length === 1
        ? { vehicleId: savedRoster.vehicles[0].id }
        : {}),
    },
    { status: 201 },
  );
}
