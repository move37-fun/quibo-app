/**
 * THE ONE DOOR. Composes Rich's page of cards from the same inputs the
 * question runner used.
 *
 * ⚠️ It CALLS `buildQuestions` internally rather than taking the outstanding set
 * as a parameter. There must stay exactly one definition of "which fact is still
 * missing": `editableAnswers` already sets that precedent by probing
 * `buildQuestions` instead of reconstructing question shapes, and a parameter
 * would let a caller hand in an outstanding set inconsistent with the answers.
 */

import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { Disposition } from "@/lib/dispositions/store";
import type { MerchantGroup, Proposal } from "@/lib/expense-categorize/types";
import { applyAnswers } from "@/lib/live-questions/apply";
import { isCashWithdrawal } from "@/lib/live-questions/cash";
import {
  decidingAnswer,
  effectiveCategory,
} from "@/lib/live-questions/effective-category";
import type { MethodLock, Vehicle } from "@/lib/live-questions/method-lock";
import { buildQuestions } from "@/lib/live-questions/questions";
import type { Answer } from "@/lib/live-questions/types";
import { questionId } from "@/lib/live-questions/types";
import type { Pence } from "@/lib/statement-parse/money";
import { CARD_TITLES, FORM_COPY, vehicleCardTitle } from "./copy";
import {
  correctionReasonFor,
  type ExclusionReason,
  exclusionReasonFor,
} from "./exclusion-reason";
import { fieldsFor } from "./fields";
import { manualCostsFromAnswers, manualCostTotal } from "./manual-costs";
import { matchSubsistenceSuppression } from "./matchers";
import { excludablePaymentCategory } from "./payment-selection";
import {
  applyWorkUse,
  asPrivateUsePercent,
  asWorkUsePercent,
  workUsePercentFromPrivate,
} from "./percent";
import { presentationCategoryFor } from "./presentation-category";
import { cardStatusFor, type StatusResult } from "./status";
import {
  ALWAYS_OPEN_CARD_ID,
  type CardAnswerValue,
  type CardField,
  EXPENSE_FORM_RULE_VERSION,
  type ExpenseCard,
  type ExpenseForm,
  type PresentationCategory,
} from "./types";
import { hasVehicleEvidence } from "./vehicle-card";

export interface BuildExpenseFormInput {
  proposals: readonly Proposal[];
  /**
   * The answers that still COUNT.
   *
   * ⚠️ ALREADY FILTERED BY SCOPE, by the caller, via `splitByScope`
   * (lib/expense-form/answer-scope.ts) — this function does not filter. The
   * split used to live here, and that placement was the defect: the questions
   * page derives its own `buildQuestions`/`applyAnswers` calls (and its
   * all-answered branch never reaches this function at all), and
   * `POST /api/dashboard/authorize` snapshots `applyAnswers` into
   * `return_authorizations`, so a filter that only ran here was skipped by
   * every surface that turns an answer into a figure. See that module's doc.
   */
  answers: readonly Answer[];
  locks?: readonly MethodLock[];
  knownVehicles?: readonly Vehicle[];
  taxYear: string;
  /** Rich's specimen. Blocks authorisation downstream. */
  isSpecimen?: boolean;
  /**
   * `splitByScope`'s `stale` map — a since-changed group's answers, keyed by
   * question id, rendered as a `CardField.suggestion` ("you previously
   * said…") rather than applied. Absent means nothing went stale, which is
   * also the right reading for a caller that has no scope information.
   */
  staleAnswers?: ReadonlyMap<string, Answer>;
  /**
   * This lead's PER-LINE decisions, keyed by `dispositionKeys` — straight from
   * `DispositionStore.listDispositions`.
   *
   * ⛔ TAKEN ONCE, HERE, AND HANDED TO BOTH `buildQuestions` AND `applyAnswers`
   * INTERNALLY. That is the whole reason it is a field on this input rather
   * than something each caller threads twice. Both of those functions take the
   * map as their own trailing parameter, and giving it to one and not the other
   * leaves the card layer's `outstanding` set disagreeing with the claim
   * layer's about whether a question is still open — a card reading
   * `ready_for_draft` over spend still being asked about, or the reverse. Task
   * 10A could only leave a warning comment at the two call sites; this makes
   * the two impossible to diverge by construction.
   *
   * ⚠️ Optional, defaulting to empty, exactly as on `buildQuestions` and
   * `applyAnswers` themselves — which is what keeps this form byte-identical
   * for every lead that has never been through the ledger. A caller that has a
   * map and does not pass it is the bug this field exists to make visible.
   *
   * ⚠️ `listDispositions` returns `null` on a FAILED READ, and that is not an
   * empty map. The refusal belongs to the caller (this type is non-nullable so
   * it cannot be forgotten here), for the same reason `ReviewSurfaceInput`
   * takes a non-nullable `answerScopes`.
   */
  dispositions?: ReadonlyMap<string, Disposition>;
}
/**
 * Resolution 1's table: which FIELD id a card's choice control writes to, and
 * what value each of the three stored states renders as.
 *
 * ⚠️ NOT in the original brief. The brief's `priorAnswers` mapped every stored
 * `confirm_group` onto the field id `business_use` alone — right for
 * tools/materials and "other", wrong for clothing (`qualifying_clothing`),
 * accountancy (`service`) and accommodation (`overnight_work`). A returning
 * subbie's answered clothing or accountancy card would otherwise render blank.
 *
 * `confirm_group` only carries `accepted: boolean`, so the ALL/SOME/NONE
 * three-way state is recovered from `accepted` PLUS whether a
 * `group_work_amount` answer exists alongside it (a "some"-style answer always
 * has one; an "all"-style answer never does) — see the table in the task-10
 * brief's resolution 1. `phone`, `vehicle` and `subsistence` have no choice
 * field and are absent from this table on purpose.
 */
interface ChoiceFieldSpec {
  /** The field id the choice control renders to. */
  fieldId: string;
  /** The field id its "Some"/"both" money reveal renders to, or null if it has none. */
  amountFieldId: string | null;
  all: string;
  /** null for accommodation, which has no SOME state. */
  some: string | null;
  none: string;
}

const CHOICE_FIELD_BY_PRESENTATION: Partial<
  Record<PresentationCategory, ChoiceFieldSpec>
> = {
  tools_materials: {
    fieldId: "business_use",
    amountFieldId: "work_amount_minor",
    all: "all",
    some: "some",
    none: "none",
  },
  other: {
    fieldId: "business_use",
    amountFieldId: "work_amount_minor",
    all: "all",
    some: "some",
    none: "none",
  },
  clothing: {
    fieldId: "qualifying_clothing",
    amountFieldId: "work_amount_minor",
    all: "all",
    some: "some",
    none: "none",
  },
  accountancy: {
    fieldId: "service",
    amountFieldId: "business_fee_minor",
    all: "business_accounts",
    some: "both",
    none: "personal_tax_return",
  },
  // Phone's partial state is an apportionment percentage, never a
  // `group_work_amount`. `priorAnswersForGroup` reads its choice from that
  // share separately; the null amount id prevents a double reduction.
  phone: {
    fieldId: "phone_business_use",
    amountFieldId: null,
    all: "all",
    some: "some",
    none: "none",
  },
  accommodation: {
    fieldId: "overnight_work",
    // No group_work_amount is ever recorded for accommodation — the card has
    // no amount field at all (task 17 removed the unanswerable `trip_costs`
    // field; its own help text now points a subbie at "Anything else?").
    amountFieldId: null,
    all: "yes",
    some: null,
    none: "no",
  },
  travel: {
    fieldId: "business_use",
    amountFieldId: null,
    all: "yes",
    some: null,
    none: "no",
  },
  subsistence: {
    fieldId: "business_use",
    amountFieldId: null,
    all: "yes",
    some: null,
    none: "no",
  },
};

/**
 * Whether `rawValue` is THIS PRESENTATION'S "some"-equivalent choice value —
 * the state whose confirmation must not save until its amount arrives (Task
 * 19). The generic `"some"` (tools/materials, clothing, other) and
 * accountancy's `"both"` are the same state under different option labels;
 * this is the one place that knows which literal a given presentation uses,
 * so a caller never re-hardcodes `"some"` and misses accountancy's `"both"`
 * (or a future presentation's own label) the way `ExpenseCardView.tsx` used
 * to. `false` for a presentation with no spec at all (phone/vehicle/
 * subsistence) and for accommodation, whose spec has `some: null` — a null
 * `some` must never match a raw value.
 */
export function isChoiceSomeValue(
  presentation: PresentationCategory,
  rawValue: string,
): boolean {
  const some = CHOICE_FIELD_BY_PRESENTATION[presentation]?.some;
  return some !== null && some !== undefined && some === rawValue;
}

/**
 * Whether `rawValue` is THIS PRESENTATION'S "none"-equivalent choice value —
 * the state that DECLINES the group. The generic `"none"`/`"no"` and
 * accountancy's `"personal_tax_return"` are the same state under different
 * option labels; see `isChoiceSomeValue`'s doc for why this must be looked up
 * per presentation rather than compared against a hardcoded literal. `false`
 * for a presentation with no spec at all.
 */
export function isChoiceNoneValue(
  presentation: PresentationCategory,
  rawValue: string,
): boolean {
  return CHOICE_FIELD_BY_PRESENTATION[presentation]?.none === rawValue;
}

/**
 * Whether `rawValue` is THIS PRESENTATION'S "all"-equivalent choice value —
 * the state a correction FROM "Some for work" must land on (Task 20). The
 * generic `"all"` (tools/materials, clothing, other) and accountancy's
 * `"business_accounts"` are the same state under different option labels;
 * see `isChoiceSomeValue`'s doc for why this must be looked up per
 * presentation rather than compared against a hardcoded `"all"` literal — a
 * raw literal would silently skip accountancy and clothing, reproducing the
 * exact defect Task 19 fixed for the "some" side of this same table. `false`
 * for a presentation with no spec at all.
 *
 * ⚠️ `priorAnswersForGroup` BELOW *DOES* read a correction back as ALL (fix
 * round 1) — but only because `CardField.when`'s `equalsIfAnswered` was
 * widened alongside it. Read that function's own note before touching either
 * half: they were built together specifically so this predicate's ALL value
 * winning the read-back does not make the money field it reveals unsavable.
 */
export function isChoiceAllValue(
  presentation: PresentationCategory,
  rawValue: string,
): boolean {
  return CHOICE_FIELD_BY_PRESENTATION[presentation]?.all === rawValue;
}

/**
 * Whether this presentation could ever post a `group_work_amount` — i.e. it
 * has a choice-field spec AND that spec names an amount field for the ALL
 * correction to write into.
 *
 * ⚠️ THE INVARIANT THIS GUARDS (build.test.ts pins it): no
 * `needsCustomerApportionment` category's presentation may ever be able to do
 * that. `claimFrom` (lib/live-questions/apply.ts) disables the apportionment
 * reduction ENTIRELY whenever a `group_work_amount` answer exists for a
 * group — by design, the two reductions must never stack — and Task 20's
 * correction posts exactly that answer on ALL. So an apportioned group that
 * could post one would have its apportioned claim silently converted into a
 * full-total one, reconciling perfectly and erroring nowhere.
 *
 * ⚠️ THIS USED TO ASK THE BROADER QUESTION "does a spec entry exist at all?",
 * under the name `hasChoiceField`, because at the time neither apportioned
 * presentation had an entry and the two questions could not be told apart.
 * They can now: `phone` gained an entry on 11 Sep 2026 so that a phone card
 * carries the CONFIRMATION that gates it (without one the card was
 * structurally unable to clear itself — see `fieldsFor`'s `case "phone"`),
 * and that entry is deliberately `amountFieldId: null`. The narrower question
 * is the one `claimFrom` actually turns on, so asking it directly protects
 * the same claim while letting a card ask for a confirmation it must ask for.
 * The guard still fires the moment anyone gives `phone` or `vehicle` a money
 * field. If the invariant itself ever needs to break, `claimFrom` has to
 * change with it, not just this table.
 */
export function canPostGroupWorkAmount(
  presentation: PresentationCategory,
): boolean {
  return CHOICE_FIELD_BY_PRESENTATION[presentation]?.amountFieldId != null;
}

/**
 * Prior answers for an ordinary (one-merchant-group) card, keyed by FIELD id.
 *
 * Split from the vehicle lookup below (resolution 2) rather than one function
 * switching on which argument is null — that is exactly how the synthetic
 * `"__vehicle__"` merchant key came to exist in the first place.
 *
 * ⚠️ `confirmQuestionId` IS PASSED IN, NEVER ASSUMED FROM THE KIND. This
 * function used to read the confirmation back under a hardcoded
 * `questionId("confirm_group", merchantKey)` while the card WRITES it under
 * whichever id `buildQuestions` actually asked — `confirm_batch:<key>` for a
 * high-confidence proposal, which is the majority path. So the lookup missed
 * for exactly those groups, and three things followed: `business_use` read as
 * unanswered forever, which meant the "Some for work" money field was never
 * VISIBLE and the save route (which judges visibility from these same prior
 * answers) refused that amount permanently; an answered card rendered an
 * empty choice control above a confirmed figure; and no reader could see what
 * the customer had actually chosen. `confirmQuestionIdForOutcome` fixed the
 * write side — this is the matching read side, and both take the same resolved
 * id from one call.
 *
 * ⚠️ TASK 20, FIX ROUND 1 — A CORRECTED GROUP NOW READS BACK AS ALL, not
 * SOME, and that is safe ONLY because it ships together with
 * `CardField.when`'s `equalsIfAnswered` (types.ts) and the widened gates in
 * `split()`/the accountancy case (fields.ts). The first cut of this task left
 * `hasAmount` as the sole discriminator specifically because reading a
 * correction back as ALL made the money field it reveals INVISIBLE in
 * `app/api/dashboard/answers`'s own save-time rebuild (`answerScope` →
 * `visibleCardFields`, judged on THIS function's output) — so the correction
 * 400ed on the very save meant to apply it. `equalsIfAnswered` fixes the
 * actual constraint (the field's gate accepted only one literal) rather than
 * papering over it by leaving the read-back wrong: the money field is now
 * ALSO visible on the ALL value, but only once `answers.has(fieldId)` — i.e.
 * only for a genuine correction, never a fresh ALL with nothing on record.
 * **Do not revert this comparison without also narrowing `when` back down —
 * the two must move together.**
 */
function priorAnswersForGroup(
  merchantKey: string,
  presentation: PresentationCategory,
  category: ExpenseCategoryId,
  confirmQuestionId: string,
  statementTotalPence: Pence,
  lineCount: number,
  byId: ReadonlyMap<string, Answer>,
): ReadonlyMap<string, CardAnswerValue> {
  const out = new Map<string, CardAnswerValue>();
  const spec = CHOICE_FIELD_BY_PRESENTATION[presentation];

  const confirm = byId.get(confirmQuestionId);
  const amount = byId.get(questionId("group_work_amount", merchantKey));
  const hasAmount = amount?.kind === "group_work_amount";
  const share = byId.get(questionId("apportionment", merchantKey));
  const privateShare =
    share?.kind === "apportionment"
      ? asPrivateUsePercent(share.privateUsePercent)
      : null;

  // ONE `Answer` member covers both confirm kinds (`kind: "confirm_batch" |
  // "confirm_group"`, lib/live-questions/types.ts) and both carry `accepted`,
  // so either satisfies this read — `confirmQuestionId` is what decides which
  // one this group's answer is actually stored under.
  if (
    spec &&
    (confirm?.kind === "confirm_group" || confirm?.kind === "confirm_batch")
  ) {
    // Table from resolution 1, extended by Task 20 fix round 1: declined ->
    // NONE; accepted with an amount STRICTLY LESS than the group's current
    // total -> SOME (falling back to ALL if this category has no SOME state,
    // which should never actually happen for accommodation); accepted with
    // no amount, OR an amount that covers the whole total -> ALL. The second
    // ALL case is what a "Some" -> "All for work" correction now produces
    // (`choiceAnswerDraft`, ExpenseCardView.tsx, posts `group_work_amount =
    // statementTotalPence`) — see this function's own ⚠️ for why reading it
    // back as ALL needed `CardField.when`'s `equalsIfAnswered` alongside it,
    // not on its own. No confirm answer at all leaves the field unset, which
    // `fieldsFor`'s `field()` reads back as `null` — pending, never coerced.
    const isPartial =
      confirm.selectedLineKeys !== undefined
        ? (confirm.selectedLineKeys.length > 0 ||
            (confirm.accepted && excludablePaymentCategory(category))) &&
          confirm.selectedLineKeys.length < lineCount
        : hasAmount && amount.workPence < statementTotalPence;
    const value = !confirm.accepted
      ? spec.none
      : presentation === "phone"
        ? privateShare === 0
          ? spec.all
          : (spec.some ?? spec.all)
        : isPartial && spec.some !== null
          ? spec.some
          : spec.all;
    out.set(spec.fieldId, { kind: "choice", value });
  }

  if (spec?.amountFieldId && hasAmount) {
    out.set(spec.amountFieldId, { kind: "money", pence: amount.workPence });
  }

  // ⚠️ Stored PRIVATE, rendered as the WORK share Rich asks for. The conversion
  // is the whole reason `percent.ts` exists; do not read `privateUsePercent`
  // straight into a field labelled "work use".
  if (
    presentation === "phone" &&
    (confirm?.kind === "confirm_group" || confirm?.kind === "confirm_batch") &&
    !confirm.accepted
  ) {
    const zero = asWorkUsePercent(0);
    if (zero !== null)
      out.set("work_use_percent", { kind: "work_use_percent", percent: zero });
  } else if (privateShare !== null) {
    out.set("work_use_percent", {
      kind: "work_use_percent",
      percent: workUsePercentFromPrivate(privateShare),
    });
  }

  return out;
}

/**
 * Prior answers for the vehicle card, keyed by FIELD id.
 *
 * Vehicle cards have no choice field (see the table above) and no
 * `group_work_amount` — the only prior answer worth rendering back is the
 * per-vehicle private-use share. Returns an empty map when no vehicle is
 * named yet, since `vehicle_private_use` is keyed on the vehicle id and has
 * nothing to look up without one.
 */
function priorAnswersForVehicle(
  vehicleId: string | null,
  byId: ReadonlyMap<string, Answer>,
): ReadonlyMap<string, CardAnswerValue> {
  const out = new Map<string, CardAnswerValue>();
  if (vehicleId === null) return out;

  const share = byId.get(questionId("vehicle_private_use", vehicleId));
  if (share?.kind === "vehicle_private_use") {
    const priv = asPrivateUsePercent(share.privateUsePercent);
    if (priv !== null) {
      out.set("work_use_percent", {
        kind: "work_use_percent",
        percent: workUsePercentFromPrivate(priv),
      });
    }
  }

  return out;
}

function merchantNames(groups: readonly MerchantGroup[]): readonly string[] {
  return [...new Set(groups.map((g) => g.exampleDescription))];
}

function sumPence(groups: readonly MerchantGroup[]): Pence {
  return groups.reduce((sum, g) => sum + g.totalPence, 0);
}

/**
 * Reattach a merchant group's suggestion values onto the fields `fieldsFor`
 * already built for it. `fieldsFor` (and its `field()` helper) knows nothing
 * about staleness, so every field it returns carries `suggestion: null` by
 * default — this overrides that default only for the field ids a stale
 * confirm_group/group_work_amount/apportionment answer would have set.
 */
function withSuggestions(
  fields: readonly CardField[],
  suggestions: ReadonlyMap<string, CardAnswerValue>,
): readonly CardField[] {
  if (suggestions.size === 0) return fields;
  return fields.map((f) =>
    suggestions.has(f.id)
      ? { ...f, suggestion: suggestions.get(f.id) ?? null }
      : f,
  );
}

/**
 * Prefill a card's CATEGORY control from whatever is stored under that
 * field's OWN `questionId`.
 *
 * ⚠️ KEYED OFF THE FIELD, NOT OFF A SECOND TABLE OF REASON → FIELD ID → QUESTION
 * ID. `fieldsFor` already decided which field id writes to which question id
 * (`personal_category` → `personal_spend:<key>`, `deny_list_category` →
 * `deny_list_correction:<key>`, `place_unknown_category` →
 * `place_unknown:<key>`); walking the fields it returned reads the answer back
 * under exactly that id, so the read side cannot drift from the write side the
 * way `priorAnswersForGroup`'s hardcoded `confirm_group` lookup once did.
 *
 * ⚠️ WITHOUT THIS, AN ANSWERED CATEGORY CONTROL RENDERS BLANK. `excludedCard`
 * passed `answers: new Map()` into `fieldsFor`, so every field came back
 * `answer: null` and `CategoryControl` (ExpenseCardView.tsx) fell back to its
 * disabled "Choose one" placeholder — a customer who had already told us what
 * a payment was saw no sign of it on the next render, and could only overwrite
 * it blind.
 *
 * The four rescue kinds all carry `category: ExpenseCategoryId | null`, and
 * `null` is a real answer on every one of them ("not for the business"), never
 * "unanswered" — which is why the presence of the ROW, not the value, is what
 * decides whether anything is set. Cash also carries the declared work amount,
 * so its composite control gets both values from that same row.
 */
function withCategoryAnswers(
  fields: readonly CardField[],
  byId: ReadonlyMap<string, Answer>,
): readonly CardField[] {
  return fields.map((f) => {
    if (f.questionId === null) return f;
    const stored = byId.get(f.questionId);
    if (f.control === "cash_withdrawal") {
      return stored?.kind === "cash_withdrawal"
        ? {
            ...f,
            answer: {
              kind: "cash_withdrawal" as const,
              category: stored.category,
              spentPence: stored.spentPence,
            },
          }
        : f;
    }
    if (f.control !== "category") return f;
    if (
      stored?.kind !== "personal_spend" &&
      stored?.kind !== "place_unknown" &&
      stored?.kind !== "deny_list_correction"
    ) {
      return f;
    }
    return { ...f, answer: { kind: "category", category: stored.category } };
  });
}

/**
 * `ExpenseCard.askedBelow` — is this card waiting on a question it cannot
 * currently collect? The question may be withheld by a case-wide gate.
 *
 * The same walk `reachableQuestionIds` (review-surface.ts) performs to decide
 * the runner's remainder, applied to ONE card: a question id no field on this
 * card writes to is, by that derivation, a question outside this card.
 * Derived rather than listed per reason, so a card stops claiming to hold a
 * question the moment `fields.ts` grows a field for it — the same property that
 * keeps the runner's remainder shrinking on its own.
 */
function askedBelowFrom(
  status: StatusResult,
  fields: readonly CardField[],
  caseOutstandingQuestionIds: ReadonlySet<string>,
): boolean {
  if (status.status !== "needs_answer") return false;

  const answerableHere = new Set(
    fields.flatMap((f) => (f.questionId === null ? [] : [f.questionId])),
  );

  // ⚠️ AN EMPTY OUTSTANDING SET STILL MATTERS FOR ROUTING, and reading it as
  // "nothing is held elsewhere" is the bug a real
  // tester hit (11 Sep 2026). A `needs_answer` card with no outstanding
  // question reached that status through `cardStatusFor`'s fall-through, which
  // fires when the card's own questions are WITHHELD rather than absent — today
  // by `buildQuestions`' motor-method and vehicle-roster early returns, which
  // suppress every other question until the roster is named and each rostered
  // vehicle has a method. The questions are real but currently withheld; this
  // card simply cannot see them. Falling through to the `.some()` below returned
  // false on the empty set, so the card was badged "Needs your answer", counted
  // in "they're in the list above", and said nothing about where the question
  // actually was.
  //
  // ⛔ THE HELD QUESTION CAN ALSO BE ON THIS CARD (21 Sep 2026). The early return that suppresses
  // everything else also leaves the suppressing question itself outstanding —
  // `vehicle_roster` — and that one IS answerable here, on the vehicle card.
  // Claiming it was asked below sent the card into every "we ask this
  // elsewhere" filter at once: `statementSweepCards` drops an `askedBelow`
  // card, and `deriveReviewSurface`'s runner remainder drops a question a card
  // field can write to, so `/upload/<token>/questions` rendered the sweep
  // branch empty, the runner empty, and finally the lone "Anything else?" card
  // — a screen with nothing on it to answer while one question was genuinely
  // outstanding, reported from staging with the case fully parsed and
  // categorised. So the routing flag is withheld when the case's outstanding set
  // is answerable HERE, and every other card (materials, tools) still gets it,
  // because none of their fields can write to the roster question.
  if (status.outstandingQuestionIds.length === 0) {
    // Cash's own question may be delayed by that roster gate, but its combined
    // category-and-amount field is already usable on this card. Pointing the
    // customer below would be false: there is no cash question there yet.
    if (fields.some((field) => field.control === "cash_withdrawal"))
      return false;
    for (const id of caseOutstandingQuestionIds) {
      if (answerableHere.has(id)) return false;
    }
    return true;
  }

  return status.outstandingQuestionIds.some((id) => !answerableHere.has(id));
}

/** A concrete outstanding question for this card is in the runner below. */
function questionBelowFrom(
  status: StatusResult,
  fields: readonly CardField[],
): boolean {
  if (status.status !== "needs_answer") return false;
  const answerableHere = new Set(
    fields.flatMap((field) =>
      field.questionId === null ? [] : [field.questionId],
    ),
  );
  return status.outstandingQuestionIds.some((id) => !answerableHere.has(id));
}

/**
 * The confirm question this group's choice field should write to —
 * `confirm_batch:<key>` for a HIGH-confidence proposal, `confirm_group:<key>`
 * otherwise. A PURE function of the proposal's own confidence, matching
 * EXACTLY the rule `buildQuestions` and `decidingAnswer`
 * (lib/live-questions/effective-category.ts) already use to decide which id
 * to ask under and read back — never re-derived a second, different way.
 *
 * ⚠️ THE FIX FOR THE CONFIRM_BATCH / CONFIRM_GROUP MISMATCH. `fields.ts` used
 * to hardcode every choice field's questionId as `confirm_group:<key>`, but
 * `buildQuestions` asks `confirm_batch:<key>` for a HIGH-confidence proposal —
 * a different id. That meant a card answer for a high-confidence merchant
 * never satisfied the question `buildQuestions` was actually waiting on: the
 * card read as answered on screen while the group stayed outstanding forever,
 * and a second, contradicting answer given through the runner (which DOES ask
 * under the right id) had nothing to say which one a claim should follow.
 *
 * ⚠️ NOT DERIVED BY SEARCHING THE OUTSTANDING SET — that was this fix's first
 * draft, and it has a timing bug searching cannot avoid.
 * `POST /api/dashboard/answers` rebuilds `buildExpenseForm` with the
 * JUST-POSTED answer already folded into `answers`, specifically so it can
 * judge that answer's own visibility (see that route's `answerScope` doc for
 * why). At exactly that moment the group's confirm question is no longer
 * OUTSTANDING — it was just answered — so a search-based resolver returns
 * `null` and falls back to `confirm_group:<key>` for the one call that most
 * needs the real id: checking a high-confidence merchant's OWN confirm answer
 * against itself. Confidence has no such timing dependency: it is a fact
 * about the proposal, unaffected by whether an answer for it exists yet.
 */
function confirmQuestionIdForOutcome(
  outcome: Extract<Proposal["outcome"], { kind: "proposed" }>,
  merchantKey: string,
): string {
  return questionId(
    outcome.confidence === "high" ? "confirm_batch" : "confirm_group",
    merchantKey,
  );
}

/**
 * The card for a merchant group that is NOT being claimed — a deny-list hit,
 * a classifier `personal` call, or an unplaceable merchant — real now, not
 * the old fabricated stand-in (`fields: []`, `claimCategory: "other"`, empty
 * `groups`) that gave a wrongly-excluded subbie no control anywhere on the
 * page to put it right.
 *
 * ⚠️ TITLE KEEPS THE MERCHANT'S OWN DESCRIPTION, never a category-level
 * `CARD_TITLES` lookup — this card's `presentationCategory`/`claimCategory`
 * are both fixed at `"other"` for every reason that reaches here, so titling
 * it "Other work costs" would be a lie about a merchant the classifier could
 * not place at all. (A customer's own `declined` reason requires a `proposed`
 * outcome and so never reaches this function — the caller's guard below is
 * `p.outcome.kind !== "proposed"` — so it keeps its real
 * `CARD_TITLES[presentation]` on the ordinary card path instead, where the
 * presentation IS known. ⚠️ CORRECTED: `claimed_elsewhere` DOES reach here,
 * for a non-`proposed` group the customer RESCUED into a category
 * `applyAnswers` then refuses as a double claim. The merchant's own
 * description is the right title there too — the card is not claiming under
 * the rescued category, so naming it would say the opposite.) `fieldsFor`
 * now receives `reason` so a
 * `personal`/`never_allowable`/`place_unknown` card carries its own
 * correction control; `cash_withdrawal` carries its category and work amount
 * in one field, matching its single saved answer.
 *
 * ⛔ THE STATUS IS DERIVED, NEVER `"excluded"` BY CONSTRUCTION. It used to be
 * hardcoded, and that was a stranding bug rather than a cosmetic one: an
 * UNANSWERED `personal`/`unplaceable` group is in NEITHER of `applyAnswers`'
 * terminal buckets (both branches do `if (!answer) continue; // outstanding,
 * not excluded`), so the card asserted an exclusion nothing had decided.
 * `ExpenseFormPage` routes only `needs_answer` into the subbie's own section,
 * so the card landed in the collapsed "Not counted as expenses" list with no
 * badge and no place in the outstanding count — while `reachableQuestionIds`
 * (which walks this card's own `personal_spend`/`place_unknown` field) had
 * already taken the question OUT of the runner below. Answerable from no
 * surface at all, with `questions.length > 0` keeping the figure and the
 * authorise control permanently off screen.
 *
 * `status` therefore comes from the SAME `cardStatusFor` call every other card
 * uses, computed by the caller, which reads `applyAnswers`' verdict and
 * `buildQuestions`' outstanding set rather than the outcome kind. A group the
 * customer has genuinely agreed to leave out is in `applied.excluded` and
 * still reads `excluded`; one nobody has answered reads `needs_answer`, which
 * is the state they can act on.
 */
function excludedCard(
  p: Proposal,
  reason: ExclusionReason,
  status: StatusResult,
  byId: ReadonlyMap<string, Answer>,
  // The case's whole outstanding set, for `askedBelowFrom` — see its doc. Taken
  // as a parameter rather than recomputed here so every card in one form judges
  // "is it asked below?" against the same set `buildExpenseForm` already built.
  caseOutstandingQuestionIds: ReadonlySet<string>,
): ExpenseCard {
  const food =
    reason === "personal" &&
    matchSubsistenceSuppression(p.group.exampleDescription) !== null;
  const fields = withCategoryAnswers(
    fieldsFor({
      presentation: "other",
      merchantKey: p.group.merchantKey,
      merchants: [p.group.exampleDescription],
      statementTotalPence: p.group.totalPence,
      vehicleId: null,
      vehicleKind: null,
      arrangementEstablished: false,
      // Empty here, and filled by `withCategoryAnswers` around the call:
      // `fieldsFor`'s `field()` helper keys prior answers by FIELD id, and
      // the only field this card can carry is a category control whose
      // answer is keyed by QUESTION id. Reading it back off the field
      // afterwards keeps one definition of that mapping (see that
      // function's own doc).
      answers: new Map(),
      confirmQuestionId: null,
      exclusionReason: reason,
      // Never — this card is only built for a group that is NOT being
      // claimed, so any correction on it is still unmade (a `null` category,
      // "agreed, leave it out", is an answer but not a rescue). A rescued
      // group takes the ordinary path below instead.
      rescued: false,
    }),
    byId,
  );
  return {
    id: p.group.merchantKey,
    presentationCategory: food ? "subsistence" : "other",
    claimCategory: food ? "travel_and_subsistence" : "other",
    title: food ? "Food" : p.group.exampleDescription,
    merchants: [p.group.exampleDescription],
    groups: [p.group],
    statementTotalPence: p.group.totalPence,
    amountMeaning: FORM_COPY.amountMeaning,
    status: status.status,
    // Cash's category and work amount are answered together on this card;
    // any other outstanding follow-up still appears below.
    askedBelow: askedBelowFrom(status, fields, caseOutstandingQuestionIds),
    questionBelow: questionBelowFrom(status, fields),
    exclusionReason: reason,
    aiExclusionOrigin: aiExclusionOriginFor(p, isCashWithdrawal(p.group)),
    // Both null in every branch `cardStatusFor` can reach from here: this card
    // is only built when `reason !== null`, which requires either no effective
    // category (nothing to claim) or an exclusion, so `applied.confirmed` never
    // holds this group and there is no figure to show either way. Taken from
    // the status result rather than hardcoded so the two cannot diverge if that
    // ever stops being true.
    possiblePence: status.possiblePence,
    claimablePence: status.claimablePence,
    fields,
    lines: p.group.lines,
    // Only a deny-list hit has a phrase; `matched` lives on that outcome
    // alone, so this is a type-narrowed read, never an optional-chain over a
    // union that might not carry it.
    matchedPhrase:
      p.outcome.kind === "never_allowable" ? p.outcome.matched : null,
  };
}

function aiExclusionOriginFor(
  proposal: Proposal,
  isCash: boolean,
): ExpenseCard["aiExclusionOrigin"] {
  const outcome = proposal.outcome;
  if (outcome.kind === "personal") {
    return {
      kind: "personal",
      ...(outcome.personalReason
        ? { personalReason: outcome.personalReason }
        : {}),
    };
  }
  if (outcome.kind === "never_allowable") return { kind: "never_allowable" };
  if (outcome.kind === "unplaceable")
    return { kind: isCash ? "cash_withdrawal" : "place_unknown" };
  return null;
}

/**
 * The vehicle card's OWN `exclusionReason`, decided across every group it
 * aggregates — never a single hardcoded value. A mileage lock is not the
 * only way every motor group can end up excluded: an individually DECLINED
 * motor merchant lands in `applied.excluded` too (`applyAnswers`'
 * `!answer.accepted` branch), with a completely different reason —
 * `"declined"`, not `"claimed_elsewhere"` — and `ExclusionReason`'s own
 * module doc is explicit that the reason decides which CONTROL the card
 * carries: a decline is the customer's to reverse, a double-claim refusal is
 * not. Mislabelling one as the other removes the customer's route back.
 *
 * `reasons` is keyed by merchant, built alongside `motorGroups` in the main
 * loop from the exact SAME `exclusionReasonFor` call an ordinary card's
 * `exclusionReason` uses — never re-derived by string-matching
 * `ExcludedGroup.reason` prose, which is customer copy, not a stable value
 * to branch on.
 *
 * A DECLINE WINS whenever both are present, because it is the one with a
 * control on this card (spec §3.2) — the customer should see "you declined
 * this" and be able to reverse it, not "already claimed elsewhere" for a
 * group that was never claimed at all.
 */
function vehicleCardExclusionReason(
  groups: readonly MerchantGroup[],
  reasons: ReadonlyMap<string, ExclusionReason>,
): ExclusionReason {
  const matching = groups.flatMap((g) => {
    const reason = reasons.get(g.merchantKey);
    return reason ? [reason] : [];
  });
  if (matching.includes("declined")) return "declined";
  // Every OTHER route to this card's `status === "excluded"` is the
  // double-claim refusal — see `motorExclusionReasons`' doc. `matching[0]`
  // is never undefined in practice (the caller only calls this when
  // `status.status === "excluded"`, which requires `applied.excluded` to
  // hold at least one of these groups), but the fallback keeps this total
  // rather than trusting that invariant blindly.
  return matching[0] ?? "claimed_elsewhere";
}

export function buildExpenseForm(input: BuildExpenseFormInput): ExpenseForm {
  const { answers, proposals, taxYear } = input;
  const locks = input.locks ?? [];
  const knownVehicles = input.knownVehicles ?? [];
  // ⚠️ THE READ SIDE OF THE SCOPE FIX HAPPENS IN THE CALLER, not here — see
  // `BuildExpenseFormInput.answers`. `answers` is already the in-scope list
  // and `staleAnswers` is `splitByScope`'s `stale` map, whose only use is the
  // per-field "you previously said…" suggestion below. The two are disjoint by
  // construction, so no field can carry both a real answer and a suggestion.
  const staleAnswers: ReadonlyMap<string, Answer> =
    input.staleAnswers ?? new Map();

  // ⛔ ONE MAP, READ ONCE, HANDED TO BOTH — see `BuildExpenseFormInput.
  // dispositions`. This local exists so the two calls below cannot be given
  // different maps even by accident; they must never be passed anything else.
  // `applyAnswers` derives its own third bucket from `buildQuestions`
  // internally and passes the map on, so all three readings agree.
  const dispositions = input.dispositions ?? new Map();
  const outstanding = buildQuestions(
    proposals,
    answers,
    locks,
    knownVehicles,
    dispositions,
  );
  // Every question the CASE is waiting on, for `askedBelowFrom` — see its doc.
  // Built from `outstanding` above rather than re-derived, so a card can never
  // point at a question the form itself does not believe is outstanding.
  const outstandingQuestionIds = new Set(outstanding.map((q) => q.id));
  const applied = applyAnswers(
    proposals,
    answers,
    locks,
    knownVehicles,
    dispositions,
  );
  const byId = new Map(answers.map((a) => [a.questionId, a]));
  const vehicleRoster = byId.get(questionId("vehicle_roster"));
  const noVanAnswer =
    vehicleRoster?.kind === "vehicle_roster" &&
    vehicleRoster.vehicles.length === 0;
  const stayAnswer = byId.get(questionId("stays_away"));
  const staysAway =
    stayAnswer?.kind === "stays_away" ? stayAnswer.staysAway : null;
  const doesNotStayAway = staysAway === false;

  const cards: ExpenseCard[] = [];
  // Accumulated below, in proposal order, as the loop decides each group's
  // EFFECTIVE category — the single decision-maker `effective-category.ts`'s
  // module doc requires. Read by the vehicle-card block after this loop, in
  // place of the old `vehicleGroupsFrom(proposals)`, which re-derived the
  // filter from `p.outcome.category` and so never selected a rescued group.
  const motorGroups: MerchantGroup[] = [];
  // One motor group's own `reason` (computed above per proposal, same as any
  // other group's) survives here by merchant key, keyed only for groups that
  // ARE excluded — read by the vehicle-card block below to derive ITS
  // `exclusionReason`, since a card aggregating several groups cannot simply
  // stamp one reason without checking whether they agree.
  const motorExclusionReasons = new Map<string, ExclusionReason>();

  // ── Non-motor cards, one per merchant group ────────────────────────────────
  for (const p of proposals) {
    // The category this group's spend is EFFECTIVELY filed under — the
    // customer's own answer where they gave one, the categoriser's guess
    // otherwise, and null when there is nothing claimable at all. Always
    // read through `decidingAnswer`/`effectiveCategory` (never `p.outcome`
    // directly) so this agrees with `applyAnswers`, which decides the actual
    // claim from the identical pair.
    const deciding = decidingAnswer(p, byId);
    const effective = effectiveCategory(p.outcome, deciding);
    // Hoisted because BOTH the exclusion reason and the rescued card's
    // correction control need it, and the two must agree about which of
    // `cash_withdrawal`/`place_unknown` an unplaceable group is.
    const isCash = isCashWithdrawal(p.group);
    // `applyAnswers`' own verdict for this group — the single source of
    // truth for EXCLUSION, per `exclusionReasonFor`'s module doc.
    const excludedByApply = applied.excluded.some(
      (e) => e.group.merchantKey === p.group.merchantKey,
    );
    // ⚠️ BOTH BUCKETS CAN HOLD THE SAME GROUP once per-line dispositions reach
    // `applyAnswers`: one cluster refused (a line re-categorised into motor
    // spend under a mileage lock, say) while another is claimed. That group is
    // `ready_for_draft` with the surviving figure, so it must keep its controls
    // — `exclusionReasonFor` needs this second fact to tell "the whole group is
    // claimed elsewhere" from "one line of it is". Structurally impossible on
    // the group path, where each proposal pushes into exactly one bucket, which
    // is why this is always false for a lead with no dispositions.
    const claimedByApply = applied.confirmed.some(
      (c) => c.proposal.group.merchantKey === p.group.merchantKey,
    );
    // ⚠️ BOTH HALVES LOAD-BEARING, evaluated in this order. `effective ===
    // null` catches an unanswered `personal`, a `personal` call the customer
    // confirmed as personal, and an uncorrected deny-list hit — none of these
    // has a category to file under. `excludedByApply` catches what
    // `effective` cannot: a DECLINED `proposed` group. There
    // `effectiveCategory` returns `answer.category ?? proposed` — non-null
    // even on a decline, because the decline lives in `accepted: false` while
    // the category stays stamped on the answer for the evidence row. Reading
    // only `effective` would render a declined card as claimable.
    const stayAwayExcluded =
      doesNotStayAway && effective === "travel_and_subsistence";
    const reason =
      !stayAwayExcluded && (effective === null || excludedByApply)
        ? exclusionReasonFor(
            p.outcome,
            deciding,
            isCash,
            excludedByApply,
            claimedByApply,
          )
        : null;

    // ⚠️ THE AUTHORITATIVE DERIVATION of which `exclusionReason` values reach
    // (and which never reach) this branch — the `fieldsFor` call and the
    // ordinary card's `exclusionReason: reason` below both POINT HERE rather
    // than re-deriving this a second and third time, so if this is ever wrong
    // again, fix it here and only here. (It has been wrong twice already: an
    // earlier version of this comment said only `"declined"` fails to take
    // this branch — omitting `"claimed_elsewhere"`, which fails it for the
    // exact same structural reason and was found and fixed in two rounds of
    // review before this consolidation.)
    //
    // ⚠️ CORRECTED AGAIN: ONE reason never takes this branch, not two.
    // `"declined"` requires a `proposed` outcome — only such a group has a
    // `confirm_*` answer to decline with, so `decidingAnswer` can return one
    // for no other kind — and so always fails `p.outcome.kind !== "proposed"`
    // below. `"claimed_elsewhere"` NO LONGER DOES: `exclusionReasonFor`'s
    // rescue check now returns it for ANY outcome kind whose customer-chosen
    // category `applyAnswers` then refuses as a double claim, which is exactly
    // the non-`proposed` case that used to be told it was still personal
    // spending while carrying a correction control that changed nothing. So
    // `claimed_elsewhere` reaches `excludedCard`, where `fieldsFor` gives it no
    // fields — the same outcome it has on the ordinary path, and for the same
    // reason (nothing to correct on a double-claim refusal).
    // A declined group is still a `proposed` outcome
    // with a real `confirm_batch`/`confirm_group` choice field — "None for
    // work" is what recorded the decline in the first place — so it falls
    // through to the ordinary path below and keeps that field, rather than
    // losing it to `excludedCard`'s `fields: []`. Two things depend on that
    // field surviving: spec §3.2 (a customer's own decline is theirs to
    // reverse with the card's ordinary choice control — there is no Task 5
    // control for this reason, because the existing one already works), and
    // `POST /api/dashboard/answers`' visibility check (`findFieldCard`),
    // which reads "no card carries this questionId" as UNCONDITIONALLY
    // ANSWERABLE — correct for a kind the form never renders, wrong for a
    // merchant whose card exists but was stripped of its fields.
    // A `proposed` group refused as a double claim also falls through here
    // and ends up with no fields regardless — `fieldsFor`'s own dispatch
    // returns `[]` for `claimed_elsewhere` deliberately (nothing to correct on
    // a double-claim refusal), not because anything stripped it.
    //
    // So FOUR reasons reach `excludedCard`: `never_allowable`, `personal` and
    // `unplaceable`'s two (none of which is ever a `proposed` outcome, so none
    // of them had a real field to lose), plus `claimed_elsewhere` for a rescued
    // group — see the correction above.
    if (reason !== null && p.outcome.kind !== "proposed") {
      cards.push(
        excludedCard(
          p,
          reason,
          // ⛔ THE SAME DERIVATION EVERY OTHER CARD USES — never `"excluded"`
          // by construction. See `excludedCard`'s own doc for the stranding
          // this closes: an UNANSWERED `personal`/`unplaceable` group is in
          // neither of `applyAnswers`' terminal buckets, so only
          // `buildQuestions`' outstanding set can say it still needs the
          // customer.
          cardStatusFor({
            merchantKeys: [p.group.merchantKey],
            vehicleId: null,
            outstanding,
            confirmed: applied.confirmed,
            excluded: applied.excluded,
            // EMPTY DELIBERATELY, exactly as on the ordinary path below — see
            // `cardStatusFor`'s doc (status.ts).
            reviewReasons: [],
          }),
          byId,
          outstandingQuestionIds,
        ),
      );
      continue;
    }

    // ⚠️ REACHABLE, not a defensive no-op — verified, not merely reasoned
    // about (see build.test.ts's regression test). `decidingAnswer` looks up
    // whatever row sits at the exact confirm questionId, REGARDLESS of that
    // row's own `kind` — `isValidAnswer` (app/api/dashboard/answers/route.ts)
    // never cross-checks that a stored answer's `kind` matches what its
    // `questionId` prefix implies. A row like `{questionId:
    // "confirm_batch:tesco", kind: "personal_spend", category: null}` reads
    // back as `effective === null` here (the mismatched `kind` satisfies
    // `personal_spend`'s branch in `effectiveCategory`, returning its
    // `category: null`) while ALSO satisfying `buildQuestions`'
    // `answered.has(id)` check — using the SAME questionId string — so the
    // group is not outstanding either. `effective === null` with
    // `reason === null` (i.e. reaching this point at all) is ONLY possible
    // for a `proposed` outcome: the other three kinds' `exclusionReasonFor`
    // branches are unconditional on the outcome kind alone, so any of them
    // reaching `effective === null` was already intercepted by the branch
    // above. Falling back to the RAW proposed category (never the
    // untrustworthy answer) rebuilds the ordinary ready-to-answer card
    // `cardStatusFor` would show for a genuinely unanswered group — visibly
    // wrong (nothing about it looks confirmed), and RECOVERABLE the moment a
    // fresh, well-formed answer supersedes the malformed row at this exact
    // questionId (`listAnswers` is latest-wins). A silently absent card is
    // not recoverable at all — the customer cannot fix what they cannot see.
    const claimCategory =
      effective ?? (p.outcome.kind === "proposed" ? p.outcome.category : null);
    // ⚠️ UNREACHABLE AT RUNTIME, kept for TYPE NARROWING ONLY. `p.outcome
    // .category` is a non-null `ExpenseCategoryId` for a `proposed` outcome,
    // and the proof two comments up already establishes `p.outcome.kind`
    // MUST be `"proposed"` whenever `effective` is null here — so this
    // `continue` can never actually fire. TypeScript cannot see that proof;
    // without this line `claimCategory` stays typed `ExpenseCategoryId |
    // null` for every use below (`presentationCategoryFor`, the motor check)
    // that requires a real category.
    if (claimCategory === null) continue;
    // ⚠️ SELECTED ON `effective`, NEVER RE-DERIVED FROM `p.outcome.category`
    // below — `motorGroups` (declared above the loop) is the vehicle block's
    // own input, so a `personal`/`unplaceable`/`never_allowable` group the
    // customer has RESCUED into `motor_and_fuel` is aggregated here exactly
    // like an ordinary categoriser proposal, rather than matching neither
    // this loop's per-merchant card (motor is never given one) nor the old
    // `vehicleGroupsFrom`'s own `outcome.category === "motor_and_fuel"`
    // filter (false for every rescued outcome, since none of them is ever
    // `proposed`) — which is how a rescued motor group used to vanish from
    // the page entirely while `applyAnswers` still confirmed it.
    if (claimCategory === "motor_and_fuel") {
      motorGroups.push(p.group);
      // `reason` here is exactly the same value a non-motor group's card
      // would have carried as its `exclusionReason` — computed above, before
      // this branch, from the SAME `exclusionReasonFor` call. Motor groups
      // never reach that card push (they are aggregated into the vehicle
      // card instead), so it is captured here rather than discarded.
      if (reason !== null)
        motorExclusionReasons.set(p.group.merchantKey, reason);
      continue; // aggregated below
    }

    const presentation = presentationCategoryFor(
      claimCategory,
      p.group,
      deciding?.kind === "confirm_batch" || deciding?.kind === "confirm_group"
        ? deciding.reviewGroup
        : undefined,
    );
    // Resolved ONCE and used by all three consumers below — the prefill, the
    // stale-answer suggestion, and the field the card writes to — so the id
    // read back can never drift from the id written. That drift is exactly
    // what made a high-confidence group's "Some for work" amount unsavable.
    //
    // ⚠️ NULL FOR A RESCUED group (a `personal`/`unplaceable`/`never_allowable`
    // outcome the customer has put back into a category via its OWN answer —
    // `personal_spend`, `place_unknown`, `cash_withdrawal` each have their
    // own answer kind). There is no `confirm_batch`/`confirm_group`
    // question for such a group — the confirmation already happened through
    // that other answer — so it carries no prefill and no choice field here,
    // only the figure `cardStatusFor` derives from `applied.confirmed`.
    const confirmQuestionId =
      p.outcome.kind === "proposed"
        ? confirmQuestionIdForOutcome(p.outcome, p.group.merchantKey)
        : null;
    const prior = confirmQuestionId
      ? priorAnswersForGroup(
          p.group.merchantKey,
          presentation,
          claimCategory,
          confirmQuestionId,
          p.group.totalPence,
          p.group.lines.length,
          byId,
        )
      : new Map<string, CardAnswerValue>();
    // What a STALE (filtered-out) confirm/group_work_amount/apportionment
    // answer for this exact merchant would have rendered as — computed from
    // `staleAnswers` alone, which is disjoint from `byId` above, so a field
    // never carries both a real `answer` and a `suggestion` at once.
    const suggestions = confirmQuestionId
      ? priorAnswersForGroup(
          p.group.merchantKey,
          presentation,
          claimCategory,
          confirmQuestionId,
          p.group.totalPence,
          p.group.lines.length,
          staleAnswers,
        )
      : new Map<string, CardAnswerValue>();
    const status = cardStatusFor({
      merchantKeys: [p.group.merchantKey],
      vehicleId: null,
      outstanding,
      confirmed: applied.confirmed,
      excluded: applied.excluded,
      // EMPTY DELIBERATELY — see `cardStatusFor`'s doc (status.ts). Every hold
      // that looks like a candidate is already told truthfully elsewhere, and
      // a merchant group has no hold of its own that no question represents.
      reviewReasons: [],
    });
    const workShare = prior.get("work_use_percent");
    // ⛔ THE RESCUED BRANCH IS NOT `[]`, and it used to be. A
    // `personal`/`unplaceable`/`never_allowable` group the customer has put
    // into a real category has no `confirm_batch`/`confirm_group` question —
    // `confirmQuestionId` is null for it — and the card was therefore given no
    // fields at all, losing the very control that had just been used.
    //
    // For `personal` and `place_unknown` there is a second route back
    // (`buildQuestions` re-asks those the moment the answer is removed, so
    // `editableAnswers` offers them on the all-answered branch). For
    // `deny_list_correction` there is NONE: spec §4.3 forbids a Question for
    // it, so `editableAnswers`' probe never asks it back and
    // `ChangeAnswerPanel` never lists it. A mis-tap therefore put a genuine
    // HMRC self-assessment payment into `draftTotalPence` and onto box 20 as
    // `customer_assertion`, irreversibly. The card keeps its own correction
    // control instead, prefilled with what they chose.
    //
    // ⚠️ THE CONTROL IS THE RESCUE ONE, never the presentation's ordinary
    // fields. `split()` and the accountancy/accommodation cases mint their
    // choice field under `confirmQuestionIdFor`, which falls back to
    // `confirm_group:<key>` — an id `decidingAnswer` does not read for a
    // non-`proposed` outcome, so the control would look answerable and change
    // nothing at all. `correctionReasonFor` (never `reason`, which is null
    // here by definition) selects the one control that writes the answer this
    // card's category actually came from.
    const correctionReason =
      p.outcome.kind === "proposed"
        ? null
        : correctionReasonFor(p.outcome, isCash);
    const fields = confirmQuestionId
      ? withSuggestions(
          fieldsFor({
            presentation,
            merchantKey: p.group.merchantKey,
            merchants: [p.group.exampleDescription],
            statementTotalPence: p.group.totalPence,
            vehicleId: null,
            vehicleKind: null,
            arrangementEstablished: false,
            answers: prior,
            // `reason` here: `null`, `"declined"`, or `"claimed_elsewhere"`
            // — see the guard's comment above the loop for the
            // authoritative derivation (why `claimed_elsewhere` reaches
            // here too, not only `null`/`"declined"`), and `ExclusionReason`'s
            // own doc (exclusion-reason.ts) for why a `use_of_home`
            // double-claim refusal can produce it at all.
            exclusionReason: reason,
            confirmQuestionId,
            rescued: false,
          }),
          suggestions,
        )
      : correctionReason === null
        ? // Unreachable: a `proposed` outcome always resolves a
          // `confirmQuestionId`, and every non-`proposed` kind yields a
          // correction reason. Kept so this expression is total rather than
          // resting on that argument.
          []
        : withCategoryAnswers(
            fieldsFor({
              presentation,
              merchantKey: p.group.merchantKey,
              merchants: [p.group.exampleDescription],
              statementTotalPence: p.group.totalPence,
              vehicleId: null,
              vehicleKind: null,
              arrangementEstablished: false,
              // Keyed by FIELD id, and the rescue control's value is keyed by
              // QUESTION id — filled by `withCategoryAnswers` around the call,
              // exactly as `excludedCard` does it.
              answers: new Map(),
              exclusionReason: correctionReason,
              confirmQuestionId: null,
              rescued: true,
            }),
            byId,
          );

    cards.push({
      id: p.group.merchantKey,
      stayAwayExcluded,
      presentationCategory: presentation,
      claimCategory,
      title: CARD_TITLES[presentation],
      merchants: [p.group.exampleDescription],
      groups: [p.group],
      statementTotalPence: p.group.totalPence,
      amountMeaning: FORM_COPY.amountMeaning,
      status: status.status,
      paymentSelectionConfirmed:
        deciding?.kind === "confirm_batch" || deciding?.kind === "confirm_group"
          ? deciding.accepted && deciding.paymentsConfirmed !== false
          : false,
      // True for a RESCUED group, whose `apportionment` question
      // `pushCategoryFollowUps` asks through the runner while this card
      // carries no field able to answer it.
      askedBelow: askedBelowFrom(status, fields, outstandingQuestionIds),
      questionBelow: questionBelowFrom(status, fields),
      // `reason` here: `null`, `"declined"`, or `"claimed_elsewhere"` — see
      // the guard's comment above the loop for the authoritative derivation
      // of that set (not repeated at each of its three use sites).
      exclusionReason: reason,
      aiExclusionOrigin: aiExclusionOriginFor(p, isCash),
      matchedPhrase: null,
      claimablePence: status.claimablePence,
      // Quantifiable only when a share is already known. Null otherwise —
      // Arco with no clothing answer has no possible figure, and inventing one
      // is the fabrication Rich forbids.
      possiblePence:
        status.status === "ready_for_draft" ||
        workShare?.kind !== "work_use_percent"
          ? status.possiblePence
          : applyWorkUse(p.group.totalPence, workShare.percent),
      fields,
      lines: p.group.lines,
    });
  }

  // ── The vehicle card, which aggregates several groups ──────────────────────
  if (hasVehicleEvidence(motorGroups, knownVehicles)) {
    const groups = motorGroups;
    // ⚠️ KNOWN LIMITATION: one card, aggregating every motor group. With two or
    // more vehicles on record the `vehicle_attribution` question is outstanding,
    // so the card reads `needs_answer` and nothing is claimed until the subbie
    // says which spend belongs to which vehicle. That is the safe direction;
    // splitting the card per vehicle before attribution is answered would have
    // to guess.
    const vehicle = knownVehicles.length === 1 ? knownVehicles[0] : null;
    const total = sumPence(groups);
    const prior = new Map(priorAnswersForVehicle(vehicle?.id ?? null, byId));
    // An empty roster is a saved "no van" answer. Keep its choice selected
    // while the vehicle card remains visible for merchant corrections.
    if (noVanAnswer)
      prior.set("vehicle_kind", { kind: "choice", value: "none" });
    const arrangement =
      vehicle !== null &&
      byId.get(questionId("vehicle_finance_type", vehicle.id))?.kind ===
        "vehicle_finance_type";

    const status = cardStatusFor({
      merchantKeys: groups.map((g) => g.merchantKey),
      vehicleId: vehicle?.id ?? null,
      ownsVehicleRoster: true,
      outstanding,
      confirmed: applied.confirmed,
      excluded: applied.excluded,
      // EMPTY DELIBERATELY, and this is the site that most looks like it wants
      // filling — see `cardStatusFor`'s doc (status.ts). A car's
      // finance-type-for-review hold is on its CAPITAL ALLOWANCE (SA103S box
      // 24.1/25), which this card does not total; it is withheld and worded in
      // lib/recompute/capital-allowance.ts. Surfacing it here would attribute
      // a box-25 hold to the box-20 running costs.
      reviewReasons: [],
    });
    const workShare = prior.get("work_use_percent");
    // Computed ONCE and reused for both the card's own `exclusionReason` and
    // the `fieldsFor` call below — see that field's comment for why neither
    // "always null" nor "always claimed_elsewhere" holds here. Reusing the
    // single value (rather than calling `vehicleCardExclusionReason` twice)
    // is what lets `fieldsFor`'s dispatch return the right control:
    // `declined` falls through to this card's ordinary vehicle fields
    // (unchanged), `claimed_elsewhere` returns none (nothing to correct).
    const vehicleExclusionReason =
      status.status === "excluded"
        ? vehicleCardExclusionReason(groups, motorExclusionReasons)
        : null;
    const vehicleFields = fieldsFor({
      presentation: "vehicle",
      // A vehicle card's fields never key on a merchant — the empty string
      // is deliberate, not a placeholder standing in for a real key.
      merchantKey: "",
      merchants: merchantNames(groups),
      statementTotalPence: total,
      vehicleId: vehicle?.id ?? null,
      vehicleKind: vehicle?.kind ?? null,
      arrangementEstablished: arrangement,
      answers: prior,
      exclusionReason: vehicleExclusionReason,
      // The vehicle card has no confirm_group/confirm_batch choice field at
      // all (`fieldsFor`'s "vehicle" case never calls `split()`), so there is
      // nothing for this to resolve — always null here.
      confirmQuestionId: null,
      // Never: this card carries no category control at all, so there is no
      // correction on it whose help text a rescue could change. A rescued
      // MOTOR group is aggregated onto this card, but its correction is
      // reached through the group's own card and never through this one.
      rescued: false,
    });
    const groupConfirmFields: CardField[] = proposals.flatMap((proposal) => {
      if (
        proposal.outcome.kind !== "proposed" ||
        !groups.some(
          (group) => group.merchantKey === proposal.group.merchantKey,
        )
      )
        return [];
      const id = confirmQuestionIdForOutcome(
        proposal.outcome,
        proposal.group.merchantKey,
      );
      const answer = byId.get(id);
      return [
        {
          id: `motor_confirm:${proposal.group.merchantKey}`,
          questionId: id,
          label: `Were any ${proposal.group.exampleDescription} payments for your van?`,
          control: "choice" as const,
          help:
            vehicleExclusionReason === "claimed_elsewhere"
              ? "Your earlier vehicle answer prevents a van-cost claim here. Use Category if we placed this merchant incorrectly."
              : "Select each work payment below. Any payment you leave unticked stays out of your claim.",
          when: null,
          options: [
            { value: "yes", label: "Van" },
            { value: "no", label: "Other" },
          ],
          answer:
            answer?.kind === "confirm_batch" || answer?.kind === "confirm_group"
              ? {
                  kind: "choice" as const,
                  value: answer.accepted ? "yes" : "no",
                }
              : null,
          suggestion: null,
        },
      ];
    });
    const fields = [...vehicleFields, ...groupConfirmFields];

    cards.push({
      id: vehicle?.id ?? "vehicle",
      presentationCategory: "vehicle",
      claimCategory: "motor_and_fuel",
      // ⚠️ NEVER index CARD_TITLES.vehicle directly for a vehicle card — only
      // `vehicleCardTitle` knows to fall back to the generic "Vehicle costs"
      // rather than guessing a kind.
      title: vehicleCardTitle(vehicle?.kind ?? null),
      merchants: merchantNames(groups),
      groups,
      statementTotalPence: total,
      amountMeaning: FORM_COPY.amountMeaning,
      status: status.status,
      noVanAnswer,
      paymentSelectionConfirmedByMerchantKey: Object.fromEntries(
        groupConfirmFields.map((field) => {
          const answer = field.questionId ? byId.get(field.questionId) : null;
          return [
            field.id.slice("motor_confirm:".length),
            (answer?.kind === "confirm_batch" ||
              answer?.kind === "confirm_group") &&
              answer.accepted,
          ];
        }),
      ),
      // Routinely true here, and it was never visible before: this card holds
      // a vehicle's work-use percentage and its finance type, while
      // `motor_method`, `vehicle_attribution`, `missing_vehicle_costs` and
      // every capital-allowance question are asked by the runner below.
      askedBelow: askedBelowFrom(status, fields, outstandingQuestionIds),
      questionBelow: questionBelowFrom(status, fields),
      // ⚠️ NOT "always null" — a vehicle card never goes through the
      // `excludedCard` HELPER, but it can still land on `status: "excluded"`.
      // ⚠️ CORRECTED: NOT always `claimed_elsewhere` either. A mileage lock
      // (`motorDisposition` "drop" for every group) is one route here, but a
      // motor merchant on an ACTUALS vehicle can also be individually
      // DECLINED via its own `confirm_batch`/`confirm_group` question —
      // `buildQuestions` only skips asking a DROPPED group
      // (`if (motorDisposed === "drop") continue;`), never a declined one —
      // and a decline is a different reason with a different control (spec
      // §3.2: the customer's own decline is theirs to reverse). Decided per
      // card via `vehicleCardExclusionReason`, across every group it
      // aggregates, rather than assumed from one cause.
      exclusionReason: vehicleExclusionReason,
      aiExclusionOrigin: null,
      matchedPhrase: null,
      claimablePence: status.claimablePence,
      countedPenceByMerchantKey: Object.fromEntries(
        groups.map((group) => [
          group.merchantKey,
          applied.confirmed
            .filter(
              (claim) => claim.proposal.group.merchantKey === group.merchantKey,
            )
            .reduce((sum, claim) => sum + claim.claimablePence, 0),
        ]),
      ),
      possiblePence:
        status.status === "ready_for_draft" ||
        workShare?.kind !== "work_use_percent"
          ? status.possiblePence
          : applyWorkUse(total, workShare.percent),
      fields,
      lines: groups.flatMap((g) => g.lines),
    });
  }

  // ── "Anything else?" — always last, always optional ────────────────────────
  // Also where home working is reached (spec §10): a field on this card, not a
  // question asked of everyone.
  //
  // ⚠️ ALL THREE FIELDS PREFILL FROM WHAT IS STORED. They used to hardcode
  // `answer: null`, and each null cost something different: the items list
  // rendered empty so a returning subbie could not see (or extend) what they
  // had already added, and — the sharp one — `works_from_home` read as
  // unanswered on every render, which RE-HID the hours field through its own
  // `when` gate. An existing hours figure was therefore invisible and could
  // only be overwritten blind, on the one answer here that reaches the return.
  const additionalItems = byId.get(questionId("additional_expenses"));
  const manualCosts = manualCostsFromAnswers(answers);
  const homeHours = byId.get(questionId("use_of_home_hours"));
  const hoursAnswered = homeHours?.kind === "use_of_home_hours";
  // ⚠️ ZERO HOURS IS A "NO", NOT AN UNANSWERED TOGGLE. `works_from_home` has no
  // `questionId` of its own, so the only way it can record a WITHDRAWAL is by
  // writing zero hours to `use_of_home_hours` — which is what its "No" option
  // now saves (see `choiceAnswerDraft` in components/dashboard/ExpenseCardView.tsx).
  // Reading "is there an answer?" alone would show "Yes" to someone who had
  // just said no, and re-reveal the hours field with 0 sitting in it.
  const worksFromHome = hoursAnswered && homeHours.hoursPerMonth > 0;
  cards.push({
    id: ALWAYS_OPEN_CARD_ID,
    presentationCategory: "other",
    claimCategory: "other",
    title: FORM_COPY.anythingElse,
    merchants: [],
    groups: [],
    statementTotalPence: 0,
    amountMeaning: FORM_COPY.amountMeaning,
    status: "needs_answer",
    // FALSE, and this card is the one place that cannot be derived: its
    // `needs_answer` is a construction (it is optional and never "answered" in
    // the outstanding sense — see `isAlwaysOpen` in ExpenseFormPage.tsx), not a
    // question anyone is waiting on, so there is nothing for the runner to be
    // asking instead. It is excluded from the badge for the same reason.
    askedBelow: false,
    questionBelow: false,
    // Optional, never excluded — there is nothing here to have a reason.
    exclusionReason: null,
    aiExclusionOrigin: null,
    matchedPhrase: null,
    possiblePence: null,
    claimablePence: null,
    fields: [
      {
        id: "items",
        taxYear,
        questionId: questionId("additional_expenses"),
        label: "Item and work cost",
        control: "item_amount_rows",
        help: FORM_COPY.anythingElseHelp,
        when: null,
        answer:
          additionalItems?.kind === "additional_expenses"
            ? {
                kind: "items",
                items: additionalItems.items.map((item) => ({ ...item })),
              }
            : null,
        // Case-level (no merchant group), so never subject to the scope filter.
        suggestion: null,
      },
      {
        id: "works_from_home",
        questionId: null,
        label: "Do you do paperwork at home?",
        control: "choice",
        help: "If you regularly do your books or quotes at home, we may be able to claim a small monthly amount.",
        when: null,
        options: [
          { value: "yes", label: "Yes" },
          { value: "no", label: "No" },
        ],
        // ⚠️ DERIVED FROM THE HOURS ANSWER, and this is NOT the circular gate
        // the rule doc forbids. That one would decide whether to ASK about home
        // working at all from whether an answer exists — permanently dead code,
        // since this field is the only route to that answer. This decides only
        // what the toggle DISPLAYS for someone who has already answered: the
        // field is offered to everyone either way. Without it the toggle reads
        // "unanswered" on every render and re-hides the hours field below,
        // making a stored figure invisible.
        //
        // Three states, not two: no answer at all (nothing chosen yet),
        // qualifying hours ("Yes"), and zero hours ("No" — a recorded
        // withdrawal, see `worksFromHome` above).
        answer: hoursAnswered
          ? { kind: "choice", value: worksFromHome ? "yes" : "no" }
          : null,
        suggestion: null,
      },
      {
        id: "use_of_home_hours",
        questionId: questionId("use_of_home_hours"),
        label: "Roughly how many hours a month?",
        control: "percentage",
        help: "An estimate is fine. We use HMRC's monthly flat rate, so we only need the hours.",
        when: { field: "works_from_home", equals: "yes" },
        min: 0,
        max: 400,
        answer: hoursAnswered
          ? { kind: "count", value: homeHours.hoursPerMonth }
          : null,
        suggestion: null,
      },
    ],
    lines: [],
  });

  const draftTotalPence =
    manualCostTotal(manualCosts) +
    cards.reduce(
      (sum, c) =>
        sum + (c.status === "ready_for_draft" ? (c.claimablePence ?? 0) : 0),
      0,
    );
  const heldTotalPence = cards.reduce(
    (sum, c) =>
      sum +
      (c.status === "needs_answer" || c.status === "needs_review"
        ? (c.possiblePence ?? 0)
        : 0),
    0,
  );

  // ⛔ EXCLUDED BY IDENTITY, NEVER BY AMOUNT. "Anything else?" is permanently
  // `needs_answer` with a null `possiblePence`, so it would make this flag
  // permanently true — but filtering on `statementTotalPence > 0` to keep it
  // out is WRONG, and wrong in the direction that matters: a subbie with a
  // vehicle on record and no motor spending yet gets a vehicle card with a
  // zero statement total (`hasVehicleEvidence` returns true on the known
  // vehicle alone), and THAT one is a real hold we cannot size. Excluding it
  // would print a bare "£0.00" over exactly the case the wording exists for.
  const hasUnquantifiedHold = cards.some(
    (c) =>
      c.id !== ALWAYS_OPEN_CARD_ID &&
      (c.status === "needs_answer" || c.status === "needs_review") &&
      c.possiblePence === null,
  );

  return {
    taxYear,
    ruleVersion: EXPENSE_FORM_RULE_VERSION,
    staysAway,
    stayAwayRelevant: cards.some(
      (card) => card.claimCategory === "travel_and_subsistence",
    ),
    isSpecimen: input.isSpecimen ?? false,
    cards,
    manualCosts,
    draftTotalPence,
    heldTotalPence,
    hasUnquantifiedHold,
  };
}
