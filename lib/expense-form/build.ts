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
import type { MerchantGroup, Proposal } from "@/lib/expense-categorise/types";
import { applyAnswers } from "@/lib/live-questions/apply";
import type { MethodLock, Vehicle } from "@/lib/live-questions/method-lock";
import { buildQuestions } from "@/lib/live-questions/questions";
import type { Answer } from "@/lib/live-questions/types";
import { questionId } from "@/lib/live-questions/types";
import type { Pence } from "@/lib/statement-parse/money";
import { CARD_TITLES, FORM_COPY, vehicleCardTitle } from "./copy";
import { fieldsFor } from "./fields";
import {
  applyWorkUse,
  asPrivateUsePercent,
  workUsePercentFromPrivate,
} from "./percent";
import { isSuppressed, presentationCategoryFor } from "./presentation-category";
import { cardStatusFor } from "./status";
import {
  type CardAnswerValue,
  type CardField,
  EXPENSE_FORM_RULE_VERSION,
  type ExpenseCard,
  type ExpenseForm,
  type PresentationCategory,
} from "./types";
import { hasVehicleEvidence, vehicleGroupsFrom } from "./vehicle-card";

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
   * `POST /api/dashboard/authorise` snapshots `applyAnswers` into
   * `return_authorisations`, so a filter that only ran here was skipped by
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
  accommodation: {
    fieldId: "overnight_work",
    // No group_work_amount is ever recorded for accommodation — the amount
    // reveal there is `trip_costs` (linked_costs), not a money box.
    amountFieldId: null,
    all: "yes",
    some: null,
    none: "no",
  },
};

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
 */
function priorAnswersForGroup(
  merchantKey: string,
  presentation: PresentationCategory,
  confirmQuestionId: string,
  byId: ReadonlyMap<string, Answer>,
): ReadonlyMap<string, CardAnswerValue> {
  const out = new Map<string, CardAnswerValue>();
  const spec = CHOICE_FIELD_BY_PRESENTATION[presentation];

  const confirm = byId.get(confirmQuestionId);
  const amount = byId.get(questionId("group_work_amount", merchantKey));
  const hasAmount = amount?.kind === "group_work_amount";

  // ONE `Answer` member covers both confirm kinds (`kind: "confirm_batch" |
  // "confirm_group"`, lib/live-questions/types.ts) and both carry `accepted`,
  // so either satisfies this read — `confirmQuestionId` is what decides which
  // one this group's answer is actually stored under.
  if (
    spec &&
    (confirm?.kind === "confirm_group" || confirm?.kind === "confirm_batch")
  ) {
    // Table from resolution 1: declined -> NONE; accepted with an amount ->
    // SOME (falling back to ALL if this category has no SOME state, which
    // should never actually happen for accommodation); accepted with no
    // amount -> ALL. No confirm answer at all leaves the field unset, which
    // `fieldsFor`'s `field()` reads back as `null` — pending, never coerced.
    const value = !confirm.accepted
      ? spec.none
      : hasAmount && spec.some !== null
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
  const share = byId.get(questionId("apportionment", merchantKey));
  if (share?.kind === "apportionment") {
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

  const outstanding = buildQuestions(proposals, answers, locks, knownVehicles);
  const applied = applyAnswers(proposals, answers, locks, knownVehicles);
  const byId = new Map(answers.map((a) => [a.questionId, a]));

  const cards: ExpenseCard[] = [];

  // ── Non-motor cards, one per merchant group ────────────────────────────────
  for (const p of proposals) {
    if (p.outcome.kind !== "proposed") {
      // `never_allowable` and `personal` belong in the collapsed "Not counted as
      // expenses" list, not among the questions — Rich: "No routine question.
      // Let the customer correct an incorrect classification."
      cards.push({
        id: p.group.merchantKey,
        presentationCategory: "other",
        claimCategory: "other",
        title: p.group.exampleDescription,
        merchants: [p.group.exampleDescription],
        groups: [p.group],
        statementTotalPence: p.group.totalPence,
        amountMeaning: FORM_COPY.amountMeaning,
        status: "excluded",
        possiblePence: null,
        claimablePence: null,
        fields: [],
        lines: p.group.lines,
      });
      continue;
    }

    const claimCategory = p.outcome.category;
    if (claimCategory === "motor_and_fuel") continue; // aggregated below

    const presentation = presentationCategoryFor(claimCategory, p.group);
    // Suppressed: no card at all. The group is still preserved in the review
    // record as NOT INCLUDED — never as legally disallowed.
    if (isSuppressed(presentation)) continue;

    // Resolved ONCE and used by all three consumers below — the prefill, the
    // stale-answer suggestion, and the field the card writes to — so the id
    // read back can never drift from the id written. That drift is exactly
    // what made a high-confidence group's "Some for work" amount unsavable.
    const confirmQuestionId = confirmQuestionIdForOutcome(
      p.outcome,
      p.group.merchantKey,
    );
    const prior = priorAnswersForGroup(
      p.group.merchantKey,
      presentation,
      confirmQuestionId,
      byId,
    );
    // What a STALE (filtered-out) confirm/group_work_amount/apportionment
    // answer for this exact merchant would have rendered as — computed from
    // `staleAnswers` alone, which is disjoint from `byId` above, so a field
    // never carries both a real `answer` and a `suggestion` at once.
    const suggestions = priorAnswersForGroup(
      p.group.merchantKey,
      presentation,
      confirmQuestionId,
      staleAnswers,
    );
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

    cards.push({
      id: p.group.merchantKey,
      presentationCategory: presentation,
      claimCategory,
      title: CARD_TITLES[presentation],
      merchants: [p.group.exampleDescription],
      groups: [p.group],
      statementTotalPence: p.group.totalPence,
      amountMeaning: FORM_COPY.amountMeaning,
      status: status.status,
      claimablePence: status.claimablePence,
      // Quantifiable only when a share is already known. Null otherwise —
      // Arco with no clothing answer has no possible figure, and inventing one
      // is the fabrication Rich forbids.
      possiblePence:
        status.status === "ready_for_draft" ||
        workShare?.kind !== "work_use_percent"
          ? status.possiblePence
          : applyWorkUse(p.group.totalPence, workShare.percent),
      fields: withSuggestions(
        fieldsFor({
          presentation,
          merchantKey: p.group.merchantKey,
          merchants: [p.group.exampleDescription],
          statementTotalPence: p.group.totalPence,
          vehicleId: null,
          vehicleKind: null,
          arrangementEstablished: false,
          answers: prior,
          confirmQuestionId,
        }),
        suggestions,
      ),
      lines: p.group.lines,
    });
  }

  // ── The vehicle card, which aggregates several groups ──────────────────────
  if (hasVehicleEvidence(proposals, knownVehicles)) {
    const groups = vehicleGroupsFrom(proposals);
    // ⚠️ KNOWN LIMITATION: one card, aggregating every motor group. With two or
    // more vehicles on record the `vehicle_attribution` question is outstanding,
    // so the card reads `needs_answer` and nothing is claimed until the subbie
    // says which spend belongs to which vehicle. That is the safe direction;
    // splitting the card per vehicle before attribution is answered would have
    // to guess.
    const vehicle = knownVehicles.length === 1 ? knownVehicles[0] : null;
    const total = sumPence(groups);
    const prior = priorAnswersForVehicle(vehicle?.id ?? null, byId);
    const arrangement =
      vehicle !== null &&
      byId.get(questionId("vehicle_finance_type", vehicle.id))?.kind ===
        "vehicle_finance_type";

    const status = cardStatusFor({
      merchantKeys: groups.map((g) => g.merchantKey),
      vehicleId: vehicle?.id ?? null,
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
      claimablePence: status.claimablePence,
      possiblePence:
        status.status === "ready_for_draft" ||
        workShare?.kind !== "work_use_percent"
          ? status.possiblePence
          : applyWorkUse(total, workShare.percent),
      fields: fieldsFor({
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
        // The vehicle card has no confirm_group/confirm_batch choice field at
        // all (`fieldsFor`'s "vehicle" case never calls `split()`), so there is
        // nothing for this to resolve — always null here.
        confirmQuestionId: null,
      }),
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
    id: "additional_expenses",
    presentationCategory: "other",
    claimCategory: "other",
    title: FORM_COPY.anythingElse,
    merchants: [],
    groups: [],
    statementTotalPence: 0,
    amountMeaning: FORM_COPY.amountMeaning,
    status: "needs_answer",
    possiblePence: null,
    claimablePence: null,
    fields: [
      {
        id: "items",
        questionId: questionId("additional_expenses"),
        label: "Item and work cost",
        control: "item_amount_rows",
        help: FORM_COPY.anythingElseHelp,
        when: null,
        answer:
          additionalItems?.kind === "additional_expenses"
            ? {
                kind: "items",
                // `Answer` stores `workPence`; the card renders `pence`. Mapped
                // rather than spread, so the two shapes cannot silently merge.
                items: additionalItems.items.map((i) => ({
                  label: i.label,
                  pence: i.workPence,
                })),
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

  const draftTotalPence = cards.reduce(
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

  return {
    taxYear,
    ruleVersion: EXPENSE_FORM_RULE_VERSION,
    isSpecimen: input.isSpecimen ?? false,
    cards,
    draftTotalPence,
    heldTotalPence,
  };
}
