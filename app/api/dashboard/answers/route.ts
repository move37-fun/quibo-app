/**
 * POST /api/dashboard/answers — persist one live-question answer.
 *
 * TWO OWNERSHIP PROOFS, one write path. Called once per Answer produced by
 * components/dashboard/ExpenseFormPage.tsx or QuestionRunner.tsx: a single
 * individual question, or one call per merchant group out of the batch sweep —
 * this route has no "whole screen" shape to accept, deliberately, so it cannot
 * become the place a batch collapses back into one row.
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
 * against every one of the twenty-four `QuestionKind` values before it ever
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
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { splitByScope } from "@/lib/expense-form/answer-scope";
import { buildExpenseForm } from "@/lib/expense-form/build";
import { visibleCardFields } from "@/lib/expense-form/fields";
import {
  asWorkUsePercent,
  privateUsePercentFromWorkUse,
} from "@/lib/expense-form/percent";
import {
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
  isVehicleKind,
  lockFromAnswer,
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
  Question,
  VehicleWorkUseDraft,
} from "@/lib/live-questions/types";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

/**
 * Every Pence-typed field (`additionalPence`, `spentPence`) must be a
 * non-negative INTEGER, not merely a finite number. `live_question_answers` is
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
 * Shape-check an untrusted request body against the twenty-four `Answer` kinds.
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
      return typeof v.accepted === "boolean" && isValidCategory(v.category);
    case "place_unknown":
      return isValidCategory(v.category);
    // `null` means "not a business cost" here, not "no override" — see the
    // question kind's doc in lib/live-questions/types.ts.
    case "personal_spend":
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
    // An EMPTY array is valid and is how the card is closed. Each row needs a
    // non-blank label and whole pence — item and work cost are enough to save.
    case "additional_expenses":
      return (
        Array.isArray(v.items) &&
        v.items.every(
          (row: unknown) =>
            typeof row === "object" &&
            row !== null &&
            isNonEmptyString((row as Record<string, unknown>).label) &&
            ((row as Record<string, unknown>).label as string).trim().length >
              0 &&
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
 * plus `place_unknown`, `cash_withdrawal` and `personal_spend` — these last
 * three are themselves the group's OWN rescue/confirm answer, not a field a
 * PRIOR one reveals, so they must stay answerable regardless of what a card
 * currently renders. Both cases are handled the same way by the caller:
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
 *  2. The question is not currently OUTSTANDING — the SAME legitimacy
 *     signal `answerScope` already applies to card fields via
 *     `visibleCardFields`, and the one that matters for a
 *     `personal`/`unplaceable`/`never_allowable` group the customer has
 *     RESCUED into a category that needs apportioning: `pushApportionment`
 *     (lib/live-questions/questions.ts) asks exactly that
 *     `apportionment:<key>` question through the still-mounted runner,
 *     ahead of any card ever carrying a field for it. A "does a card exist"
 *     test ALONE cannot see this — the card exists (with `fields: []`) at
 *     the same time the runner is legitimately asking — so refusing on that
 *     alone stranded the customer with the question answerable from NO
 *     surface at all.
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
 * The merchant key a `group_work_amount` or `apportionment` answer belongs
 * to, or null for every other kind. `group_work_amount` carries its own
 * `merchantKey`; `apportionment`'s only lives in its `questionId` suffix
 * (`apportionment:<key>`, `lib/live-questions/types.ts` `questionId()`).
 *
 * Used by `answerScope` alone — see the warning on `findFieldCard` above for
 * why only these two kinds need this check at all.
 */
function groupScopedMerchantKey(answer: Answer): string | null {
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

/**
 * The scope to stamp for an answer settled by `card` — shared by both
 * branches of `answerScope` (a field found on the card, and a
 * `group_work_amount`/`apportionment` miss resolved to the card by merchant
 * key alone) so the digest/line-count computation cannot drift between them.
 * A stale/null scope on EITHER branch is the same defect: `splitByScope`
 * reads it as "predates the scope columns" and re-asks the group on the very
 * next render, with no card field able to answer it a second time.
 */
function scopeFromCard(card: ExpenseCard): {
  scopeDigest: string;
  scopeLineCount: number;
  ruleVersion: string;
} {
  return {
    // `card.lines` rather than a single group's `.lines`: a vehicle card
    // aggregates several merchant groups, and `ExpenseCard.lines` is
    // already defined as exactly their flattened concatenation (see its own
    // doc), so this covers both the ordinary one-group card and the
    // aggregated vehicle card with the same call.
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
 * `outstanding` is `buildQuestions` run over the SAME `(proposals, answers,
 * locks, knownVehicles)` the caller built `form` from (BEFORE `answer` is
 * folded in — unlike `form`, this is the state the runner rendered this
 * question against). It is the legitimacy test for a `group_work_amount`/
 * `apportionment` miss below: see that branch's comment for why a "does a
 * card exist" proxy is wrong.
 */
function answerScope(
  form: ExpenseForm,
  outstanding: readonly Question[],
  answer: Answer,
):
  | {
      ok: true;
      scope: {
        scopeDigest: string;
        scopeLineCount: number;
        ruleVersion: string;
      } | null;
    }
  | { ok: false } {
  if (CASE_LEVEL_ANSWER_KINDS.has(answer.kind)) {
    // No group to be scoped to — null correctly means "scope unknown", per
    // lib/expense-form/scope.ts's own contract.
    return { ok: true, scope: null };
  }

  const found = findFieldCard(form, answer.questionId);
  if (!found) {
    // ⚠️ NOT a blanket allow for `group_work_amount`/`apportionment` — see
    // `findFieldCard`'s doc for the two tests, BOTH required, before
    // refusing. `merchantKey` is null for every other kind, so this whole
    // block is a no-op for them — they keep the generic allow below.
    const merchantKey = groupScopedMerchantKey(answer);
    const card =
      merchantKey !== null
        ? (form.cards.find((c) => c.id === merchantKey) ?? null)
        : null;
    const stillOutstanding = outstanding.some(
      (q) => q.id === answer.questionId,
    );
    if (card !== null && !stillOutstanding) {
      return { ok: false };
    }
    // ⚠️ STAMP A REAL SCOPE WHEN A CARD WAS LOCATED — not `scope: null`. This
    // is the rescued-and-still-outstanding case: a `personal`/`unplaceable`/
    // `never_allowable` group rescued into a category that needs
    // apportioning gets a real card with `fields: []`, so `findFieldCard`
    // above missed even though the group IS genuinely answerable here.
    // Persisting `scope_digest: null` was the actual defect this branch used
    // to have: `splitByScope` reads a PRESENT key with a null digest as
    // "predates the scope columns" and re-asks the group on the very next
    // render — the card still has no field for it, so the runner asks
    // again, and the re-answer would arrive back at this SAME branch, where
    // the (now scope-aware) `outstanding` computation above would read the
    // first, null-scoped row as already answered and refuse the second POST
    // too, permanently. A real scope here means the group is never stale in
    // the first place, so there is no second POST to strand.
    return { ok: true, scope: card === null ? null : scopeFromCard(card) };
  }

  const { card, field } = found;
  const visible = visibleCardFields(card.fields, priorFromCard(card)).some(
    (f) => f.id === field.id,
  );
  if (!visible) return { ok: false };

  // A work part cannot exceed what was actually spent — otherwise the stored
  // claim would not match the answer the subbie gave. `isValidAnswer` cannot
  // check this: it never sees the group total.
  if (
    answer.kind === "group_work_amount" &&
    answer.workPence > card.statementTotalPence
  ) {
    return { ok: false };
  }

  return { ok: true, scope: scopeFromCard(card) };
}

export async function POST(request: Request) {
  // BOTH GATES FIRST, before the session is even read.
  //
  // CUSTOMER_DASHBOARD_ENABLED: both /dashboard pages notFound() on this flag,
  // and this route is the only write behind them. Without it, "the customer
  // dashboard is dark" meant the screens were hidden while any signed-in user
  // with a matching lead could still write permanent, trigger-protected rows
  // into live_question_answers. The repo's convention is that the flag 404s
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

  let body: { ownership?: unknown; leadId?: unknown; answer?: unknown };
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

  const rosterInput = isValidRosterInput(body.answer) ? body.answer : null;
  // A work-use draft (Task 13): converted to a private-use `Answer` below,
  // never accepted as one directly — `isValidAnswer` already refuses both
  // draft kinds outright, exactly like `vehicle_roster`.
  const workUseDraft =
    !rosterInput && isValidWorkUseDraft(body.answer) ? body.answer : null;
  if (!rosterInput && !workUseDraft && !isValidAnswer(body.answer)) {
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
  // TAX_YEAR onto this answer (and, worse, onto expense_method_locks'
  // first_tax_year — the sole record of which year a mileage-vs-actuals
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

  let answer: Answer;
  if (rosterInput) {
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
      );
      if (!created) {
        return NextResponse.json({ error: "save_failed" }, { status: 500 });
      }
      resolved.push(created);
    }
    answer = {
      questionId: rosterInput.questionId,
      kind: "vehicle_roster",
      vehicles: resolved,
    };
  } else if (workUseDraft) {
    // Convert FIRST, then fall through to the SAME ownsVehicle check every
    // other vehicle-scoped kind already runs below — `vehicle_private_use` is
    // already in that list, so converting before checking reuses it rather
    // than adding a second copy of it.
    answer = answerFromWorkUseDraft(workUseDraft);
  } else {
    // Narrowed by the isValidAnswer check above; rosterInput/workUseDraft
    // being null are the only other branches those checks permit.
    answer = body.answer as Answer;
  }

  if (
    (answer.kind === "motor_method" ||
      answer.kind === "vehicle_attribution" ||
      answer.kind === "missing_vehicle_costs" ||
      answer.kind === "vehicle_private_use" ||
      answer.kind === "vehicle_acquisition" ||
      answer.kind === "vehicle_co2" ||
      answer.kind === "vehicle_new_and_unused" ||
      answer.kind === "vehicle_finance_type" ||
      answer.kind === "vehicle_finance_owner_option") &&
    !ownsVehicle(answer.vehicleId)
  ) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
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
  if (answer.kind === "motor_method") {
    const locked = existingLocks.find((l) => l.vehicleId === answer.vehicleId);
    if (locked && locked.method !== answer.method) {
      return NextResponse.json(
        { error: "method_locked", lockedMethod: locked.method },
        { status: 409 },
      );
    }
  }

  // A motor_method answer also chooses the method LOCK, keyed on (person,
  // VEHICLE) per HMRC's published rule — see method-lock.ts. The store keeps only
  // the FIRST-chosen lock per vehicle, so re-answering with the SAME method
  // writes a harmless second row and never a silent override; a DIFFERENT method
  // was already refused above.
  const lock = lockFromAnswer(answer, taxYear, new Date().toISOString());
  if (lock) {
    const lockSaved = await store.saveMethodLock(artefactOwner, lock);
    if (!lockSaved) {
      return NextResponse.json({ error: "save_failed" }, { status: 500 });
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
  const proposalsResult = await loadCaseProposals(leadId);
  const proposals =
    proposalsResult.kind === "ready" ? proposalsResult.proposals : [];
  const form = buildExpenseForm({
    proposals,
    answers: [...storedAnswers, answer],
    locks: existingLocks,
    knownVehicles: ownedVehicles,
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
  // disagreed with the screen the customer was actually looking at. A failed
  // scopes read refuses outright (503), same posture as the render pages —
  // "we could not read what these answers were about" must never be treated
  // as "they have no scope", which would apply every stored answer as still
  // current.
  const answerScopes = await store.listAnswerScopes(leadId);
  if (answerScopes === null) {
    return NextResponse.json(
      { error: "answer_scopes_unavailable" },
      { status: 503 },
    );
  }
  const { inScope: scopedStoredAnswers } = splitByScope(
    storedAnswers,
    proposals,
    answerScopes,
  );
  // ⚠️ `scopedStoredAnswers` ALONE, NOT `[...storedAnswers, answer]` — the
  // PRE-save outstanding set. Folding `answer` in first would mark its own
  // questionId answered and remove it from `outstanding`, making every
  // legitimate `apportionment` answer read as illegitimate.
  const outstanding = buildQuestions(
    proposals,
    scopedStoredAnswers,
    existingLocks,
    ownedVehicles,
  );
  const answerability = answerScope(form, outstanding, answer);
  if (!answerability.ok) {
    return NextResponse.json({ error: "not_answerable" }, { status: 400 });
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
  // Stamped ONLY when a card was actually found (a genuine group-scoped
  // answer) — omitted entirely, not set to null, for a case-level answer or a
  // kind the new form doesn't render, so a caller inspecting the exact save
  // payload sees no scope fields at all rather than three nulls.
  if (answerability.scope) {
    saveInput.scopeDigest = answerability.scope.scopeDigest;
    saveInput.scopeLineCount = answerability.scope.scopeLineCount;
    saveInput.ruleVersion = answerability.scope.ruleVersion;
  }

  const saved = await store.saveAnswer(saveInput);
  if (!saved) {
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true }, { status: 201 });
}
