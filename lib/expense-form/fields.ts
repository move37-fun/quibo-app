/**
 * Which fields each card carries, and which of them are visible right now.
 *
 * Ported from Rich's reference module (`quibo-code-for-gabriel.txt`,
 * `ruleVersion: '3.3'`) with our question ids substituted for his field names,
 * so an answer lands on the existing append-only `live_question_answers` row
 * rather than a parallel store.
 *
 * ⚠️ TWO SUPPRESSION BEHAVIOURS THAT LOOK LIKE ONE:
 *  - a STRUCTURAL fact already established OMITS the field (vehicle kind,
 *    arrangement for cars) — Rich's `if (!g.vehicleType)` /
 *    `if (!g.arrangementEstablished)`;
 *  - an ANSWERED VALUE still renders, PREFILLED, as an editable summary — his
 *    own output emits `work_percent` for the van and phone despite both being
 *    answered.
 * Conflating them either hides answers the subbie must be able to change, or
 * re-asks facts we already hold.
 *
 * ⚠️ DELIBERATE DEPARTURE FROM RICH'S REFERENCE (task-9 resolution 1): his
 * `workUsePercent` helper picks `questionId` as "apportionment when
 * `vehicleId` is null, else `vehicle_private_use`" — on a vehicle card with no
 * named vehicle that mints `apportionment:__vehicle__`, an id keyed on a
 * merchant that does not exist. Here the rule has THREE cases, keyed on the
 * card's presentation category as well as the vehicle id: a named vehicle uses
 * `vehicle_private_use`; a non-vehicle card (phone) uses `apportionment`; an
 * un-named vehicle gets a NULL questionId — the field renders (display-only)
 * but is not answerable until the subbie names the vehicle, exactly like
 * `vehicle_arrangement`'s null-when-unnamed case for cars below.
 */
import type { VehicleKind } from "@/lib/live-questions/method-lock";
import { questionId } from "@/lib/live-questions/types";
import type { Pence } from "@/lib/statement-parse/money";
import { CHOICE_OPTIONS, FORM_COPY, formatPence } from "./copy";
import type { ExclusionReason } from "./exclusion-reason";
import type { CardAnswerValue, CardField, PresentationCategory } from "./types";

export interface FieldContext {
  presentation: PresentationCategory;
  merchantKey: string;
  merchants: readonly string[];
  statementTotalPence: Pence;
  /**
   * WHICH CORRECTION CONTROL this card carries, or null for a card that needs
   * none. Read FIRST in `fieldsFor` — it wins over `presentation` for the
   * reasons that have their own control. See the dispatch's own comment for
   * which reasons those are and which deliberately fall through.
   *
   * ⚠️ NOT strictly "why this card is excluded", which is what it used to say.
   * For an excluded card the two coincide. For a RESCUED one they do not: the
   * group is claimable (`ExpenseCard.exclusionReason` is null on it, as the
   * card type requires) and still needs the classifier's own control, so it can
   * be corrected again. `build.ts` passes `correctionReasonFor`'s
   * outcome-derived value there — see that function's doc for the one-way
   * correction this closes.
   */
  exclusionReason: ExclusionReason | null;
  /**
   * True when the customer has ALREADY answered this card's correction with a
   * real category, so the control is their route BACK rather than their first
   * answer.
   *
   * It changes only the help text, and it has to: `FORM_COPY.denyListWarning`
   * is written in the past tense about a group we LEFT OUT ("We left this out
   * because the payment mentions “{matched}”…"), and its `{matched}` is
   * substituted by `ExpenseCardView` only when the CARD reads
   * `exclusionReason: "never_allowable"` — which a rescued card does not. So on
   * a rescued card that string is both untrue and rendered with a literal
   * `{matched}` in it. `FORM_COPY.correctionMade` replaces it for all three
   * category controls.
   */
  rescued: boolean;
  /** Null for a non-vehicle card. */
  vehicleId: string | null;
  /**
   * Suppresses the "which vehicle" question once ANY kind is already
   * established — including `"motorcycle"`, which this screen's own choice
   * options never offer (`CHOICE_OPTIONS.vehicleKind` is car/van only). A
   * motorcycle is still "established" in the sense this field checks: nothing
   * here re-asks a question whose answers could not represent it anyway.
   */
  vehicleKind: VehicleKind | null;
  /** Suppresses the arrangement question when already established. */
  arrangementEstablished: boolean;
  /** Prior answers, keyed by field id. */
  answers: ReadonlyMap<string, CardAnswerValue>;
  /**
   * The confirm question `buildQuestions` asks for this group —
   * `confirm_batch:<key>` for a HIGH-confidence proposal, `confirm_group:<key>`
   * for a low-confidence one — or `null` for a card with no confirm field at
   * all (the vehicle card never calls `split()`).
   *
   * ⚠️ RESOLVED BY `build.ts`, NEVER GUESSED HERE. This module used to
   * hardcode `questionId("confirm_group", ctx.merchantKey)` for every choice
   * field's questionId, but `buildQuestions` emits `confirm_batch` for a
   * high-confidence proposal — a DIFFERENT id. The mismatch was worse than a
   * double-ask: a card answer posted to `confirm_group:<key>` never satisfied
   * the outstanding `confirm_batch:<key>`, so the card read as answered on
   * screen while `buildQuestions` kept the group outstanding forever, and a
   * second answer given through the runner could contradict the first with
   * nothing to say which one the claim actually follows.
   *
   * `build.ts`'s `confirmQuestionIdForOutcome` derives this from the
   * proposal's own confidence — the same rule `buildQuestions` and
   * `decidingAnswer` (lib/live-questions/effective-category.ts) already use —
   * rather than searching the outstanding set, which has a timing bug:
   * `POST /api/dashboard/answers` rebuilds this form with the just-posted
   * answer already folded in to judge its own visibility, so at exactly the
   * moment a high-confidence merchant's own confirm answer needs to be found,
   * a search would see it as no-longer-outstanding and resolve wrong.
   * `confirm_group:<key>` (this module's fallback when `null`) is unreachable
   * for a real merchant card today, since every proposal reaching `split()`,
   * "accountancy" or "accommodation" has a confidence and therefore a
   * resolved id — it exists only for a hypothetical future card with no
   * confirm field of its own that still routes through the shared `field()`
   * plumbing.
   */
  confirmQuestionId: string | null;
}

/** `ctx.confirmQuestionId`, falling back to the plain `confirm_group` id. */
function confirmQuestionIdFor(ctx: FieldContext): string {
  return ctx.confirmQuestionId ?? questionId("confirm_group", ctx.merchantKey);
}

/** "Travis Perkins and Screwfix" / "Travis Perkins, Screwfix and Arco". */
function listMerchants(merchants: readonly string[]): string {
  if (merchants.length <= 1) return merchants[0] ?? "these payments";
  return `${merchants.slice(0, -1).join(", ")} and ${merchants[merchants.length - 1]}`;
}

function field(
  ctx: FieldContext,
  f: Omit<CardField, "answer" | "suggestion">,
): CardField {
  // `suggestion` defaults to null here — none of `fieldsFor`'s per-category
  // builders know about a stale group-scoped answer. `buildExpenseForm`
  // overrides it afterwards, per field, for a group-scoped card whose
  // recorded answer no longer covers the group's current transactions (see
  // lib/expense-form/scope.ts); every other field, including every case-level
  // one, keeps this null default untouched.
  return { ...f, answer: ctx.answers.get(f.id) ?? null, suggestion: null };
}

/**
 * Rich's `split()` — an all/some/none choice plus one work-amount box
 * revealed on "some". `amountLabel` exists because clothing relabels it (he
 * mutates `card.fields[1].label`; we pass it in — mutating an array index is
 * how that relabel silently attaches to the wrong field when a field is
 * added).
 */
function split(
  ctx: FieldContext,
  choiceId: string,
  label: string,
  help: string,
  options: readonly { value: string; label: string }[],
  amountLabel = "How much was for work?",
): CardField[] {
  return [
    field(ctx, {
      id: choiceId,
      questionId: confirmQuestionIdFor(ctx),
      label,
      control: "choice",
      help,
      when: null,
      options,
    }),
    field(ctx, {
      id: "work_amount_minor",
      questionId: questionId("group_work_amount", ctx.merchantKey),
      label: amountLabel,
      control: "money",
      help: "Enter only the work part of these payments. Leave it blank if you need help checking the amount.",
      // `equalsIfAnswered: "all"` (Task 20) keeps this box visible through a
      // correction FROM "Some" TO "All work" — see `CardField.when`'s doc.
      when: { field: choiceId, equals: "some", equalsIfAnswered: "all" },
      minMinor: 0,
      // Bounded by what was actually spent: a work part cannot exceed the total.
      maxMinor: ctx.statementTotalPence,
      // A subbie who knows the share but not the figure can type the share
      // instead. The amount stays what is stored — see `linkedShareTotalPence`.
      linkedShareTotalPence: ctx.statementTotalPence,
    }),
  ];
}

/**
 * The `work_use_percent` field's questionId — resolution 1's three cases.
 * See the file-header note for why this is not Rich's original two-case rule.
 */
function workUsePercentQuestionId(ctx: FieldContext): string | null {
  if (ctx.vehicleId !== null) {
    return questionId("vehicle_private_use", ctx.vehicleId);
  }
  if (ctx.presentation !== "vehicle") {
    // The phone case (and any other non-vehicle caller): one merchant group,
    // one apportionment question.
    return questionId("apportionment", ctx.merchantKey);
  }
  // A vehicle card with no named vehicle yet: a per-vehicle percentage has no
  // meaning without a vehicle id. Display-only until the subbie names it —
  // the save route already refuses a null-questionId field.
  return null;
}

/** The work-use percentage. Reaches a private-use answer via a server-side draft. */
function workUsePercent(ctx: FieldContext, help: string): CardField {
  return field(ctx, {
    id: "work_use_percent",
    questionId: workUsePercentQuestionId(ctx),
    label: "What percentage was for work?",
    control: "percentage",
    help,
    when: null,
    min: 0,
    max: 100,
    // The mirror of the money field's own flag: a subbie who knows the figure
    // but not the share can type the figure. The PERCENTAGE stays what is
    // stored — this card's claim is a share of a total that moves as more
    // statements land, so storing the amount would freeze a stale figure, and
    // an amount posted here would be a `group_work_amount`, which switches
    // apportionment off entirely (`claimFrom`, lib/live-questions/apply.ts).
    linkedShareTotalPence: ctx.statementTotalPence,
  });
}

export function fieldsFor(ctx: FieldContext): readonly CardField[] {
  const found = `We found ${formatPence(ctx.statementTotalPence)} at ${listMerchants(ctx.merchants)}.`;

  // ⚠️ EXCLUSION REASON WINS OVER PRESENTATION, and only for the reasons that
  // need their own control. `declined` deliberately falls through to the
  // ordinary switch below: a customer's own "All personal" is reversed with the
  // very same all/some/none control they used, prefilled to NONE by
  // `priorAnswersForGroup` — there is nothing extra to build for it.
  switch (ctx.exclusionReason) {
    case "personal":
      return [
        field(ctx, {
          id: "personal_category",
          questionId: questionId("personal_spend", ctx.merchantKey),
          label: "Was any of this for work?",
          control: "category",
          help: ctx.rescued
            ? FORM_COPY.correctionMade
            : FORM_COPY.personalWarning,
          when: null,
        }),
      ];
    case "never_allowable":
      return [
        field(ctx, {
          id: "deny_list_category",
          questionId: questionId("deny_list_correction", ctx.merchantKey),
          label: FORM_COPY.denyListCorrect,
          control: "category",
          // The matched phrase is substituted by the CARD, which has the
          // outcome; this module is not given it.
          //
          // ⚠️ ONLY WHILE THE GROUP IS STILL LEFT OUT. `denyListWarning` says
          // "We left this out because…", which a RESCUED group has not been,
          // and `ExpenseCardView` substitutes its `{matched}` only for a card
          // reading `exclusionReason: "never_allowable"` — which a rescued card
          // does not — so leaving it here would render a literal `{matched}`
          // under an untrue sentence. See `FieldContext.rescued`.
          help: ctx.rescued
            ? FORM_COPY.correctionMade
            : FORM_COPY.denyListWarning,
          when: null,
        }),
      ];
    case "cash_withdrawal":
      return [
        field(ctx, {
          id: "cash_withdrawal",
          questionId: questionId("cash_withdrawal", ctx.merchantKey),
          label: "What was this cash withdrawal for?",
          control: "cash_withdrawal",
          help: "A statement shows cash leaving your account, but not what it was spent on. Enter only the amount spent for work.",
          when: null,
        }),
      ];
    // ⚠️ ADDED DURING TASK 4's FIX ROUND — a sixth reason this plan was written
    // without. An accepted (or unanswered) `proposed` group that `applyAnswers`
    // excludes through a DOUBLE-CLAIM REFUSAL: the mileage lock already claiming
    // this spend as part of a flat rate, or the use-of-home flat rate already
    // covering it. Before it existed such a card was stamped
    // `exclusionReason: null`, which the field's own doc defines as *claimable* —
    // so the card read as claimable while its status said excluded, and any
    // renderer keyed on the reason showed it no explanation at all.
    //
    // NO CONTROL, and that is the point: unlike every other reason here, there
    // is nothing for the customer to correct. The cost is not disallowed and was
    // not misread — it is genuinely claimed, by a different mechanism. Offering
    // a category picker would invite them to claim it twice. The card needs a
    // truthful sentence and nothing else, and "this is already claimed a
    // different way" is a different sentence from "you declined this".
    //
    // ⛔ WHOLE-GROUP ONLY, AND THAT IS WHY `return []` IS STILL RIGHT. Per-line
    // dispositions let ONE cluster of a group be refused while another survives,
    // and stripping the controls off such a card would leave the subbie looking
    // at a live `ready_for_draft` figure with nothing on the card to change —
    // which reads as a card-layer bug rather than the refusal it is. That case
    // never arrives here: `exclusionReasonFor` returns NULL for a partly-refused
    // group (see its `claimedByApply` parameter), so it falls through to the
    // presentation switch below and keeps its ordinary fields. Do not "handle"
    // the partial case here by returning fields for this reason — that would
    // put a picker on a genuinely fully-refused card.
    case "claimed_elsewhere":
      return [];
    case "place_unknown":
      return [
        field(ctx, {
          id: "place_unknown_category",
          questionId: questionId("place_unknown", ctx.merchantKey),
          label: "What was this payment for?",
          control: "category",
          help: ctx.rescued
            ? FORM_COPY.correctionMade
            : "We couldn't tell what this one was. Tell us and we'll put it in the right place.",
          when: null,
        }),
      ];
    case "declined":
    case null:
      break;
  }

  switch (ctx.presentation) {
    case "tools_materials":
      return split(
        ctx,
        "business_use",
        "Were these purchases for work?",
        `${found} Leave out anything bought for personal use.`,
        CHOICE_OPTIONS.toolsBusinessUse,
      );

    case "clothing":
      return split(
        ctx,
        "qualifying_clothing",
        "Were these safety boots, protective clothing or uniform?",
        "These can qualify for work. Everyday clothes do not qualify just because you wear them on site.",
        CHOICE_OPTIONS.qualifyingClothing,
        "Cost of safety clothing or uniform only",
      );

    // ⚠️ TWO FIELDS, AND THE CONFIRMATION IS THE ONE THAT CLEARS THE CARD.
    // This case returned the percentage alone, which writes
    // `apportionment:<key>` — but the question holding a phone card open is the
    // group's CONFIRMATION (`confirm_batch:`/`confirm_group:`), which nothing
    // here asked. The card was therefore structurally unable to clear itself:
    // the subbie typed a work share, it saved, and the "Needs your answer"
    // badge never moved, with the real question only reachable through the
    // runner below. See the build tests covering this.
    //
    // The percentage is NOT gated on the confirmation (`when: null`). Gating it
    // would hide the field from `visibleCardFields`, which is what the save
    // route judges answerability from, so an apportionment posted before the
    // confirmation had landed would start 400ing. Both stay visible; a declined
    // group simply never reaches a claim, which `applyAnswers` already handles.
    case "phone":
      return [
        field(ctx, {
          id: "phone_business_use",
          questionId: confirmQuestionIdFor(ctx),
          label: "Do you use this for work?",
          control: "choice",
          help: `${found} Phone and internet costs can be claimed for the work share.`,
          when: null,
          options: CHOICE_OPTIONS.phoneBusinessUse,
        }),
        workUsePercent(
          ctx,
          "Choose the share used for work calls and data. We work out the personal share for you.",
        ),
      ];

    case "vehicle": {
      const fields: CardField[] = [];
      // STRUCTURAL: omitted entirely once known. Rich is explicit that an
      // unknown kind is asked rather than guessed, because the kind changes the
      // tax treatment — a car's allowance reaches box 24.1 or 25, never box 20.
      if (ctx.vehicleKind === null) {
        fields.push(
          field(ctx, {
            id: "vehicle_kind",
            questionId: questionId("vehicle_roster"),
            label: "Which vehicle were these payments for?",
            control: "choice",
            help: "This helps us use the right rules for the vehicle.",
            when: null,
            options: CHOICE_OPTIONS.vehicleKind,
          }),
        );
      }
      fields.push(
        workUsePercent(
          ctx,
          `${found} Give the work-use share so we can leave out personal use.`,
        ),
      );
      // Car ownership can affect capital allowances, so ask this only for a
      // car. VanSetup already collects the van's finance details in the
      // previous step; asking again here would give the van two answers.
      if (ctx.vehicleKind === "car" && !ctx.arrangementEstablished) {
        fields.push(
          field(ctx, {
            id: "vehicle_arrangement",
            questionId:
              ctx.vehicleId === null
                ? null
                : questionId("vehicle_finance_type", ctx.vehicleId),
            label: "How do you pay for this vehicle?",
            control: "choice",
            help: "This tells us whether to check rental payments or the cost of buying it.",
            when: null,
            options: CHOICE_OPTIONS.vehicleArrangement,
          }),
        );
      }
      return fields;
    }

    case "accountancy":
      return [
        field(ctx, {
          id: "service",
          questionId: confirmQuestionIdFor(ctx),
          label: "What did the accountant do?",
          control: "choice",
          help: "The fee may cover business accounts, your personal tax return or both.",
          when: null,
          options: CHOICE_OPTIONS.accountancyService,
        }),
        field(ctx, {
          id: "business_fee_minor",
          questionId: questionId("group_work_amount", ctx.merchantKey),
          label: "Business accounts part of the fee",
          control: "money",
          help: "Use only the amount for the business accounts or bookkeeping.",
          // `equalsIfAnswered: "business_accounts"` (Task 20) keeps this box
          // visible through a correction FROM "Both" TO "Business accounts /
          // bookkeeping" — see `CardField.when`'s doc.
          when: {
            field: "service",
            equals: "both",
            equalsIfAnswered: "business_accounts",
          },
          minMinor: 0,
          maxMinor: ctx.statementTotalPence,
        }),
      ];

    // ⚠️ Task 17: `trip_costs` (control `linked_costs`) used to follow this
    // field, asking "Any travel or meals for this trip?" with NO way to
    // answer it — linking the trip's own parsed lines needs a new `Answer`
    // kind and is a separate PR (spec §8). Until then this field's `help`
    // points the subbie at "Anything else?" instead, which is a route that
    // actually exists.
    case "accommodation":
      return [
        field(ctx, {
          id: "overnight_work",
          questionId: confirmQuestionIdFor(ctx),
          label: "Was this an overnight work trip?",
          control: "choice",
          help: `${found} Confirm whether it was for staying away for work. ${FORM_COPY.accommodationTripCosts}`,
          when: null,
          options: CHOICE_OPTIONS.overnightWork,
        }),
      ];

    // Everything else, including an unmatched professional fee, insurance,
    // training and parking. Rich: "do not make a new questionnaire for each
    // category."
    case "other":
      return split(
        ctx,
        "business_use",
        "Were these payments for work?",
        `${found} Leave out anything that was personal.`,
        CHOICE_OPTIONS.toolsBusinessUse,
      );

    case "subsistence":
    case "travel":
      return [
        field(ctx, {
          id: "business_use",
          questionId: confirmQuestionIdFor(ctx),
          label:
            ctx.presentation === "subsistence"
              ? "Were any of these meals for work travel?"
              : "Were any of these payments for work travel?",
          control: "choice",
          help:
            ctx.presentation === "subsistence"
              ? `${found} Only meals while working away from your normal area may qualify. Regular lunches and household shopping do not. Tick eligible payments individually.`
              : `${found} Tick only the journeys that were for work.`,
          when: null,
          options: CHOICE_OPTIONS.paymentWorkUse,
        }),
      ];
  }
}

/**
 * Rich's `visibleFields` — a field with a `when` shows only when that field's
 * answer matches.
 *
 * ⚠️ The SERVER recomputes this on save and refuses an answer to a field that is
 * not visible. The client reveals live for responsiveness only; without the
 * server check a group answered "All personal" could still carry a work amount.
 *
 * ⚠️ `equalsIfAnswered` (Task 20) is the SECOND branch below, deliberately
 * gated on `answers.has(f.id)` rather than on the gate value alone — a FRESH
 * "All work" (no prior answer for THIS field) must still hide the money
 * box, so the extra reveal only fires once this field already carries a
 * value. `priorAnswersForGroup` (build.ts) sets that prior value whenever a
 * `group_work_amount` answer exists, independent of which choice value it
 * derives — so this is exactly "does a corrected figure already exist for
 * this field", not "was ALL just selected".
 */
export function visibleCardFields(
  fields: readonly CardField[],
  answers: ReadonlyMap<string, CardAnswerValue>,
): readonly CardField[] {
  return fields.filter((f) => {
    if (f.when === null) return true;
    const gate = answers.get(f.when.field);
    if (gate?.kind !== "choice") return false;
    if (gate.value === f.when.equals) return true;
    return (
      f.when.equalsIfAnswered !== undefined &&
      gate.value === f.when.equalsIfAnswered &&
      answers.has(f.id)
    );
  });
}
