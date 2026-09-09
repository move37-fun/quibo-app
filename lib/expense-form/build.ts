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
import { lineKeys, scopeStillCovers } from "./scope";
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
  answers: readonly Answer[];
  locks?: readonly MethodLock[];
  knownVehicles?: readonly Vehicle[];
  taxYear: string;
  /** Rich's specimen. Blocks authorisation downstream. */
  isSpecimen?: boolean;
  /**
   * From `LiveQuestionStore.listAnswerScopes`. Absent means every answer is
   * treated as in-scope (unfiltered) — the behaviour every caller had before
   * this parameter existed, so an omitted map never re-asks anything on its
   * own.
   */
  answerScopes?: ReadonlyMap<string, string | null>;
}

/**
 * The question KINDS that are keyed on a merchant group and therefore carry a
 * scope (see `fields.ts` — these are the only `questionId` calls that take a
 * `merchantKey`). Everything else (turnover, disposal, use-of-home, "anything
 * else", the vehicle roster, `vehicle_private_use`, ...) is case-level or
 * per-vehicle, has no group to go stale against, and must pass through this
 * filter untouched.
 *
 * ⚠️ `confirm_batch:` AND `confirm_group:` — BOTH, and the first was missing.
 * `buildQuestions` asks a HIGH-confidence proposal's group under
 * `confirm_batch:<key>` and every other one under `confirm_group:<key>` (see
 * `confirmQuestionIdForOutcome` below), and high confidence is the MAJORITY
 * path. With only the `confirm_group` prefix listed, a high-confidence group's
 * confirmation was recorded with a real scope digest by the save route and
 * then never read here, so the whole staleness mechanism could never fire for
 * exactly the groups it most applies to — a second upload silently widened
 * their claim, which is the defect this module exists to prevent.
 */
const GROUP_SCOPED_QUESTION_ID_PREFIXES = [
  "confirm_batch:",
  "confirm_group:",
  "group_work_amount:",
  "apportionment:",
] as const;

function isGroupScopedQuestionId(id: string): boolean {
  return GROUP_SCOPED_QUESTION_ID_PREFIXES.some((prefix) =>
    id.startsWith(prefix),
  );
}

/**
 * `questionId` is `${kind}:${merchantKey}` (lib/live-questions/types.ts
 * `questionId`) — the merchant key is everything after the first colon.
 * Only ever called on an id that has already passed `isGroupScopedQuestionId`.
 */
function merchantKeyFromQuestionId(id: string): string {
  return id.slice(id.indexOf(":") + 1);
}

/**
 * ⚠️ THE DEFECT THIS CLOSES (see lib/expense-form/scope.ts and the migration
 * it reads back). A second statement upload can add lines to a merchant group
 * that already has a confirm (`confirm_batch`/`confirm_group`),
 * `group_work_amount` or `apportionment` answer. The `question_id` is unchanged, so the "already answered?" check
 * would pass and an old "All for work" would silently cover transactions the
 * customer has never seen — the claim grows with nothing on screen to say so.
 *
 * Splits `answers` into what still counts (`inScope`, fed to BOTH
 * `buildQuestions` and `applyAnswers` — see the caller) and what a
 * since-changed group's answers used to say (`stale`, offered back as a
 * `CardField.suggestion` rather than applied). Only a group-scoped question id
 * is ever filtered; everything else is copied into `inScope` unconditionally.
 *
 * ⚠️ STALENESS IS DECIDED ONCE PER MERCHANT GROUP, NEVER PER QUESTION. A
 * group's confirm/`group_work_amount`/`apportionment` answers are
 * given together about ONE line set, so a later upload must age them out
 * together too — deciding per question lets them go stale in different
 * directions, and one of those directions over-claims:
 *
 *   confirm_group IN scope + group_work_amount OUT of scope (filtered alone)
 *   → `priorAnswersForGroup` sees `accepted: true` with NO amount answer,
 *     which is indistinguishable from the ALL state, so the card claims the
 *     group's FULL total instead of the smaller figure the subbie actually
 *     declared as work. Every individual figure involved is real, so this
 *     reconciles perfectly — it is exactly the class of error this whole
 *     mechanism exists to prevent, reintroduced by filtering too finely.
 *
 * (The reverse — confirm_group stale, amount fresh — is harmless on its own,
 * since no confirmation means no claim at all. But a rule that is safe in
 * one direction and unsafe in the other is not a rule to keep; grouping
 * first makes both directions behave the same way: fully re-asked.)
 *
 * `answerScopes` absent, or missing an entry for a given question id, means
 * "no scope information available" for THAT answer and contributes nothing
 * toward the group's staleness — the pre-existing behaviour, and the
 * direction that cannot widen a claim on its own. A recorded `null` scope,
 * by contrast, is the "answer predates the scope columns" case, and
 * `scopeStillCovers` treats that as NOT covering (re-ask) — the safe
 * direction, since the alternative is assuming an unknown scope still
 * applies, which is exactly the silent widening this whole mechanism exists
 * to prevent.
 */
function splitByScope(
  answers: readonly Answer[],
  proposals: readonly Proposal[],
  answerScopes: ReadonlyMap<string, string | null> | undefined,
): { inScope: readonly Answer[]; stale: ReadonlyMap<string, Answer> } {
  if (!answerScopes) return { inScope: answers, stale: new Map() };

  // Every merchant group's CURRENT transaction-id set, so a stored digest can
  // be checked against what the group looks like now rather than when it was
  // answered. Built from every proposal (not only `proposed` ones) so a
  // group that has since been excluded still has a real scope to compare
  // against, rather than being silently treated as "unknown group".
  const currentLineKeysByMerchant = new Map<string, readonly string[]>(
    proposals.map((p) => [p.group.merchantKey, lineKeys(p.group.lines)]),
  );

  // Pass 1: bucket every group-scoped answer by merchant key. A merchant
  // group can carry up to three answers (its confirm_batch/confirm_group
  // confirmation, group_work_amount, apportionment) and they must be judged
  // together.
  const scopedByMerchant = new Map<string, Answer[]>();
  for (const answer of answers) {
    if (!isGroupScopedQuestionId(answer.questionId)) continue;
    const merchantKey = merchantKeyFromQuestionId(answer.questionId);
    const bucket = scopedByMerchant.get(merchantKey);
    if (bucket) bucket.push(answer);
    else scopedByMerchant.set(merchantKey, [answer]);
  }

  // Pass 2: decide staleness ONCE per merchant key — stale if ANY member's
  // own recorded scope fails to cover the group's current transaction set.
  const staleMerchantKeys = new Set<string>();
  for (const [merchantKey, groupAnswers] of scopedByMerchant) {
    const currentIds = currentLineKeysByMerchant.get(merchantKey);
    if (currentIds === undefined) continue; // group no longer known — nothing to compare, not stale

    const anyMemberStale = groupAnswers.some((answer) => {
      if (!answerScopes.has(answer.questionId)) return false;
      const storedDigest = answerScopes.get(answer.questionId) ?? null;
      return !scopeStillCovers(storedDigest, currentIds);
    });
    if (anyMemberStale) staleMerchantKeys.add(merchantKey);
  }

  // Pass 3: filter using the GROUP-level verdict, preserving the original
  // answer order in `inScope`.
  const stale = new Map<string, Answer>();
  const inScope = answers.filter((answer) => {
    if (!isGroupScopedQuestionId(answer.questionId)) return true;
    const merchantKey = merchantKeyFromQuestionId(answer.questionId);
    if (!staleMerchantKeys.has(merchantKey)) return true;

    stale.set(answer.questionId, answer);
    return false;
  });

  return { inScope, stale };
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
  const { proposals, taxYear } = input;
  const locks = input.locks ?? [];
  const knownVehicles = input.knownVehicles ?? [];

  // ⚠️ THE READ SIDE OF THE SCOPE FIX. `answers` is split here, ONCE, into
  // what still counts (`answers`, reassigned below) and what a since-changed
  // group's answer used to say (`staleAnswers`). Both `buildQuestions` and
  // `applyAnswers` below MUST see the filtered list — filtering only the
  // question derivation would leave `applyAnswers` still minting a claim from
  // a stale answer, so the card would ask again while the money was already
  // counted, and the screen and the total would disagree.
  const { inScope: answers, stale: staleAnswers } = splitByScope(
    input.answers,
    proposals,
    input.answerScopes,
  );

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
        answer: null,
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
        answer: null,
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
        answer: null,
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
