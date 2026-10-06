import { describe, expect, it } from "vitest";
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategoryId,
} from "@/config/expense-categories";
import { disposition } from "@/lib/dispositions/test-fixtures";
import {
  asProposal,
  type CandidateLine,
  type MerchantGroup,
  type Proposal,
} from "@/lib/expense-categorize/types";
import { applyAnswers } from "@/lib/live-questions/apply";
import type { Vehicle } from "@/lib/live-questions/method-lock";
import { buildQuestions } from "@/lib/live-questions/questions";
import { type Answer, questionId } from "@/lib/live-questions/types";
import { splitByScope } from "./answer-scope";
import { buildExpenseForm, canPostGroupWorkAmount } from "./build";
import { CARD_TITLES } from "./copy";
import { visibleCardFields } from "./fields";
import { presentationCategoryFor } from "./presentation-category";
import { reviewGroups } from "./review-groups";
import { dispositionKeys, lineKeys, scopeDigest } from "./scope";

/**
 * ⚠️ HIGH confidence by default, because that is what the categoriser produces
 * for an unambiguous merchant and therefore the path nearly every real card
 * takes. It also decides which id the group's confirmation is stored under:
 * `confirm_batch:<key>` at high confidence, `confirm_group:<key>` otherwise
 * (`confirmQuestionIdForOutcome`, build.ts). Pass `"medium"` to exercise the
 * `confirm_group` half.
 */
function proposal(
  merchantKey: string,
  category: ExpenseCategoryId,
  totalPence: number,
  exampleDescription = merchantKey.toUpperCase(),
  confidence: "high" | "medium" | "low" = "high",
): Proposal {
  return asProposal({
    group: { merchantKey, exampleDescription, lines: [], totalPence },
    outcome: {
      kind: "proposed",
      category,
      confidence,
      reason: "Test proposal.",
    },
  });
}

/**
 * A bare `MerchantGroup`, for building a non-`proposed` fixture directly
 * (`proposal()` above always wraps a `proposed` outcome, which these need to
 * NOT have).
 */
function group(merchantKey: string, totalPence: number): MerchantGroup {
  return {
    merchantKey,
    exampleDescription: merchantKey.toUpperCase(),
    lines: [],
    totalPence,
  };
}

/** One candidate line, for building a group whose scope digest is meaningful. */
function line(
  date: string,
  description: string,
  moneyOutPence: number,
): CandidateLine {
  return { date, description, moneyOutPence };
}

/**
 * A proposal built from real lines, so `scopeDigest(lineKeys(...))` differs
 * when the line set changes — `proposal()` above always uses `lines: []`,
 * which cannot exercise the scope filter.
 *
 * ⚠️ Confidence is HIGH, and the scope tests below key their answers on
 * `confirm_batch:<key>` to match. It used to be "medium", with a comment
 * saying a `confirm_group` answer "would silently orphan against a
 * high-confidence proposal" — true at the time, and a product DEFECT written
 * up as a test-setup rule: `GROUP_SCOPED_QUESTION_ID_PREFIXES` omitted
 * `confirm_batch:`, so the staleness filter could never fire for the majority
 * (high-confidence) path at all. Both halves are fixed in build.ts, so these
 * tests now run against the confidence a real card actually has.
 */
function proposalWithLines(
  merchantKey: string,
  category: ExpenseCategoryId,
  lines: readonly CandidateLine[],
  exampleDescription = merchantKey.toUpperCase(),
): Proposal {
  return asProposal({
    group: {
      merchantKey,
      exampleDescription,
      lines,
      totalPence: lines.reduce((sum, l) => sum + l.moneyOutPence, 0),
    },
    outcome: {
      kind: "proposed",
      category,
      confidence: "high",
      reason: "Test proposal.",
    },
  });
}

const TAX_YEAR = "2025/26";

/**
 * The composition every real caller performs: `splitByScope` first, then
 * `buildExpenseForm` over the in-scope half with the stale half passed
 * through for the "you previously said…" suggestions.
 *
 * ⚠️ `buildExpenseForm` NO LONGER FILTERS BY SCOPE — the split moved out to
 * the callers (lib/expense-form/answer-scope.ts explains why: the questions
 * page and the authorise route derive figures from `listAnswers` WITHOUT ever
 * calling this function, so a filter living inside it was skipped by the two
 * surfaces that turn an answer into money). These tests therefore compose the
 * two exactly as the page does, rather than passing a scope map to a function
 * that would ignore it.
 */
function formWithScopes(input: {
  proposals: readonly Proposal[];
  answers: readonly Answer[];
  answerScopes?: ReadonlyMap<string, string | null>;
  taxYear: string;
}) {
  const { inScope, stale } = splitByScope(
    input.answers,
    input.proposals,
    input.answerScopes,
  );
  return buildExpenseForm({
    proposals: input.proposals,
    answers: inScope,
    staleAnswers: stale,
    taxYear: input.taxYear,
  });
}

describe("buildExpenseForm", () => {
  it("reads an empty Some work selection as incomplete and keeps the Form step gated", () => {
    const expense = proposalWithLines("screwfix", "materials", [
      line("2025-08-12", "SCREWFIX", 4_200),
      line("2025-08-13", "SCREWFIX", 3_000),
    ]);
    const answer: Answer = {
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
      selectedLineKeys: [],
    };
    const pending = buildExpenseForm({
      proposals: [expense],
      answers: [answer],
      taxYear: TAX_YEAR,
    });
    const card = pending.cards.find((candidate) => candidate.id === "screwfix");
    expect(
      card?.fields.find((field) => field.id === "business_use")?.answer,
    ).toEqual({ kind: "choice", value: "some" });
    expect(card?.status).toBe("needs_answer");
    expect(pending.draftTotalPence).toBe(0);

    const selected = buildExpenseForm({
      proposals: [expense],
      answers: [{ ...answer, selectedLineKeys: ["selected-payment"] }],
      taxYear: TAX_YEAR,
    });
    expect(
      selected.cards.find((candidate) => candidate.id === "screwfix")?.status,
    ).toBe("ready_for_draft");
  });

  it("keeps the van card unanswered while the vehicle roster is missing, even if a merchant was confirmed", () => {
    const motor = proposal("shell", "motor_and_fuel", 18_600);
    const confirmed: Answer = {
      questionId: "confirm_batch:shell",
      kind: "confirm_batch",
      accepted: true,
      category: "motor_and_fuel",
    };
    const form = buildExpenseForm({
      proposals: [motor],
      answers: [confirmed],
      taxYear: TAX_YEAR,
    });
    const van = form.cards.find(
      (card) => card.presentationCategory === "vehicle",
    );
    expect(van?.status).toBe("needs_answer");
    expect(van?.fields.map((field) => field.questionId)).toContain(
      questionId("vehicle_roster"),
    );
    expect(form.draftTotalPence).toBe(0);

    const noVan: Answer = {
      questionId: "vehicle_roster",
      kind: "vehicle_roster",
      vehicles: [],
    };
    const settled = buildExpenseForm({
      proposals: [motor],
      answers: [{ ...confirmed, accepted: false }, noVan],
      taxYear: TAX_YEAR,
    });
    expect(
      buildQuestions([motor], [{ ...confirmed, accepted: false }, noVan]).some(
        (question) => question.kind === "vehicle_roster",
      ),
    ).toBe(false);
    expect(
      settled.cards.find((card) => card.presentationCategory === "vehicle")
        ?.noVanAnswer,
    ).toBe(true);
    expect(
      settled.cards
        .find((card) => card.presentationCategory === "vehicle")
        ?.fields.find((field) => field.id === "vehicle_kind")?.answer,
    ).toEqual({ kind: "choice", value: "none" });
  });
  it("restores a customer's Food choice after reclassifying a merchant", () => {
    const form = buildExpenseForm({
      proposals: [
        asProposal({
          group: {
            merchantKey: "corner shop",
            exampleDescription: "CORNER SHOP",
            lines: [],
            totalPence: 2_500,
          },
          outcome: {
            kind: "proposed",
            category: "materials",
            confidence: "high",
            reason: "Merchant payment.",
          },
        }),
      ],
      answers: [
        {
          questionId: "confirm_batch:corner shop",
          kind: "confirm_batch",
          accepted: true,
          category: "travel_and_subsistence",
          reviewGroup: "food",
          paymentsConfirmed: false,
        },
      ],
      taxYear: "2025/26",
    });
    const card = form.cards.find((candidate) => candidate.id === "corner shop");
    expect(card?.claimCategory).toBe("travel_and_subsistence");
    expect(card?.presentationCategory).toBe("subsistence");
    expect(card?.status).toBe("needs_answer");
    expect(card?.paymentSelectionConfirmed).toBe(false);
  });
  it("recognizes a saved positive van merchant answer without a payment confirmation flag", () => {
    const form = buildExpenseForm({
      proposals: [
        proposalWithLines("shell", "motor_and_fuel", [
          line("2025-08-12", "SHELL", 4_200),
        ]),
      ],
      answers: [
        {
          questionId: questionId("confirm_batch", "shell"),
          kind: "confirm_batch",
          accepted: true,
          category: "motor_and_fuel",
        },
      ],
      knownVehicles: [{ id: "van-1", label: "Van", kind: "van" }],
      taxYear: "2025/26",
    });
    const van = form.cards.find(
      (card) => card.presentationCategory === "vehicle",
    );
    expect(van?.paymentSelectionConfirmedByMerchantKey?.shell).toBe(true);
  });
  it("always appends the optional Anything else? card, even with no spend", () => {
    const form = buildExpenseForm({
      proposals: [],
      answers: [],
      taxYear: TAX_YEAR,
    });
    expect(form.cards.map((c) => c.id)).toEqual(["additional_expenses"]);
    expect(form.draftTotalPence).toBe(0);
    expect(form.heldTotalPence).toBe(0);
    expect(form.ruleVersion).toBe("3.3");
  });

  it("titles a card from its category and names merchants in the helper", () => {
    // ⚠️ Explicit exampleDescription: `proposal()`'s default upper-cases the
    // merchant key ("TRAVIS PERKINS"), which the brief's own assertion below
    // could never match against title case — a bug in the brief's fixture,
    // not a resolution. Fixed here at the call site rather than in the shared
    // default, which the rest of this file (and status.test.ts,
    // vehicle-card.test.ts, categorise.test.ts) relies on staying upper-cased.
    const form = buildExpenseForm({
      proposals: [
        proposal("travis perkins", "materials", 1_020_000, "Travis Perkins"),
      ],
      answers: [],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "travis perkins");
    expect(card?.title).toBe("Tools & materials");
    expect(card?.statementTotalPence).toBe(1_020_000);
    expect(card?.amountMeaning).toBe(
      "Spending found; not an approved tax deduction.",
    );
    expect(card?.fields[0].help).toContain("Travis Perkins");
  });

  // ── Task 4: real cards for excluded groups, carrying WHY ────────────────────
  it("gives an excluded group a real card, so its payments can be inspected", () => {
    const form = buildExpenseForm({
      proposals: [
        {
          group: group("dvla", 60_00),
          outcome: { kind: "never_allowable", matched: "parking fine" },
        },
      ] as Proposal[],
      answers: [],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "dvla");
    expect(card?.exclusionReason).toBe("never_allowable");
    expect(card?.status).toBe("excluded");
    // The 12-payments requirement: GroupLines needs `groups`, which the old
    // fabricated card left empty.
    expect(card?.groups).toHaveLength(1);
    expect(card?.statementTotalPence).toBe(60_00);
  });

  it("gives a classifier personal call a card with a personal_spend field", () => {
    const form = buildExpenseForm({
      proposals: [
        {
          group: group("tesco", 40_00),
          // ⚠️ `personal` carries `confidence` as well as `reason` —
          // verified against `ProposalOutcome` in
          // lib/expense-categorize/types.ts. It is there for AUDIT (how
          // often the classifier reaches for this), never for the claim,
          // but it is required and a fixture without it will not
          // typecheck. `unplaceable` likewise requires `reason`.
          outcome: {
            kind: "personal",
            confidence: "high",
            reason: "Looks like household spending.",
          },
        },
      ] as Proposal[],
      answers: [],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "tesco");
    expect(card?.exclusionReason).toBe("personal");
    expect(card?.fields.map((f) => f.questionId)).toContain(
      questionId("personal_spend", "tesco"),
    );
  });

  it("keeps the AI's clothing origin after the customer changes the cost group", () => {
    const original = {
      group: group("clothes", 9_500),
      outcome: {
        kind: "personal" as const,
        confidence: "high" as const,
        reason: "Ordinary clothing shop.",
        personalReason: "ordinary_clothing" as const,
      },
    } as Proposal;
    const unanswered = buildExpenseForm({
      proposals: [original],
      answers: [],
      taxYear: TAX_YEAR,
    });
    const corrected = buildExpenseForm({
      proposals: [original],
      answers: [
        {
          questionId: questionId("personal_spend", "clothes"),
          kind: "personal_spend",
          category: "protective_clothing",
        },
      ],
      taxYear: TAX_YEAR,
    });
    expect(
      unanswered.cards.find((card) => card.id === "clothes")?.aiExclusionOrigin,
    ).toEqual({
      kind: "personal",
      personalReason: "ordinary_clothing",
    });
    expect(
      corrected.cards.find((card) => card.id === "clothes")?.aiExclusionOrigin,
    ).toEqual({
      kind: "personal",
      personalReason: "ordinary_clothing",
    });
  });

  // ⚠️ THE STRANDING PIN. An UNANSWERED `personal`/`unplaceable` group is in
  // NEITHER of `applyAnswers`' terminal buckets — both branches do
  // `if (!answer) continue; // outstanding, not excluded` — so a card that
  // stamps `status: "excluded"` from the outcome kind alone is asserting
  // something `applyAnswers` has not decided. The cost is total: `needs_answer`
  // is the only status `ExpenseFormPage` routes into the subbie's own section,
  // so the card fell into the collapsed "Not counted as expenses" list with no
  // badge and no place in the outstanding count, while `reachableQuestionIds`
  // (which walks the card's OWN `personal_spend` field) had already removed the
  // question from the runner below. Answerable from no surface, and
  // `app/dashboard/questions/page.tsx` keeps `questions.length > 0`, so the
  // figure and the authorise control never appear either. On `develop` these
  // groups went to the runner's `personal_sweep`, so this is a regression.
  //
  // Derive the status from what `applyAnswers`/`buildQuestions` actually say,
  // never from the outcome kind.
  it("leaves an UNANSWERED personal call needing an answer, never silently excluded", () => {
    const form = buildExpenseForm({
      proposals: [
        {
          group: group("tesco", 40_00),
          outcome: {
            kind: "personal",
            confidence: "high",
            reason: "Looks like household spending.",
          },
        },
      ] as Proposal[],
      answers: [],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "tesco");
    expect(card?.status).toBe("needs_answer");
    // The reason still names the classifier's call — it is what decides the
    // control — but it is not evidence the group is excluded.
    expect(card?.exclusionReason).toBe("personal");
  });

  it("leaves an UNANSWERED unplaceable merchant needing an answer too", () => {
    const form = buildExpenseForm({
      proposals: [
        {
          group: group("zzz trading", 40_00),
          outcome: {
            kind: "unplaceable",
            reason: "Cannot tell what this merchant sells.",
          },
        },
      ] as Proposal[],
      answers: [],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "zzz trading");
    expect(card?.status).toBe("needs_answer");
    expect(card?.exclusionReason).toBe("place_unknown");
  });

  // The other half of the same rule, so the fix cannot be "never excluded":
  // once the customer AGREES it was personal, `applyAnswers` really does
  // exclude the group and the card must say so.
  it("marks a personal call the customer agreed with as excluded", () => {
    const form = buildExpenseForm({
      proposals: [
        {
          group: group("tesco", 40_00),
          outcome: {
            kind: "personal",
            confidence: "high",
            reason: "Looks like household spending.",
          },
        },
      ] as Proposal[],
      answers: [
        {
          questionId: questionId("personal_spend", "tesco"),
          kind: "personal_spend",
          category: null,
        },
      ],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "tesco");
    expect(card?.status).toBe("excluded");
    expect(card?.exclusionReason).toBe("personal");
  });

  // ⚠️ I4: the category control must render back what the customer chose. The
  // card used to pass `answers: new Map()` into `fieldsFor`, so every field
  // came back `answer: null` and `CategoryControl` showed the disabled
  // "Choose one" placeholder again on the very next render — a customer who
  // had already answered could not see their own answer.
  it("prefills an excluded card's category control from the stored answer", () => {
    const form = buildExpenseForm({
      proposals: [
        {
          group: group("tesco", 40_00),
          outcome: {
            kind: "personal",
            confidence: "high",
            reason: "Looks like household spending.",
          },
        },
      ] as Proposal[],
      answers: [
        {
          questionId: questionId("personal_spend", "tesco"),
          kind: "personal_spend",
          category: null,
        },
      ],
      taxYear: TAX_YEAR,
    });
    const field = form.cards
      .find((c) => c.id === "tesco")
      ?.fields.find((f) => f.id === "personal_category");
    expect(field?.answer).toEqual({ kind: "category", category: null });
  });

  // ⛔ C2 — A DENY-LIST RESCUE MUST NOT BE ONE-WAY. Once a `never_allowable`
  // group is corrected to a real category, `effectiveCategory` is non-null, so
  // the card takes the ORDINARY path, where `confirmQuestionId` is null for a
  // non-`proposed` outcome and the card was given `fields: []`. It therefore
  // lost the very control that had just been used. `buildQuestions` emits no
  // Question for a deny-list correction (spec §4.3, and that stays), so
  // `editableAnswers` — which probes `buildQuestions` with the answer removed
  // and keeps only ids it asks back — never offered it either, and
  // `ChangeAnswerPanel` did not list it. A mis-tap on that card put a genuine
  // HMRC self-assessment payment on box 20 as `customer_assertion`, with no
  // route back from any surface.
  it("keeps the deny-list correction control on a group the customer has rescued", () => {
    const form = buildExpenseForm({
      proposals: [
        {
          group: group("hmrc", 820_00),
          outcome: { kind: "never_allowable", matched: "payment on account" },
        },
      ] as Proposal[],
      answers: [
        {
          questionId: questionId("deny_list_correction", "hmrc"),
          kind: "deny_list_correction",
          category: "materials",
        },
      ],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "hmrc");
    // Claimed — this is the rescued state, not the excluded one.
    expect(card?.status).toBe("ready_for_draft");
    expect(card?.claimCategory).toBe("materials");
    const field = card?.fields.find((f) => f.id === "deny_list_category");
    expect(field?.questionId).toBe(questionId("deny_list_correction", "hmrc"));
    // Showing what they chose is what makes it a correction rather than a
    // second blind guess.
    expect(field?.answer).toEqual({ kind: "category", category: "materials" });
  });

  it("takes a rescued deny-list group back out again when the correction is withdrawn", () => {
    const form = buildExpenseForm({
      proposals: [
        {
          group: group("hmrc", 820_00),
          outcome: { kind: "never_allowable", matched: "payment on account" },
        },
      ] as Proposal[],
      // The SECOND answer supersedes the first — `listAnswers` is
      // latest-wins per question id, so this is what the store hands back
      // after the customer puts the mis-tap right.
      answers: [
        {
          questionId: questionId("deny_list_correction", "hmrc"),
          kind: "deny_list_correction",
          category: null,
        },
      ],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "hmrc");
    expect(card?.status).toBe("excluded");
    expect(card?.exclusionReason).toBe("never_allowable");
    expect(form.draftTotalPence).toBe(0);
    // And still correctable, so the route back is not itself one-way.
    expect(
      card?.fields.find((f) => f.id === "deny_list_category")?.answer,
    ).toEqual({ kind: "category", category: null });
  });

  // ⚠️ M5 — THE REASON DECIDES THE CONTROL, so a stale reason is a loop.
  // `exclusionReasonFor` returned `never_allowable`/`personal` from the outcome
  // kind BEFORE reaching its `excludedByApply` fallback, so a group the
  // customer had already rescued into `motor_and_fuel` on a mileage-locked
  // vehicle — excluded by the double-claim refusal, not by the classifier —
  // was shown the classifier's warning and a correction control that changes
  // nothing, for ever. `claimed_elsewhere` exists for exactly this and was
  // unreachable for a non-`proposed` outcome.
  it("tells a rescued group excluded by the mileage rate that it is claimed elsewhere", () => {
    const VAN: Vehicle = { id: "veh-van", label: "White Transit", kind: "van" };
    const form = buildExpenseForm({
      proposals: [
        {
          group: group("shell", 186_00),
          outcome: {
            kind: "personal",
            confidence: "high",
            reason: "Looks like household spending.",
          },
        },
      ] as Proposal[],
      answers: [
        {
          questionId: questionId("personal_spend", "shell"),
          kind: "personal_spend",
          category: "motor_and_fuel",
        },
        {
          questionId: questionId("vehicle_roster"),
          kind: "vehicle_roster",
          vehicles: [VAN],
        },
        {
          questionId: questionId("motor_method", VAN.id),
          kind: "motor_method",
          vehicleId: VAN.id,
          method: "mileage",
          businessMiles: 8_000,
        },
      ],
      knownVehicles: [VAN],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "shell");
    expect(card?.status).toBe("excluded");
    expect(card?.exclusionReason).toBe("claimed_elsewhere");
    // No control at all — the cost IS being claimed, by the mileage rate, so a
    // picker here would invite claiming it twice.
    expect(card?.fields).toHaveLength(0);
  });

  // ⚠️ M6: `needs_answer` never meant "there is a control here". A group
  // rescued into `phone_and_internet` gets an `apportionment:<key>` follow-up
  // from `pushCategoryFollowUps`, and its card carries no field able to answer
  // it — the runner below does. Without `askedBelow` the card is badged
  // "Needs your answer" and counted in "they're in the list above" while
  // offering nothing that clears either.
  it("says so when the question holding a rescued card open is asked below", () => {
    const form = buildExpenseForm({
      proposals: [
        {
          group: group("ee", 600_00),
          outcome: {
            kind: "personal",
            confidence: "high",
            reason: "Looks like a household bill.",
          },
        },
      ] as Proposal[],
      answers: [
        {
          questionId: questionId("personal_spend", "ee"),
          kind: "personal_spend",
          category: "phone_and_internet",
        },
      ],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "ee");
    expect(card?.status).toBe("needs_answer");
    expect(card?.askedBelow).toBe(true);
    expect(card?.questionBelow).toBe(true);
  });

  it("says nothing of the sort for a card that carries its own question", () => {
    const form = buildExpenseForm({
      proposals: [proposal("screwfix", "materials", 50_000)],
      answers: [],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "screwfix");
    expect(card?.status).toBe("needs_answer");
    expect(card?.askedBelow).toBe(false);
  });

  // ⚠️ THE STATE A REAL TESTER GOT STUCK IN (11 Sep 2026). `buildQuestions`
  // early-returns as soon as a rostered vehicle has no `motor_method` answer
  // ("nothing motor-related can be asked until every vehicle has a method"),
  // which suppresses EVERY other question — including this group's own
  // confirmation. The card is still built, so `cardStatusFor`'s fall-through
  // badges it `needs_answer` with an EMPTY outstanding set, and the old
  // `.some()` over that empty set returned false: the card was counted in
  // "N questions still to answer, they're in the list above" while carrying no
  // control that could clear it. It still needs the routing flag, but cannot
  // claim a specific question lives below the card.
  it("holds a card behind the motor-method gate without pointing the user below", () => {
    const vehicleId = "11111111-2222-3333-4444-555555555555";
    const form = buildExpenseForm({
      proposals: [proposal("screwfix", "materials", 50_000)],
      answers: [
        {
          questionId: questionId("vehicle_roster"),
          kind: "vehicle_roster",
          vehicles: [{ id: vehicleId, kind: "van", label: "Van" }],
        },
      ],
      knownVehicles: [{ id: vehicleId, kind: "van", label: "Van" }],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "screwfix");
    expect(card?.status).toBe("needs_answer");
    expect(card?.askedBelow).toBe(true);
    expect(card?.questionBelow).toBe(false);
  });

  it("labels a van merchant's decision Van or Other", () => {
    const vehicleId = "11111111-2222-3333-4444-555555555555";
    const form = buildExpenseForm({
      proposals: [proposal("shell", "motor_and_fuel", 8_000)],
      answers: [],
      knownVehicles: [{ id: vehicleId, kind: "van", label: "Van" }],
      taxYear: TAX_YEAR,
    });
    const vanCard = form.cards.find(
      (card) => card.presentationCategory === "vehicle",
    );
    const merchantChoice = vanCard?.fields.find((field) =>
      field.id.startsWith("motor_confirm:"),
    );
    expect(merchantChoice?.options).toEqual([
      { value: "yes", label: "Van" },
      { value: "no", label: "Other" },
    ]);
  });

  // ⚠️ THE STRUCTURAL HALF OF THE SAME STUCK CASE. A phone card used to carry
  // ONE field, the work-use percentage, writing `apportionment:<key>` — while
  // the question actually holding it open is the group's CONFIRMATION, which
  // every other presentation asks through `confirmQuestionIdFor` and this one
  // did not ask at all. So the card could never clear itself: the subbie typed
  // a percentage, it saved (correctly, and repeatedly), and the badge never
  // moved. Recorded as 16 identical stored apportionments for one real tester.
  it("gives a phone card the confirmation control that gates it", () => {
    const form = buildExpenseForm({
      proposals: [proposal("vodafone", "phone_and_internet", 45_600)],
      answers: [],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "vodafone");
    expect(card?.fields.map((f) => f.questionId)).toContain(
      "confirm_batch:vodafone",
    );
    // Nothing about this card is asked below any more.
    expect(card?.askedBelow).toBe(false);
  });

  it("reads a declined phone merchant back as 0% even if an older share remains", () => {
    const form = buildExpenseForm({
      proposals: [proposal("vodafone", "phone_and_internet", 45_600)],
      answers: [
        {
          questionId: "confirm_batch:vodafone",
          kind: "confirm_batch",
          accepted: false,
          category: "phone_and_internet",
        },
        {
          questionId: "apportionment:vodafone",
          kind: "apportionment",
          privateUsePercent: 50,
        },
      ],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((candidate) => candidate.id === "vodafone");
    expect(card?.status).toBe("excluded");
    expect(form.draftTotalPence).toBe(0);
    expect(
      card?.fields.find((field) => field.id === "work_use_percent")?.answer,
    ).toEqual({
      kind: "work_use_percent",
      percent: 0,
    });
  });

  it("clears a phone card once its own two controls are answered", () => {
    const form = buildExpenseForm({
      proposals: [proposal("vodafone", "phone_and_internet", 45_600)],
      answers: [
        {
          questionId: "confirm_batch:vodafone",
          kind: "confirm_batch",
          accepted: true,
          category: "phone_and_internet",
        },
        {
          questionId: "apportionment:vodafone",
          kind: "apportionment",
          privateUsePercent: 40,
        },
      ],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "vodafone");
    expect(card?.status).toBe("ready_for_draft");
    // 60% of £456, the work share the subbie actually declared.
    expect(card?.claimablePence).toBe(27_360);
    expect(
      card?.fields.find((field) => field.id === "phone_business_use")?.answer,
    ).toEqual({
      kind: "choice",
      value: "some",
    });
  });

  it("reads a confirmed 100% phone share back as All work", () => {
    const form = buildExpenseForm({
      proposals: [proposal("vodafone", "phone_and_internet", 45_600)],
      answers: [
        {
          questionId: "confirm_batch:vodafone",
          kind: "confirm_batch",
          accepted: true,
          category: "phone_and_internet",
        },
        {
          questionId: "apportionment:vodafone",
          kind: "apportionment",
          privateUsePercent: 0,
        },
      ],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((candidate) => candidate.id === "vodafone");
    expect(
      card?.fields.find((field) => field.id === "phone_business_use")?.answer,
    ).toEqual({
      kind: "choice",
      value: "all",
    });
    expect(card?.claimablePence).toBe(45_600);
  });

  it("marks a claimable card with no exclusion reason", () => {
    const form = buildExpenseForm({
      proposals: [proposal("screwfix", "materials", 50_000)],
      answers: [],
      taxYear: TAX_YEAR,
    });
    expect(
      form.cards.find((c) => c.id === "screwfix")?.exclusionReason,
    ).toBeNull();
  });

  // ⚠️ THE REACHABLE "if (effective === null) continue" CASE, VERIFIED, NOT
  // MERELY REASONED ABOUT. `isValidAnswer` (app/api/dashboard/answers/
  // route.ts) never cross-checks that a stored answer's `kind` matches what
  // its `questionId` prefix implies, so a row can exist whose `questionId`
  // is a merchant's real confirm id but whose `kind` is a DIFFERENT
  // question's shape entirely. `decidingAnswer` looks the row up by
  // questionId alone and hands it to `effectiveCategory`, which reads the
  // mismatched `kind` and returns null; `buildQuestions` separately marks
  // the SAME questionId "answered" (it only checks the id string), so the
  // group is neither claimable, excluded, NOR outstanding — before this fix
  // it vanished from every surface at once. The fix falls back to the raw
  // PROPOSED category and builds the ordinary card anyway: visibly wrong
  // (nothing here looks confirmed) but recoverable, because a fresh,
  // well-formed answer at this same questionId supersedes the malformed row.
  it("still builds a card when a stored answer's kind does not match its own questionId, rather than vanishing", () => {
    const mismatched: Answer = {
      questionId: "confirm_batch:screwfix",
      kind: "personal_spend",
      category: null,
    };
    const form = buildExpenseForm({
      proposals: [proposal("screwfix", "materials", 50_000)],
      answers: [mismatched],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "screwfix");
    expect(card).toBeDefined();
    expect(card?.status).toBe("needs_answer");
    expect(card?.claimCategory).toBe("materials");
    expect(card?.exclusionReason).toBeNull();
  });

  // ⚠️ THE CASE THE THREE-WAY CONDITION MUST NOT DROP. `personal_spend` is a
  // real `Question` the still-mounted runner already asks (independent of
  // Task 5's card fields), so a customer can RESCUE a `personal` call today.
  // Rescued, `effectiveCategory` returns the customer's category (non-null)
  // and `applyAnswers` confirms it — `exclusionReasonFor` must never be
  // consulted for this group (it would say "personal" unconditionally,
  // mislabelling a real claim as excluded), and the group must reach the
  // ordinary claimable path rather than vanishing because its outcome kind
  // is not `proposed`.
  it("still produces a real, claimable card for a personal call the customer rescued", () => {
    const rescued: Answer = {
      questionId: questionId("personal_spend", "tesco"),
      kind: "personal_spend",
      category: "materials",
    };
    const form = buildExpenseForm({
      proposals: [
        {
          group: group("tesco", 40_00),
          outcome: {
            kind: "personal",
            confidence: "high",
            reason: "Looks like household spending.",
          },
        },
      ] as Proposal[],
      answers: [
        rescued,
        {
          questionId: questionId("stays_away"),
          kind: "stays_away",
          staysAway: true,
        },
      ],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "tesco");
    expect(card?.exclusionReason).toBeNull();
    expect(card?.status).toBe("ready_for_draft");
    expect(card?.claimablePence).toBe(40_00);
    expect(card?.claimCategory).toBe("materials");
  });

  // ⚠️ A DECLINED `proposed` GROUP MUST KEEP ITS REAL CHOICE FIELD — it does
  // NOT go through `excludedCard`'s provisional `fields: []`, unlike
  // never_allowable/personal/unplaceable. Two reasons this is pinned here:
  // spec §3.2 says the decline is reversible with "the card's ordinary
  // choice control" (which only exists if the field survives), and
  // `POST /api/dashboard/answers`' visibility check reads "no card carries
  // this questionId" as always-answerable — stripping this field would have
  // silently let a work amount past a declined confirmation.
  it("keeps a declined group's real choice field, marking the card excluded/declined rather than fabricating an empty one", () => {
    const form = buildExpenseForm({
      proposals: [proposal("screwfix", "materials", 50_000)],
      answers: [
        {
          questionId: "confirm_batch:screwfix",
          kind: "confirm_batch",
          accepted: false,
          category: "materials",
        },
      ],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "screwfix");
    expect(card?.exclusionReason).toBe("declined");
    expect(card?.status).toBe("excluded");
    expect(card?.claimablePence).toBeNull();
    const choiceField = card?.fields.find((f) => f.id === "business_use");
    expect(choiceField?.answer).toEqual({ kind: "choice", value: "none" });
  });

  it("shows food spending for individual review without claiming it", () => {
    const proposals = [proposal("tesco", "travel_and_subsistence", 283_800)];
    const form = buildExpenseForm({
      proposals,
      answers: [],
      taxYear: TAX_YEAR,
    });
    expect(form.cards.map((c) => c.id)).toContain("tesco");
    expect(form.cards.find((c) => c.id === "tesco")?.presentationCategory).toBe(
      "subsistence",
    );
    expect(form.draftTotalPence).toBe(0);
    // ⚠️ Suppressed is NOT approved. It contributes nothing in either direction.
    expect(form.heldTotalPence).toBe(0);

    // `draftTotalPence` is folded from `cards`, so on its own it cannot prove
    // `applyAnswers` agrees there is no claim — suppression is a CARD-layer
    // decision `apply.ts` has no concept of (see vehicle-card.ts's module doc
    // for the failure mode this leaves open for a RESCUED group). Checked
    // directly against `applyAnswers`' own buckets: the stay-away gate is
    // outstanding before any individual meal can be confirmed.
    const applied = applyAnswers(proposals, []);
    expect(applied.confirmed).toHaveLength(0);
    expect(applied.excluded).toHaveLength(0);
    expect(applied.outstanding.some((q) => q.kind === "stays_away")).toBe(true);
  });

  it("keeps a no-stay travel merchant's category correction available", () => {
    const form = buildExpenseForm({
      proposals: [proposal("hotel", "travel_and_subsistence", 12_000)],
      answers: [
        { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles: [] },
        { questionId: "stays_away", kind: "stays_away", staysAway: false },
      ],
      taxYear: TAX_YEAR,
    });
    const hotel = form.cards.find((card) => card.id === "hotel");
    expect(hotel?.stayAwayExcluded).toBe(true);
    expect(hotel?.status).toBe("excluded");
    expect(
      hotel?.fields.some(
        (field) => field.id === "overnight_work" || field.id === "business_use",
      ),
    ).toBe(true);
  });

  // ⚠️ THE CRITICAL FIX: a group the customer RESCUES into `motor_and_fuel`
  // must reach the vehicle card, not vanish. `vehicleGroupsFrom` used to
  // filter on `p.outcome.kind === "proposed" && p.outcome.category ===
  // "motor_and_fuel"` — false for a rescued `personal` outcome, which is
  // never `proposed` — so with no known vehicles and no other motor
  // proposal, `hasVehicleEvidence` was false and there was no vehicle card
  // at all, while `applyAnswers` confirmed the claim regardless. `build.ts`
  // now accumulates `motorGroups` itself, keyed on the loop's own `effective`
  // (the same value `applyAnswers` reads), so this is unreachable by
  // construction rather than by convention.
  it("aggregates a rescued group's motor spend onto the vehicle card, not the void", () => {
    const rescued: Answer = {
      questionId: questionId("personal_spend", "shell"),
      kind: "personal_spend",
      category: "motor_and_fuel",
    };
    const form = buildExpenseForm({
      proposals: [
        {
          group: group("shell", 50_00),
          outcome: {
            kind: "personal",
            confidence: "high",
            reason: "Looks like household spending.",
          },
        },
      ] as Proposal[],
      answers: [
        rescued,
        { questionId: "stays_away", kind: "stays_away", staysAway: true },
      ],
      taxYear: TAX_YEAR,
    });
    const vehicle = form.cards.find(
      (c) => c.presentationCategory === "vehicle",
    );
    expect(vehicle).toBeDefined();
    expect(vehicle?.groups.map((g) => g.merchantKey)).toContain("shell");
    expect(vehicle?.statementTotalPence).toBe(50_00);
    expect(vehicle?.status).toBe("needs_answer");
    expect(vehicle?.claimablePence).toBeNull();
  });

  it("routes each merchant by its corrected category in both directions", () => {
    const proposals = [
      proposalWithLines("shell", "motor_and_fuel", [
        line("2025-05-01", "SHELL FUEL", 5_000),
      ]),
      proposalWithLines("bp", "motor_and_fuel", [
        line("2025-05-02", "BP FUEL", 4_000),
      ]),
      proposalWithLines("screwfix", "materials", [
        line("2025-05-03", "SCREWFIX", 3_000),
      ]),
    ];
    const form = buildExpenseForm({
      proposals,
      answers: [
        {
          questionId: "confirm_batch:shell",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
        {
          questionId: "confirm_batch:screwfix",
          kind: "confirm_batch",
          accepted: true,
          category: "motor_and_fuel",
        },
      ],
      knownVehicles: [{ id: "veh-van", kind: "van", label: "Van" }],
      taxYear: TAX_YEAR,
    });
    const van = form.cards.find(
      (card) => card.presentationCategory === "vehicle",
    );
    expect(van?.groups.map((group) => group.merchantKey)).toEqual([
      "bp",
      "screwfix",
    ]);
    expect(form.cards.find((card) => card.id === "shell")?.claimCategory).toBe(
      "materials",
    );
    expect(form.cards.some((card) => card.id === "screwfix")).toBe(false);
    expect(
      reviewGroups(form)
        .find((group) => group.id === "materials")
        ?.cards.map((card) => card.id),
    ).toContain("shell");
    expect(
      reviewGroups(form)
        .find((group) => group.id === "van")
        ?.cards.flatMap((card) => card.groups.map((item) => item.merchantKey)),
    ).toEqual(["bp", "screwfix"]);
  });

  it("shows each van merchant's own selected claim even while another merchant is unanswered", () => {
    const shellLines = [
      line("2025-05-01", "SHELL WORK", 5_000),
      line("2025-05-02", "SHELL PERSONAL", 2_000),
    ];
    const bpLines = [line("2025-05-03", "BP FUEL", 4_000)];
    const [selected, unticked] = dispositionKeys(shellLines);
    const form = buildExpenseForm({
      proposals: [
        proposalWithLines("shell", "motor_and_fuel", shellLines),
        proposalWithLines("bp", "motor_and_fuel", bpLines),
      ],
      answers: [
        {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [{ id: "veh-van", kind: "van", label: "Van" }],
        },
        {
          questionId: "motor_method:veh-van",
          kind: "motor_method",
          vehicleId: "veh-van",
          method: "actuals",
          businessMiles: null,
        },
        {
          questionId: "vehicle_private_use:veh-van",
          kind: "vehicle_private_use",
          vehicleId: "veh-van",
          privateUsePercent: 0,
        },
        {
          questionId: "confirm_batch:shell",
          kind: "confirm_batch",
          accepted: true,
          category: "motor_and_fuel",
        },
      ],
      knownVehicles: [{ id: "veh-van", kind: "van", label: "Van" }],
      dispositions: new Map([
        [
          selected,
          disposition({
            lineKey: selected,
            merchantKey: "shell",
            category: "motor_and_fuel",
          }),
        ],
        [
          unticked,
          disposition({
            lineKey: unticked,
            merchantKey: "shell",
            category: null,
          }),
        ],
      ]),
      taxYear: TAX_YEAR,
    });
    const van = form.cards.find(
      (card) => card.presentationCategory === "vehicle",
    );
    expect(van?.status).toBe("needs_answer");
    expect(van?.countedPenceByMerchantKey).toEqual({ shell: 5_000, bp: 0 });
  });

  // ⚠️ THE CRITICAL FIX'S SECOND INSTANCE: suppression must never apply to a
  // RESCUED group either. `tesco` matches `SUBSISTENCE`, so a plain proposed
  // group here gets no card at all (the test above) — but a customer who has
  // explicitly said "this Tesco spend was actually travel subsistence" made a
  // deliberate correction, not noise, and `applyAnswers` confirms it exactly
  // like any other rescue. Suppressing it would vanish a real claim from the
  // page.
  it("never suppresses a group the customer has explicitly rescued into a category", () => {
    const rescued: Answer = {
      questionId: questionId("personal_spend", "tesco"),
      kind: "personal_spend",
      category: "travel_and_subsistence",
    };
    const form = buildExpenseForm({
      proposals: [
        {
          group: group("tesco", 20_00),
          outcome: {
            kind: "personal",
            confidence: "high",
            reason: "Looks like household spending.",
          },
        },
      ] as Proposal[],
      answers: [
        rescued,
        {
          questionId: questionId("stays_away"),
          kind: "stays_away",
          staysAway: true,
        },
      ],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "tesco");
    expect(card).toBeDefined();
    expect(card?.status).toBe("ready_for_draft");
    expect(card?.claimablePence).toBe(0);
  });

  // ⚠️ AN ACCEPTED GROUP `applyAnswers` STILL EXCLUDES (a double-claim
  // refusal) MUST NEVER CARRY `exclusionReason: null` ALONGSIDE
  // `status: "excluded"` — that combination reads as claimable to any
  // renderer keyed on the reason. `use_of_home` is one of the nine
  // categories, so the categoriser can propose it, and `refusalAfterAnswering`
  // excludes every ACCEPTED use-of-home group regardless of the hours answer
  // (the flat rate, not the transaction, is what is claimed).
  it("gives a double-claim refusal a real reason, never null alongside excluded", () => {
    const form = buildExpenseForm({
      proposals: [proposal("energyco", "use_of_home", 30_00)],
      answers: [
        {
          questionId: "confirm_batch:energyco",
          kind: "confirm_batch",
          accepted: true,
          category: "use_of_home",
        },
      ],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "energyco");
    expect(card?.status).toBe("excluded");
    expect(card?.exclusionReason).toBe("claimed_elsewhere");
  });

  // ⚠️ ROUND 1'S RULING WAS UNIVERSAL, NOT JUST THE PER-MERCHANT CARD. A
  // single rostered vehicle on MILEAGE makes `motorDisposition` "drop" for
  // every motor group, so `applyAnswers` excludes all of them and
  // `cardStatusFor` falls the vehicle card through to `status: "excluded"`
  // with nothing outstanding and nothing confirmed — the SAME
  // `claimed_elsewhere` cause as the energyco case above, computed fresh at
  // the vehicle-card site (the loop's own `reason` local is per-MERCHANT and
  // is never consulted for a motor group, which never reaches the ordinary
  // per-merchant push at all).
  it("gives the vehicle card a real reason too when a mileage lock excludes it, never null alongside excluded", () => {
    const VAN: Vehicle = { id: "veh-van", label: "White Transit", kind: "van" };
    const form = buildExpenseForm({
      proposals: [proposal("shell", "motor_and_fuel", 18_600)],
      answers: [
        {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [VAN],
        },
        {
          questionId: "motor_method:veh-van",
          kind: "motor_method",
          vehicleId: "veh-van",
          method: "mileage",
          businessMiles: 8_000,
        },
      ],
      knownVehicles: [VAN],
      taxYear: TAX_YEAR,
    });
    const vehicle = form.cards.find(
      (c) => c.presentationCategory === "vehicle",
    );
    expect(vehicle?.status).toBe("excluded");
    expect(vehicle?.exclusionReason).toBe("claimed_elsewhere");
  });

  // ⚠️ ROUND 3'S FIX: a mileage lock is not the ONLY way the vehicle card
  // reaches "excluded". A motor merchant on an ACTUALS vehicle can be
  // individually DECLINED via its own confirm_batch question —
  // `buildQuestions` only skips asking a DROPPED group, never a declined
  // one — and a decline is a DIFFERENT reason with a different control
  // (spec §3.2: the customer's own decline is theirs to reverse). Stamping
  // `claimed_elsewhere` here would tell the subbie their van costs are
  // "already claimed a different way" when they actually declined them, and
  // remove their route back.
  it("labels a declined motor group as declined on the vehicle card, never claimed_elsewhere", () => {
    const VAN: Vehicle = { id: "veh-van", label: "White Transit", kind: "van" };
    const form = buildExpenseForm({
      proposals: [proposal("shell", "motor_and_fuel", 18_600)],
      answers: [
        {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [VAN],
        },
        {
          questionId: "motor_method:veh-van",
          kind: "motor_method",
          vehicleId: "veh-van",
          method: "actuals",
          businessMiles: null,
        },
        {
          questionId: "missing_vehicle_costs:veh-van",
          kind: "missing_vehicle_costs",
          vehicleId: "veh-van",
          additionalPence: 0,
        },
        {
          questionId: "vehicle_private_use:veh-van",
          kind: "vehicle_private_use",
          vehicleId: "veh-van",
          privateUsePercent: 20,
        },
        {
          questionId: "confirm_batch:shell",
          kind: "confirm_batch",
          accepted: false,
          category: "motor_and_fuel",
        },
      ],
      knownVehicles: [VAN],
      taxYear: TAX_YEAR,
    });
    const vehicle = form.cards.find(
      (c) => c.presentationCategory === "vehicle",
    );
    expect(vehicle?.status).toBe("excluded");
    expect(vehicle?.exclusionReason).toBe("declined");
  });

  // ⚠️ THE INVARIANT PIN. Combines every excluded-producing case at once —
  // declined, never_allowable, a personal call the customer AGREED with, an
  // unplaceable merchant they said was not a business cost, a double-claim
  // refusal, the vehicle card under a
  // mileage lock, AND (a second `buildExpenseForm` call, since a mixed
  // mileage/actuals vehicle roster is a separate scenario from a
  // single-vehicle one) a declined motor group on an ACTUALS vehicle — and
  // asserts that NO card anywhere in either output ever carries `status:
  // "excluded"` alongside `exclusionReason: null`. That combination reads
  // as claimable to any renderer keyed on the reason. This is genuinely
  // SEVEN distinct causes, not six: an earlier version of this test claimed
  // "every excluded-producing case" while checking only six, and the
  // missing seventh — a declined motor group mislabelled
  // `claimed_elsewhere` — was round 2's own regression (see the dedicated
  // test above). This single test would have caught the per-merchant-card
  // gap (fix round 1), the vehicle-card null-reason gap (fix round 2), AND
  // this mislabelling (fix round 3) at once, which is worth more than any
  // individual regression test.
  //
  // ⚠️ THE PERSONAL AND UNPLACEABLE GROUPS NOW CARRY THEIR ANSWERS, and that
  // is the fixture following the fix rather than the fix being weakened. An
  // UNANSWERED group of either kind is no longer excluded at all — it is
  // `needs_answer`, because `applyAnswers` leaves it outstanding rather than
  // excluding it — so leaving them unanswered here would have quietly dropped
  // this test's coverage from seven causes to five while the assertion below
  // still passed. The answers are the ones that genuinely produce an
  // exclusion: "yes, that was personal" and "no, not a business cost".
  it("never lets any card carry status excluded with exclusionReason null", () => {
    const VAN: Vehicle = { id: "veh-van", label: "White Transit", kind: "van" };
    const nonMotorAndMileageDrop = buildExpenseForm({
      proposals: [
        proposal("screwfix", "materials", 50_000), // declined below
        {
          group: group("dvla", 60_00),
          outcome: { kind: "never_allowable", matched: "parking fine" },
        },
        {
          group: group("tesco", 40_00),
          outcome: {
            kind: "personal",
            confidence: "high",
            reason: "Looks like household spending.",
          },
        },
        {
          group: group("cashpoint", 20_00),
          outcome: {
            kind: "unplaceable",
            reason: "Cannot tell what this merchant sells.",
          },
        },
        proposal("energyco", "use_of_home", 30_00), // double-claim refused
        proposal("shell", "motor_and_fuel", 18_600), // dropped by the mileage lock
      ] as Proposal[],
      answers: [
        {
          questionId: "confirm_batch:screwfix",
          kind: "confirm_batch",
          accepted: false,
          category: "materials",
        },
        {
          questionId: "confirm_batch:energyco",
          kind: "confirm_batch",
          accepted: true,
          category: "use_of_home",
        },
        {
          questionId: questionId("personal_spend", "tesco"),
          kind: "personal_spend",
          category: null,
        },
        {
          // `cashpoint` is a `CASH_WITHDRAWAL_MARKERS` hit, so the question
          // this group is asked under is `cash_withdrawal:`, not
          // `place_unknown:` — answering the wrong one would leave it
          // outstanding and it would never reach `applied.excluded`.
          questionId: questionId("cash_withdrawal", "cashpoint"),
          kind: "cash_withdrawal",
          category: null,
          spentPence: 0,
        },
        {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [VAN],
        },
        {
          questionId: "motor_method:veh-van",
          kind: "motor_method",
          vehicleId: "veh-van",
          method: "mileage",
          businessMiles: 8_000,
        },
      ],
      knownVehicles: [VAN],
      taxYear: TAX_YEAR,
    });

    // The seventh cause: a declined motor group on an ACTUALS vehicle —
    // requires its own roster/method (mixing it into the mileage vehicle
    // above would need a second vehicle plus attribution answers, which
    // would test mixed-method attribution rather than this specific
    // mislabelling).
    const declinedActualsMotor = buildExpenseForm({
      proposals: [proposal("kwik fit", "motor_and_fuel", 9_000)],
      answers: [
        {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [VAN],
        },
        {
          questionId: "motor_method:veh-van",
          kind: "motor_method",
          vehicleId: "veh-van",
          method: "actuals",
          businessMiles: null,
        },
        {
          questionId: "missing_vehicle_costs:veh-van",
          kind: "missing_vehicle_costs",
          vehicleId: "veh-van",
          additionalPence: 0,
        },
        {
          questionId: "vehicle_private_use:veh-van",
          kind: "vehicle_private_use",
          vehicleId: "veh-van",
          privateUsePercent: 20,
        },
        {
          questionId: "confirm_batch:kwik fit",
          kind: "confirm_batch",
          accepted: false,
          category: "motor_and_fuel",
        },
      ],
      knownVehicles: [VAN],
      taxYear: TAX_YEAR,
    });

    const excludedCards = [
      ...nonMotorAndMileageDrop.cards,
      ...declinedActualsMotor.cards,
    ].filter((c) => c.status === "excluded");
    // A non-trivial check: the invariant below would pass vacuously on an
    // empty list, so first prove the fixtures actually produced excluded
    // cards to check it against — one for each of the seven cases above.
    expect(excludedCards).toHaveLength(7);
    for (const card of excludedCards) {
      expect(card.exclusionReason).not.toBeNull();
    }
    // And the seventh is genuinely the DIFFERENT reason, not a lucky pass —
    // asserted directly here as well as in the dedicated test above.
    const declinedVehicleCard = declinedActualsMotor.cards.find(
      (c) => c.presentationCategory === "vehicle",
    );
    expect(declinedVehicleCard?.exclusionReason).toBe("declined");
  });

  it("aggregates every motor group onto one vehicle card", () => {
    const form = buildExpenseForm({
      proposals: [
        proposal("shell", "motor_and_fuel", 186_000),
        proposal("kwik fit", "motor_and_fuel", 30_000),
      ],
      answers: [],
      taxYear: TAX_YEAR,
    });
    const vehicle = form.cards.find(
      (c) => c.presentationCategory === "vehicle",
    );
    expect(vehicle?.groups).toHaveLength(2);
    expect(vehicle?.statementTotalPence).toBe(216_000);
    // The kind is unknown, so the title must not guess.
    expect(vehicle?.title).toBe("Vehicle costs");
  });

  it("shows a held card's possible amount once a percentage is known", () => {
    const answers: Answer[] = [
      {
        questionId: "apportionment:vodafone",
        kind: "apportionment",
        privateUsePercent: 30,
      },
    ];
    const form = buildExpenseForm({
      proposals: [proposal("vodafone", "phone_and_internet", 45_600)],
      answers,
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "vodafone");
    // 70% of £456 — and the same rounding applyAnswers would use.
    expect(card?.possiblePence).toBe(31_920);
  });

  it("keeps the two totals apart and offers no combined figure", () => {
    const form = buildExpenseForm({
      proposals: [],
      answers: [],
      taxYear: TAX_YEAR,
    });
    expect(Object.keys(form)).not.toContain("totalPence");
    expect(Object.keys(form)).toContain("draftTotalPence");
    expect(Object.keys(form)).toContain("heldTotalPence");
  });

  // ── Resolution 1: per-category choice mapping ──────────────────────────────
  // The brief's `priorAnswers` mapped every stored `confirm_group` answer onto
  // the field id `business_use` alone, which is right for tools/materials and
  // "other" but wrong for clothing, accountancy and accommodation — each uses
  // its own field id and, for accountancy, a four-valued choice a boolean
  // cannot represent. These pin the per-category table built to replace it.

  it("prefills a stored clothing answer onto qualifying_clothing, not business_use", () => {
    // Stored under `confirm_batch:` because `proposal()` is HIGH confidence —
    // the id that proposal's confirmation is genuinely asked and saved under.
    // These tests used to store a `confirm_group:` answer against a
    // high-confidence proposal, a pairing no real case can produce, so they
    // passed while the production path prefilled nothing.
    const answers: Answer[] = [
      {
        questionId: "confirm_batch:arco",
        kind: "confirm_batch",
        accepted: true,
        category: "protective_clothing",
      },
    ];
    const form = buildExpenseForm({
      proposals: [proposal("arco", "protective_clothing", 12_000)],
      answers,
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "arco");
    const choiceField = card?.fields.find(
      (f) => f.id === "qualifying_clothing",
    );
    expect(choiceField?.answer).toEqual({ kind: "choice", value: "all" });
    // The wrong field id from the brief's original mapping must stay unfilled.
    expect(card?.fields.find((f) => f.id === "business_use")).toBeUndefined();
  });

  it("prefills an accountancy answer with an amount as 'both', and without one as 'business_accounts'", () => {
    const withAmount: Answer[] = [
      {
        questionId: "confirm_batch:hmrc accountants",
        kind: "confirm_batch",
        accepted: true,
        category: "professional_fees",
      },
      {
        questionId: "group_work_amount:hmrc accountants",
        kind: "group_work_amount",
        merchantKey: "hmrc accountants",
        workPence: 30_000,
      },
    ];
    const formWithAmount = buildExpenseForm({
      proposals: [
        proposal(
          "hmrc accountants",
          "professional_fees",
          60_000,
          "Smith & Co Accountants",
        ),
      ],
      answers: withAmount,
      taxYear: TAX_YEAR,
    });
    const cardWithAmount = formWithAmount.cards.find(
      (c) => c.id === "hmrc accountants",
    );
    expect(
      cardWithAmount?.fields.find((f) => f.id === "service")?.answer,
    ).toEqual({ kind: "choice", value: "both" });

    const withoutAmount: Answer[] = [
      {
        questionId: "confirm_batch:hmrc accountants",
        kind: "confirm_batch",
        accepted: true,
        category: "professional_fees",
      },
    ];
    const formWithoutAmount = buildExpenseForm({
      proposals: [
        proposal(
          "hmrc accountants",
          "professional_fees",
          60_000,
          "Smith & Co Accountants",
        ),
      ],
      answers: withoutAmount,
      taxYear: TAX_YEAR,
    });
    const cardWithoutAmount = formWithoutAmount.cards.find(
      (c) => c.id === "hmrc accountants",
    );
    expect(
      cardWithoutAmount?.fields.find((f) => f.id === "service")?.answer,
    ).toEqual({ kind: "choice", value: "business_accounts" });
  });

  // Named explicitly per coordinator review: the accountancy card's money
  // field is `business_fee_minor`, not `work_amount_minor` (the id
  // tools_materials/clothing/other use) — resolution 2's literal text named
  // only the latter, which would have prefilled the amount onto a field that
  // does not exist on this card.
  it("prefills the accountancy amount onto business_fee_minor, never work_amount_minor", () => {
    const answers: Answer[] = [
      {
        questionId: "confirm_batch:hmrc accountants",
        kind: "confirm_batch",
        accepted: true,
        category: "professional_fees",
      },
      {
        questionId: "group_work_amount:hmrc accountants",
        kind: "group_work_amount",
        merchantKey: "hmrc accountants",
        workPence: 30_000,
      },
    ];
    const form = buildExpenseForm({
      proposals: [
        proposal(
          "hmrc accountants",
          "professional_fees",
          60_000,
          "Smith & Co Accountants",
        ),
      ],
      answers,
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "hmrc accountants");
    expect(card?.fields.find((f) => f.id === "service")?.answer).toEqual({
      kind: "choice",
      value: "both",
    });
    expect(
      card?.fields.find((f) => f.id === "business_fee_minor")?.answer,
    ).toEqual({ kind: "money", pence: 30_000 });
    // work_amount_minor belongs to the tools/clothing/other cards; it must
    // never appear on the accountancy card, prefilled or not.
    expect(
      card?.fields.find((f) => f.id === "work_amount_minor"),
    ).toBeUndefined();
  });

  it("still prefills from confirm_group for a MEDIUM-confidence proposal", () => {
    // The other half of the same rule: a proposal below high confidence is
    // asked under `confirm_group:<key>`, so that is where its answer lives.
    // Both branches are pinned so a future "simplification" to one id fails
    // here rather than silently blanking half the cards on the page.
    const form = buildExpenseForm({
      proposals: [
        proposal("arco", "protective_clothing", 12_000, "ARCO", "medium"),
      ],
      answers: [
        {
          questionId: "confirm_group:arco",
          kind: "confirm_group",
          accepted: true,
          category: "protective_clothing",
        },
      ],
      taxYear: TAX_YEAR,
    });
    expect(
      form.cards
        .find((c) => c.id === "arco")
        ?.fields.find((f) => f.id === "qualifying_clothing")?.answer,
    ).toEqual({ kind: "choice", value: "all" });
  });

  it("reads a high-confidence group as SOME, so its work-amount field is visible", () => {
    // ⚠️ THE PERMANENT DEAD END THIS CLOSES. `work_amount_minor` is revealed
    // by `business_use === "some"`, and the save route judges that same
    // visibility server-side from these prior answers
    // (`visibleCardFields(card.fields, priorFromCard(card))`). While the
    // read-back looked the confirmation up under a hardcoded `confirm_group`
    // id, a HIGH-confidence group's `business_use` was always null — so the
    // field was never visible, and a subbie who chose "Some for work" and
    // typed a figure got `not_answerable` for ever. They could answer only
    // all or none.
    const form = buildExpenseForm({
      proposals: [proposal("travis perkins", "materials", 1_020_000)],
      answers: [
        {
          questionId: "confirm_batch:travis perkins",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
        {
          questionId: "group_work_amount:travis perkins",
          kind: "group_work_amount",
          merchantKey: "travis perkins",
          workPence: 786_000,
        },
      ],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "travis perkins");
    const fields = card?.fields ?? [];
    expect(fields.find((f) => f.id === "business_use")?.answer).toEqual({
      kind: "choice",
      value: "some",
    });
    expect(fields.find((f) => f.id === "work_amount_minor")?.answer).toEqual({
      kind: "money",
      pence: 786_000,
    });
    // The reveal itself, judged exactly as the save route judges it.
    const prior = new Map(
      fields.flatMap((f) => (f.answer ? [[f.id, f.answer] as const] : [])),
    );
    expect(
      visibleCardFields(fields, prior).some(
        (f) => f.id === "work_amount_minor",
      ),
    ).toBe(true);
  });

  it("prefills all three Anything else? fields from what is stored", () => {
    // ⚠️ All three used to be hardcoded `answer: null`. The sharp one is
    // `works_from_home`: its null re-hid the hours field through that field's
    // own `when` gate, so a recorded hours figure — the one answer on this
    // card that reaches the return — was invisible and could only be
    // overwritten blind.
    const form = buildExpenseForm({
      proposals: [],
      answers: [
        {
          questionId: "additional_expenses",
          kind: "additional_expenses",
          items: [
            {
              id: "8144c76d-b41b-4494-8142-61891d95ef3f",
              label: "Site radio",
              group: "tools_and_equipment",
              category: "tools_and_equipment",
              month: "2025-09",
              workPence: 4500,
            },
          ],
        },
        {
          questionId: "use_of_home_hours",
          kind: "use_of_home_hours",
          hoursPerMonth: 50,
        },
      ],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.id === "additional_expenses");
    expect(form.manualCosts).toHaveLength(1);
    expect(form.draftTotalPence).toBe(4_500);
    const fields = card?.fields ?? [];
    expect(fields.find((f) => f.id === "items")?.answer).toEqual({
      kind: "items",
      items: [
        {
          id: "8144c76d-b41b-4494-8142-61891d95ef3f",
          label: "Site radio",
          group: "tools_and_equipment",
          category: "tools_and_equipment",
          month: "2025-09",
          workPence: 4500,
        },
      ],
    });
    expect(fields.find((f) => f.id === "works_from_home")?.answer).toEqual({
      kind: "choice",
      value: "yes",
    });
    expect(fields.find((f) => f.id === "use_of_home_hours")?.answer).toEqual({
      kind: "count",
      value: 50,
    });
    // The gate actually opens, which is the whole point of deriving the toggle.
    const prior = new Map(
      fields.flatMap((f) => (f.answer ? [[f.id, f.answer] as const] : [])),
    );
    expect(
      visibleCardFields(fields, prior).some(
        (f) => f.id === "use_of_home_hours",
      ),
    ).toBe(true);
  });

  it("leaves the Anything else? fields unanswered when nothing is stored", () => {
    // The direction guard: prefilling from an ABSENT answer would tell every
    // new subbie they had said "yes" to home working.
    const form = buildExpenseForm({
      proposals: [],
      answers: [],
      taxYear: TAX_YEAR,
    });
    const fields =
      form.cards.find((c) => c.id === "additional_expenses")?.fields ?? [];
    for (const id of ["items", "works_from_home", "use_of_home_hours"]) {
      expect(fields.find((f) => f.id === id)?.answer).toBeNull();
    }
    expect(visibleCardFields(fields, new Map()).map((f) => f.id)).not.toContain(
      "use_of_home_hours",
    );
  });

  // ── Resolution 2: no synthetic "__vehicle__" merchant key ──────────────────
  it("never mints a __vehicle__ field id or question id anywhere on the form", () => {
    const form = buildExpenseForm({
      proposals: [proposal("shell", "motor_and_fuel", 50_000)],
      answers: [],
      knownVehicles: [{ id: "van-1", label: "White Transit", kind: "van" }],
      taxYear: TAX_YEAR,
    });
    for (const card of form.cards) {
      for (const field of card.fields) {
        expect(field.id).not.toContain("__vehicle__");
        expect(field.questionId ?? "").not.toContain("__vehicle__");
      }
    }
  });

  // ── Resolution 3, corrected on review: motorcycle is honest, not coerced ──
  // `VehicleKind` has THREE members (car/van/motorcycle), not the two the
  // original brief assumed. HMRC's approved mileage rate for a motorcycle is
  // 24p, not the 45p/25p car-and-van tiers this product holds — the same
  // reason `VehicleRosterDraft` in lib/live-questions/types.ts refuses to
  // default a vehicle's kind ("defaulting is how a motorcycle lands on the
  // 45p car rate silently"). Coercing a motorcycle into "car" or "van" to
  // title its card would reintroduce that exact failure one layer up: a
  // subbie with a motorcycle would see "Van costs", which is simply false.
  // `vehicleCardTitle` must stay generic ("Vehicle costs") for a motorcycle,
  // matching Aaron's rule that an unknown or unsupported kind is stated
  // plainly rather than guessed.
  it("titles a motorcycle's vehicle card generically, never guessing car or van", () => {
    const form = buildExpenseForm({
      proposals: [proposal("shell", "motor_and_fuel", 20_000)],
      answers: [],
      knownVehicles: [{ id: "bike-1", label: "The Bike", kind: "motorcycle" }],
      taxYear: TAX_YEAR,
    });
    const card = form.cards.find((c) => c.presentationCategory === "vehicle");
    expect(card?.title).toBe("Vehicle costs");
  });

  // ── The confirm_batch / confirm_group id fix ────────────────────────────────
  // `fields.ts` used to hardcode every choice field's questionId as
  // `confirm_group:<key>`, but `buildQuestions` asks `confirm_batch:<key>` for
  // a HIGH-confidence proposal — a different id. A card answer for a
  // high-confidence merchant therefore never satisfied the question
  // `buildQuestions` was actually waiting on: the card read as answered on
  // screen while the group stayed outstanding forever (and the page's runner
  // remainder — app/dashboard/questions/page.tsx's `reachableQuestionIds` —
  // kept asking about it too, so a second, contradicting answer could exist
  // for the same group under a different id). `confirmQuestionIdForOutcome`
  // in build.ts fixes this by resolving the field's questionId from the
  // outstanding set itself, never guessing the kind from confidence alone.
  describe("the choice field's questionId matches what buildQuestions is actually waiting on", () => {
    it("resolves to confirm_batch:<key> for a high-confidence proposal, not the hardcoded confirm_group", () => {
      const p = proposal("screwfix", "materials", 50_000);
      const form = buildExpenseForm({
        proposals: [p],
        answers: [],
        taxYear: TAX_YEAR,
      });
      const card = form.cards.find((c) => c.id === "screwfix");
      const choiceField = card?.fields.find((f) => f.id === "business_use");

      // The id `fields.ts` used to hardcode — asserted absent, not just that
      // something else is present, since a typo elsewhere could otherwise
      // pass this test for the wrong reason.
      expect(choiceField?.questionId).not.toBe("confirm_group:screwfix");
      expect(choiceField?.questionId).toBe("confirm_batch:screwfix");

      // The id the card's field now carries is EXACTLY the id `buildQuestions`
      // itself is waiting on — so a caller (the dashboard page's
      // `reachableQuestionIds`) that walks card fields for their questionIds
      // correctly recognises this merchant as answerable through the card,
      // and excludes it from the runner's remainder rather than asking about
      // it twice.
      const outstanding = buildQuestions([p], [], [], []);
      const confirmQuestion = outstanding.find(
        (q) => "group" in q && q.group.merchantKey === "screwfix",
      );
      expect(confirmQuestion?.id).toBe(choiceField?.questionId);
    });

    it("clears the confirm_batch question once the card's answer is posted under the matching id", () => {
      const p = proposal("screwfix", "materials", 50_000);

      // The unanswered form supplies the id ExpenseCardView would actually
      // post to (mirroring the client's own `choiceAnswerDraft`, which reads
      // the kind off this same field rather than hardcoding it).
      const unanswered = buildExpenseForm({
        proposals: [p],
        answers: [],
        taxYear: TAX_YEAR,
      });
      const questionId = unanswered.cards
        .find((c) => c.id === "screwfix")
        ?.fields.find((f) => f.id === "business_use")?.questionId;
      expect(questionId).toBe("confirm_batch:screwfix");

      const answer: Answer = {
        questionId: questionId as string,
        kind: "confirm_batch",
        accepted: true,
        category: "materials",
      };

      // THE HALF THAT PROVES THE ANSWER ACTUALLY REGISTERS. Before the fix,
      // an answer posted under `confirm_group:screwfix` (the hardcoded id)
      // never satisfied this outstanding `confirm_batch:screwfix` question,
      // so the group stayed outstanding forever despite an answer existing.
      const outstandingAfter = buildQuestions([p], [answer], [], []);
      expect(
        outstandingAfter.some(
          (q) => "group" in q && q.group.merchantKey === "screwfix",
        ),
      ).toBe(false);

      // And the claim itself registers, not just the outstanding check.
      const answered = buildExpenseForm({
        proposals: [p],
        answers: [answer],
        taxYear: TAX_YEAR,
      });
      const card = answered.cards.find((c) => c.id === "screwfix");
      expect(card?.status).toBe("ready_for_draft");
      expect(card?.claimablePence).toBe(50_000);
    });
  });

  // ── Task 16: the read side of the answer-scope fix ─────────────────────────
  // Task 12/13 stamp `scope_digest` on every group-scoped answer, but nothing
  // read it back — `scopeStillCovers` had no caller and the re-ask could never
  // fire. These pin that `buildExpenseForm` now filters a group-scoped answer
  // whose recorded scope no longer matches its group's CURRENT transaction
  // set, before either `buildQuestions` or `applyAnswers` sees it.
  describe("stale group scope — re-ask when transactions change", () => {
    const answered: Answer = {
      questionId: "confirm_batch:travis perkins",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    };
    const twoLines = [line("2025-04-13", "TRAVIS PERKINS", 10_000)];
    const threeLines = [
      ...twoLines,
      line("2025-05-13", "TRAVIS PERKINS", 5_000),
    ];

    function staleForm() {
      return formWithScopes({
        proposals: [
          proposalWithLines("travis perkins", "materials", threeLines),
        ],
        answers: [answered],
        // The digest recorded when only the first line existed — a second
        // statement upload has since added the £50 line above.
        answerScopes: new Map([
          ["confirm_batch:travis perkins", scopeDigest(lineKeys(twoLines))],
        ]),
        taxYear: TAX_YEAR,
      });
    }

    it("re-asks a group whose transaction set has changed since it was answered", () => {
      // ⚠️ THE DEFECT THIS CLOSES. The subbie answered "all for work" about the
      // first line. A second upload added a second. The old answer must NOT
      // cover it.
      const stale = staleForm();
      const card = stale.cards.find((c) => c.id === "travis perkins");
      expect(card?.status).not.toBe("ready_for_draft");
      expect(stale.draftTotalPence).toBe(0);
    });

    it("offers the stale answer as a suggestion rather than applying it", () => {
      const stale = staleForm();
      const card = stale.cards.find((c) => c.id === "travis perkins");
      const choice = card?.fields.find((f) => f.id === "business_use");
      expect(choice?.answer).toBeNull();
      expect(choice?.suggestion).toEqual({ kind: "choice", value: "all" });
    });

    it("still applies an answer whose transaction set is unchanged", () => {
      // The guard must not re-ask everything on every upload — that would look
      // exactly like the feature working while making it useless.
      const form = formWithScopes({
        proposals: [
          proposalWithLines("travis perkins", "materials", threeLines),
        ],
        answers: [answered],
        answerScopes: new Map([
          ["confirm_batch:travis perkins", scopeDigest(lineKeys(threeLines))],
        ]),
        taxYear: TAX_YEAR,
      });
      const card = form.cards.find((c) => c.id === "travis perkins");
      expect(card?.status).toBe("ready_for_draft");
      expect(form.draftTotalPence).toBeGreaterThan(0);
    });

    it("re-asks when the recorded scope is null", () => {
      // An answer predating the columns has an unknown scope, and unknown
      // re-asks — friction, not a wrong claim.
      const form = formWithScopes({
        proposals: [
          proposalWithLines("travis perkins", "materials", threeLines),
        ],
        answers: [answered],
        answerScopes: new Map([["confirm_batch:travis perkins", null]]),
        taxYear: TAX_YEAR,
      });
      const card = form.cards.find((c) => c.id === "travis perkins");
      expect(card?.status).not.toBe("ready_for_draft");
      expect(form.draftTotalPence).toBe(0);
    });

    it("leaves every answer alone when no scope map is supplied at all", () => {
      // Absent `answerScopes` means "treat everything as in-scope" — the
      // behaviour every existing caller relied on before this parameter
      // existed, so an omitted map must never re-ask anything on its own.
      const form = formWithScopes({
        proposals: [
          proposalWithLines("travis perkins", "materials", threeLines),
        ],
        answers: [answered],
        taxYear: TAX_YEAR,
      });
      const card = form.cards.find((c) => c.id === "travis perkins");
      expect(card?.status).toBe("ready_for_draft");
    });

    // ── Controller fix: staleness is decided ONCE PER GROUP, never per
    // question — a mixed state (one member of a group in scope, the other
    // out) is only safe in one direction and is not a rule to keep.
    describe("a group's answers go stale TOGETHER, never independently", () => {
      // The group as it stood when `group_work_amount` was answered: one
      // £100 line. A second upload then added a £50 line, and the subbie
      // RE-ANSWERED the confirm choice against the new total but never
      // re-gave the work amount — so the two answers now carry DIFFERENT
      // recorded scopes for the same merchant.
      const originalLines = [line("2025-04-13", "TRAVIS PERKINS", 10_000)];
      const currentLines = [
        ...originalLines,
        line("2025-05-13", "TRAVIS PERKINS", 5_000),
      ];
      const confirmBatch: Answer = {
        questionId: "confirm_batch:travis perkins",
        kind: "confirm_batch",
        accepted: true,
        category: "materials",
      };
      // The subbie declared only the ORIGINAL £100 as work, not the group's
      // (now £150) total.
      const workAmount: Answer = {
        questionId: "group_work_amount:travis perkins",
        kind: "group_work_amount",
        merchantKey: "travis perkins",
        workPence: 10_000,
      };
      const GROUP_TOTAL_PENCE = 15_000;

      it("re-asks the WHOLE group when the confirmation is in scope but its amount is out of scope", () => {
        // ⚠️ THE OVER-CLAIM THIS RULE EXISTS TO PREVENT. Filtering the amount
        // answer ALONE would leave the confirmation (accepted, in scope) still
        // applied. `priorAnswersForGroup` cannot tell "accepted with no
        // amount answer" apart from the ALL state, so the card would claim
        // the group's FULL £150 rather than the £100 the subbie actually
        // declared as work — a real-looking over-claim built entirely out of
        // real figures.
        const form = formWithScopes({
          proposals: [
            proposalWithLines("travis perkins", "materials", currentLines),
          ],
          answers: [confirmBatch, workAmount],
          answerScopes: new Map([
            // The confirmation's OWN recorded scope covers the CURRENT lines.
            [
              "confirm_batch:travis perkins",
              scopeDigest(lineKeys(currentLines)),
            ],
            // group_work_amount's OWN recorded scope covers only the OLD
            // (pre-upload) lines — it was never re-answered.
            [
              "group_work_amount:travis perkins",
              scopeDigest(lineKeys(originalLines)),
            ],
          ]),
          taxYear: TAX_YEAR,
        });

        const card = form.cards.find((c) => c.id === "travis perkins");
        expect(card?.status).not.toBe("ready_for_draft");
        expect(form.draftTotalPence).not.toBe(GROUP_TOTAL_PENCE);
        expect(form.draftTotalPence).toBe(0);
      });

      it("also re-asks the whole group in the reverse direction — the confirmation out of scope, its amount in scope", () => {
        // Symmetric by construction, not merely "harmless": grouping first
        // means BOTH directions of a mixed state behave the same way (fully
        // re-asked), rather than one direction happening to be safe and the
        // other silently over-claiming.
        const form = formWithScopes({
          proposals: [
            proposalWithLines("travis perkins", "materials", currentLines),
          ],
          answers: [confirmBatch, workAmount],
          answerScopes: new Map([
            [
              "confirm_batch:travis perkins",
              scopeDigest(lineKeys(originalLines)), // stale
            ],
            [
              "group_work_amount:travis perkins",
              scopeDigest(lineKeys(currentLines)), // fresh
            ],
          ]),
          taxYear: TAX_YEAR,
        });

        const card = form.cards.find((c) => c.id === "travis perkins");
        expect(card?.status).not.toBe("ready_for_draft");
        expect(form.draftTotalPence).toBe(0);
      });
    });
  });

  // Task 6 (spec §3.4): a corrected category must reshape the whole card, not
  // just the stored claim. `claimCategory`/`presentationCategoryFor` read
  // `effective` (Task 4's local), never `p.outcome.category` — see the
  // ⚠️ comment above that line in build.ts for why the proposed category would
  // be a live bug here.
  it("re-derives a card's title and claim category from the customer's correction", () => {
    // Proposed as clothing; the customer says it was tools.
    const proposals = [proposal("arco", "protective_clothing", 100_00)];
    const answers: Answer[] = [
      {
        questionId: questionId("confirm_batch", "arco"),
        kind: "confirm_batch",
        accepted: true,
        category: "tools_and_equipment",
      },
    ];
    const card = buildExpenseForm({
      proposals,
      answers,
      taxYear: TAX_YEAR,
    }).cards.find((c) => c.id === "arco");
    expect(card?.claimCategory).toBe("tools_and_equipment");
    expect(card?.title).toBe(CARD_TITLES.tools_materials);
    expect(card?.presentationCategory).toBe("tools_materials");
  });

  // The trap: the amount is keyed on the MERCHANT, but the field id it renders
  // into differs by presentation (`work_amount_minor` for tools/clothing/
  // other, `business_fee_minor` for accountancy) — it must follow the reshape
  // rather than orphaning. See `CHOICE_FIELD_BY_PRESENTATION` in build.ts.
  //
  // ⚠️ Proposed as clothing corrected to tools would NOT expose this trap —
  // both presentations share the SAME `amountFieldId` ("work_amount_minor"),
  // so a bug that used the wrong presentation to pick the field id would still
  // pass. This proposal is "accountancy" (whose `exampleDescription` matches
  // `matchAccountancy`, so an un-reshaped card would resolve to
  // `business_fee_minor`) corrected to tools (`work_amount_minor`) — the one
  // pair that actually crosses the field-id boundary `CHOICE_FIELD_BY_PRESENTATION`
  // draws.
  it("keeps a stored work amount across a reshape", () => {
    const proposals = [proposal("accountantco", "professional_fees", 100_00)];
    const answers: Answer[] = [
      {
        questionId: questionId("confirm_batch", "accountantco"),
        kind: "confirm_batch",
        accepted: true,
        category: "tools_and_equipment",
      },
      {
        questionId: questionId("group_work_amount", "accountantco"),
        kind: "group_work_amount",
        merchantKey: "accountantco",
        workPence: 50_00,
      },
    ];
    const card = buildExpenseForm({
      proposals,
      answers,
      taxYear: TAX_YEAR,
    }).cards.find((c) => c.id === "accountantco");
    expect(card?.presentationCategory).toBe("tools_materials");
    expect(
      card?.fields.find((f) => f.id === "work_amount_minor")?.answer,
    ).toEqual({ kind: "money", pence: 50_00 });
  });
});

describe("no apportioned category can post a group_work_amount (Task 20 invariant)", () => {
  /**
   * ⚠️ GUARDS A CROSS-MODULE INVARIANT, not merely today's behaviour.
   * `claimFrom` (lib/live-questions/apply.ts) disables the apportionment
   * reduction ENTIRELY whenever a `group_work_amount` answer exists for a
   * group — the two reductions must never stack — and Task 20's "All for
   * work" correction posts exactly that answer whenever `isChoiceAllValue`
   * fires, and which it can then only WRITE for a presentation whose spec
   * names an amount field — `canPostGroupWorkAmount`. So a category needing
   * customer apportionment whose presentation could post one would let
   * selecting ALL silently convert an apportioned claim into a full-total
   * one — reconciling perfectly, erroring nowhere.
   *
   * ⚠️ THIS ASSERTED THE BROADER "has no choice-field entry at all" until
   * 11 Sep 2026, when `phone` gained an entry so a phone card could carry the
   * CONFIRMATION that gates it — without one the card could never clear
   * itself, and a real tester was stranded on it. That entry is
   * `amountFieldId: null` and the phone card has no money field, so the ALL
   * branch (`choiceAnswerDraft`, ExpenseCardView.tsx) finds nothing to write
   * and falls through to a confirm-only save. The narrower assertion is the
   * one `claimFrom` actually turns on, and it still fails the moment anyone
   * gives `phone` or `vehicle` a money field — which is the change that would
   * genuinely reintroduce the over-claim.
   */
  it("never lets a needsCustomerApportionment category post a group_work_amount", () => {
    const genericGroup: MerchantGroup = {
      merchantKey: "generic",
      exampleDescription: "GENERIC MERCHANT",
      lines: [],
      totalPence: 1_000,
    };
    const apportioned = EXPENSE_CATEGORIES.filter(
      (c) => c.needsCustomerApportionment,
    );
    // A change here (today: motor_and_fuel, phone_and_internet) is not itself
    // a failure — it is the signal to re-check the presentations below by
    // hand before trusting the loop.
    expect(apportioned.map((c) => c.id)).toEqual([
      "motor_and_fuel",
      "phone_and_internet",
    ]);
    for (const category of apportioned) {
      const presentation = presentationCategoryFor(category.id, genericGroup);
      expect(canPostGroupWorkAmount(presentation)).toBe(false);
    }
  });
});
