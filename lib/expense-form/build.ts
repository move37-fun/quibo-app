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
import type {
  MethodLock,
  Vehicle,
  VehicleKind,
} from "@/lib/live-questions/method-lock";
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
 */
function priorAnswersForGroup(
  merchantKey: string,
  presentation: PresentationCategory,
  byId: ReadonlyMap<string, Answer>,
): ReadonlyMap<string, CardAnswerValue> {
  const out = new Map<string, CardAnswerValue>();
  const spec = CHOICE_FIELD_BY_PRESENTATION[presentation];

  const confirm = byId.get(questionId("confirm_group", merchantKey));
  const amount = byId.get(questionId("group_work_amount", merchantKey));
  const hasAmount = amount?.kind === "group_work_amount";

  if (spec && confirm?.kind === "confirm_group") {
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

/**
 * `Vehicle.kind` has three members (`VehicleKind` adds `motorcycle`, ruled out
 * for mileage-rate reasons Aaron gave 2026-08-10), but the title and field
 * helpers only know car/van — a motorcycle reads as unknown here rather than
 * mis-titling the card or guessing a rate we do not hold.
 */
function carOrVan(kind: VehicleKind | undefined): "car" | "van" | null {
  return kind === "car" || kind === "van" ? kind : null;
}

function merchantNames(groups: readonly MerchantGroup[]): readonly string[] {
  return [...new Set(groups.map((g) => g.exampleDescription))];
}

function sumPence(groups: readonly MerchantGroup[]): Pence {
  return groups.reduce((sum, g) => sum + g.totalPence, 0);
}

export function buildExpenseForm(input: BuildExpenseFormInput): ExpenseForm {
  const { proposals, answers, taxYear } = input;
  const locks = input.locks ?? [];
  const knownVehicles = input.knownVehicles ?? [];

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

    const prior = priorAnswersForGroup(p.group.merchantKey, presentation, byId);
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
      fields: fieldsFor({
        presentation,
        merchantKey: p.group.merchantKey,
        merchants: [p.group.exampleDescription],
        statementTotalPence: p.group.totalPence,
        vehicleId: null,
        vehicleKind: null,
        arrangementEstablished: false,
        answers: prior,
      }),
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
      title: vehicleCardTitle(carOrVan(vehicle?.kind)),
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
        vehicleKind: carOrVan(vehicle?.kind),
        arrangementEstablished: arrangement,
        answers: prior,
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
