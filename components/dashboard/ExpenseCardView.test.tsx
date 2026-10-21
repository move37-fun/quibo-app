// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Collapsible } from "@/components/ui/collapsible";
import { buildLedger, type LedgerRow } from "@/lib/dispositions/ledger";
import { asProposal } from "@/lib/expense-categorize/types";
import { splitByScope } from "@/lib/expense-form/answer-scope";
import { buildExpenseForm } from "@/lib/expense-form/build";
import { FORM_COPY } from "@/lib/expense-form/copy";
import { visibleCardFields } from "@/lib/expense-form/fields";
import { asWorkUsePercent } from "@/lib/expense-form/percent";
import { lineKeys, scopeDigest } from "@/lib/expense-form/scope";
import {
  SPECIMEN_VAN,
  specimenAnswers,
  specimenProposals,
} from "@/lib/expense-form/specimen-fixture";
import type { CardAnswerValue, ExpenseCard } from "@/lib/expense-form/types";
import {
  type Answer,
  type AnswerDraft,
  questionId,
} from "@/lib/live-questions/types";
import { chooseSelectOption, openSelect } from "@/test/select-option";
import { ExpenseCardView } from "./ExpenseCardView";
import { StatementOpenerProvider } from "./StatementOpener";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

// This repo has no `@testing-library/jest-dom` (see ExpenseFormPage.test.tsx's
// own note) — plain `.toBeTruthy()` / `.toBeNull()` throughout.
afterEach(cleanup);

const noop = () => {};

/**
 * The materials card (`toolsBusinessUse`: All work/Some work/All personal),
 * built through the real `buildExpenseForm` rather than a hand-written
 * `ExpenseCard` literal, with no stored answer so `business_use` starts
 * genuinely unanswered.
 */
function toolsCard(): ExpenseCard {
  const form = buildExpenseForm({
    proposals: specimenProposals(),
    answers: [],
    knownVehicles: [SPECIMEN_VAN],
    taxYear: "2025/26",
  });
  const card = form.cards.find((c) => c.id === "materials");
  if (!card) throw new Error("fixture missing the materials card");
  return card;
}

/**
 * A deny-list card, built through the real `buildExpenseForm` rather than a
 * hand-written `ExpenseCard` literal — Aaron's deny list is stated, never
 * negotiable, and only the MATCH is correctable, so this fixture pins the
 * real `matchedPhrase` the way the card actually carries it.
 */
function denyListCard(): ExpenseCard {
  const form = buildExpenseForm({
    proposals: [
      asProposal({
        group: {
          merchantKey: "travis perkins",
          exampleDescription: "Travis Perkins",
          lines: [],
          totalPence: 5_000,
        },
        outcome: {
          kind: "never_allowable",
          matched: "payment on account",
        },
      }),
    ],
    answers: [],
    taxYear: "2025/26",
  });
  const card = form.cards.find((c) => c.id === "travis perkins");
  if (!card) throw new Error("fixture missing the deny-list card");
  return card;
}

/**
 * A `personal` card — the classifier's own guess that this merchant is
 * private spending, offered back with a route to correct it.
 */
function personalCard(): ExpenseCard {
  const form = buildExpenseForm({
    proposals: [
      asProposal({
        group: {
          merchantKey: "netflix",
          exampleDescription: "NETFLIX.COM",
          lines: [],
          totalPence: 1_000,
        },
        outcome: {
          kind: "personal",
          confidence: "high",
          reason: "Streaming subscription.",
        },
      }),
    ],
    answers: [],
    taxYear: "2025/26",
  });
  const card = form.cards.find((c) => c.id === "netflix");
  if (!card) throw new Error("fixture missing the personal card");
  return card;
}

/** A `claimed_elsewhere` card — no field at all (`fieldsFor` returns `[]`),
 * built via `applyAnswers`' own double-claim refusal (a mileage lock already
 * claiming the group) rather than hand-stamping the reason, so the fixture
 * cannot drift from what actually produces it. */
function claimedElsewhereCard(): ExpenseCard {
  const form = buildExpenseForm({
    proposals: [
      asProposal({
        group: {
          merchantKey: "shell",
          exampleDescription: "SHELL",
          lines: [],
          totalPence: 3_000,
        },
        outcome: {
          kind: "proposed",
          category: "motor_and_fuel",
          confidence: "high",
          reason: "Fuel.",
        },
      }),
    ],
    answers: [
      // `roster` (apply.ts/questions.ts) is derived from THIS answer, never
      // from `knownVehicles` directly — omitting it left `caseMethods` empty
      // and `motorDisposition` defaulted to "claim" on the first pass of this
      // fixture, which is exactly the bug this whole fixture exists to avoid
      // hand-waving past.
      {
        questionId: questionId("vehicle_roster"),
        kind: "vehicle_roster",
        vehicles: [{ id: "van-1", label: "White Transit", kind: "van" }],
      },
      {
        questionId: questionId("motor_method", "van-1"),
        kind: "motor_method",
        vehicleId: "van-1",
        method: "mileage",
        businessMiles: 8_000,
      },
    ],
    knownVehicles: [{ id: "van-1", label: "White Transit", kind: "van" }],
    taxYear: "2025/26",
  });
  const card = form.cards.find((c) => c.presentationCategory === "vehicle");
  if (!card) throw new Error("fixture missing the vehicle card");
  return card;
}

/**
 * A `cash_withdrawal` card — an `unplaceable` outcome whose merchant text
 * matches `CASH_WITHDRAWAL_MARKERS` (lib/live-questions/cash.ts), so
 * `exclusionReasonFor` reads it as cash rather than `place_unknown`.
 */
function cashWithdrawalCard(answers: Answer[] = []): ExpenseCard {
  const form = buildExpenseForm({
    proposals: [
      asProposal({
        group: {
          merchantKey: "atm withdrawal",
          exampleDescription: "ATM WITHDRAWAL",
          lines: [
            {
              date: "2026-01-01",
              description: "ATM WITHDRAWAL",
              moneyOutPence: 5_000,
            },
          ],
          totalPence: 5_000,
        },
        outcome: { kind: "unplaceable", reason: "Cash withdrawal." },
      }),
    ],
    answers,
    taxYear: "2025/26",
  });
  const card = form.cards.find((c) => c.id === "atm withdrawal");
  if (!card) throw new Error("fixture missing the cash-withdrawal card");
  return card;
}

/**
 * The accountancy card (Task 19). `professional_fees` whose narrative matches
 * `matchAccountancy` becomes the "accountancy" presentation
 * (`presentationCategoryFor`) — the ONE presentation whose some/none choice
 * values are not the generic `"some"`/`"none"` literal every other
 * presentation uses (`CHOICE_FIELD_BY_PRESENTATION.accountancy` in
 * lib/expense-form/build.ts maps `some → "both"`, `none →
 * "personal_tax_return"`). Built through the real `buildExpenseForm` rather
 * than a hand-written `ExpenseCard`, so the field ids (`service`,
 * `business_fee_minor`) and options (`CHOICE_OPTIONS.accountancyService`)
 * come from the actual source, not an assumed shape.
 */
function accountancyCard(): ExpenseCard {
  const form = buildExpenseForm({
    proposals: [
      asProposal({
        group: {
          merchantKey: "abc-accountants",
          exampleDescription: "ABC Accountants",
          lines: [],
          totalPence: 60_000,
        },
        outcome: {
          kind: "proposed",
          category: "professional_fees",
          confidence: "high",
          reason: "Accountancy fee.",
        },
      }),
    ],
    answers: [],
    taxYear: "2025/26",
  });
  const card = form.cards.find((c) => c.presentationCategory === "accountancy");
  if (!card) throw new Error("fixture missing the accountancy card");
  return card;
}

/**
 * The accountancy card with a STORED PARTIAL answer already on record — Task
 * 20 fix round 1's Minor 4: accountancy's money field carries a DIFFERENT
 * field id (`business_fee_minor`, not `work_amount_minor`) and a DIFFERENT
 * gate literal (`equals: "both"`, not `"some"`) from every other `split()`
 * caller, which is exactly the differing-per-presentation shape
 * `isChoiceAllValue` exists to look up rather than hardcode. £200 of the
 * £600.00 fee declared "Both" so far.
 */
function accountancyCardWithPartialAmount(): ExpenseCard {
  const form = buildExpenseForm({
    proposals: [
      asProposal({
        group: {
          merchantKey: "abc-accountants",
          exampleDescription: "ABC Accountants",
          lines: [],
          totalPence: 60_000,
        },
        outcome: {
          kind: "proposed",
          category: "professional_fees",
          confidence: "high",
          reason: "Accountancy fee.",
        },
      }),
    ],
    answers: [
      {
        questionId: questionId("confirm_batch", "abc-accountants"),
        kind: "confirm_batch",
        accepted: true,
        category: "professional_fees",
      },
      {
        questionId: questionId("group_work_amount", "abc-accountants"),
        kind: "group_work_amount",
        merchantKey: "abc-accountants",
        workPence: 20_000, // £200 of £600 declared so far
      },
    ],
    taxYear: "2025/26",
  });
  const card = form.cards.find((c) => c.presentationCategory === "accountancy");
  if (!card) throw new Error("fixture missing the accountancy card");
  return card;
}

/** The one proposal `toolsCardWithPartialAmount` and its Task 20 test share,
 * so correcting the answers and re-deriving the claim reads against the
 * SAME group rather than a second hand-typed copy that could drift. */
function screwfixMaterialsProposal() {
  return asProposal({
    group: {
      merchantKey: "screwfix",
      exampleDescription: "Screwfix",
      lines: [],
      totalPence: 20_000, // £200
    },
    outcome: {
      kind: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Materials.",
    },
  });
}

/**
 * The materials card with a STORED PARTIAL answer already on record — Task
 * 20's starting point: £50 declared "Some work" out of a £200 group.
 * Built through the real `buildExpenseForm` rather than a hand-written
 * `ExpenseCard`, so the read-back ("Some work", `hasAmount` true) comes
 * from the actual `priorAnswersForGroup` mechanism this test corrects.
 */
function toolsCardWithPartialAmount(): ExpenseCard {
  const form = buildExpenseForm({
    proposals: [screwfixMaterialsProposal()],
    answers: [
      {
        questionId: questionId("confirm_batch", "screwfix"),
        kind: "confirm_batch",
        accepted: true,
        category: "tools_and_equipment",
      },
      {
        questionId: questionId("group_work_amount", "screwfix"),
        kind: "group_work_amount",
        merchantKey: "screwfix",
        workPence: 5_000, // £50 of £200 declared so far
      },
    ],
    taxYear: "2025/26",
  });
  const card = form.cards.find((c) => c.id === "screwfix");
  if (!card) throw new Error("fixture missing the materials card");
  return card;
}

/**
 * A tiny stateful stand-in for `ExpenseFormPage`'s own draft state — needed
 * by the Task 19 accountancy tests below, which carry a card through TWO
 * interactions (choose "Both", then type and blur the amount). The money
 * field's `when` gate opens off the LIVE `values` map (`visibleCardFields`),
 * not off `field.answer`, so a fixed `values={new Map()}` prop (every other
 * test in this file) can never reveal it after a selection — the harness
 * re-renders with the choice folded in, the way the real page does.
 *
 * `initialValues` (Task 20) lets a test start from a STORED prior answer —
 * `seededValues(card)` — rather than a blank card, for a correction that must
 * read as already-answered before the interaction under test even begins.
 * Every other call site omits it and gets the original blank start.
 */
function Harness({
  card,
  onSave,
  onSavePair,
  initialValues,
  ledgerRows,
  compact = false,
}: {
  card: ExpenseCard;
  onSave: (draft: AnswerDraft) => void;
  onSavePair: (confirm: AnswerDraft, amount: AnswerDraft) => void;
  initialValues?: ReadonlyMap<string, CardAnswerValue>;
  ledgerRows?: readonly LedgerRow[];
  compact?: boolean;
}) {
  const [values, setValues] = useState<ReadonlyMap<string, CardAnswerValue>>(
    initialValues ?? new Map(),
  );
  return (
    <ExpenseCardView
      card={card}
      values={values}
      onChange={(fieldId, value) =>
        setValues((prev) => {
          const next = new Map(prev);
          if (value === null) next.delete(fieldId);
          else next.set(fieldId, value);
          return next;
        })
      }
      onSave={onSave}
      onSavePair={onSavePair}
      ledgerRows={ledgerRows}
      compact={compact}
    />
  );
}

/**
 * `hideTitle` is OPTIONAL and additive: `CategoryCardGroup` suppresses a
 * card's title only where the group heading already says the same words.
 * Every other mounter passes nothing and must be unaffected, which is the
 * half a "the grouped path hides it" test cannot prove on its own.
 */
describe("ExpenseCardView — the optional title suppression", () => {
  it("renders the card's own title when nothing is passed", () => {
    const card = toolsCard();
    render(
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
      />,
    );
    expect(screen.getByText(card.title)).toBeTruthy();
  });

  it("drops it, and only it, when the caller asks", () => {
    const card = toolsCard();
    render(
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
        hideTitle
      />,
    );
    expect(screen.queryByText(card.title)).toBeNull();
    // ⚠️ THE CARD ITSELF IS UNTOUCHED — the amount and the fields still
    // render. A `hideTitle` that swallowed the header would pass an assertion
    // that only looks for the absence of the title.
    expect(document.querySelector('[data-slot="expense-card"]')).toBeTruthy();
    expect(screen.getAllByRole("radio").length).toBeGreaterThan(0);
    // ⛔ AND THE BADGE SURVIVES. It is `<CardTitle>`'s SIBLING inside one flex
    // div, so an implementation that hid the whole div instead of the title
    // would satisfy every assertion above while deleting the only thing on
    // the card saying it still needs an answer.
    expect(card.status).toBe("needs_answer");
    expect(screen.getByText(FORM_COPY.needsAnswerBadge)).toBeTruthy();
  });
});

/**
 * The "Anything else?" card as `buildExpenseForm` actually builds it, with an
 * optional stored home-hours answer. Built from the real builder rather than a
 * literal so these tests cannot drift from the fields the page renders.
 */

describe("ExpenseCardView", () => {
  it("lets a user with motor-labelled payments say they did not use a work van", async () => {
    const form = buildExpenseForm({
      proposals: [
        asProposal({
          group: {
            merchantKey: "shell",
            exampleDescription: "SHELL",
            lines: [],
            totalPence: 18_600,
          },
          outcome: {
            kind: "proposed",
            category: "motor_and_fuel",
            confidence: "high",
            reason: "Fuel.",
          },
        }),
      ],
      answers: [],
      taxYear: "2025/26",
    });
    const card = form.cards.find(
      (item) => item.presentationCategory === "vehicle",
    );
    if (!card) throw new Error("fixture missing vehicle card");
    const onSave = vi.fn();
    render(<Harness card={card} onSave={onSave} onSavePair={noop} />);

    await userEvent.click(
      screen.getByRole("radio", { name: "I don't use a van for work" }),
    );
    expect(onSave).toHaveBeenCalledWith({
      questionId: "vehicle_roster",
      kind: "vehicle_roster",
      vehicles: [],
    });
  });
  /**
   * Task 11: the work-use choice is now a radio group, not a `<select>`.
   * ⚠️ Not the "Some work" reset fix (Task 12/spec §1.1) — this only
   * changes the control, never what a choice saves.
   */
  it("offers the work-use choices as radios, with nothing preselected", () => {
    render(
      <ExpenseCardView
        card={toolsCard()}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
      />,
    );
    const options = screen.getAllByRole("radio");
    expect(options).toHaveLength(3);
  });

  it("reports the chosen option to its parent, and saves nothing for it", async () => {
    const onChange = vi.fn();
    const onSave = vi.fn();
    render(
      <ExpenseCardView
        card={toolsCard()}
        values={new Map()}
        onChange={onChange}
        onSave={onSave}
        onSavePair={noop}
      />,
    );
    await userEvent.click(screen.getByRole("radio", { name: "Some work" }));
    expect(onChange).toHaveBeenCalledWith("business_use", {
      kind: "choice",
      value: "some",
    });
    // ⚠️ "SOME" IS A LOCAL REVEAL, NOT A STORABLE ANSWER (spec §1.1): stored
    // alone it reads back as ALL and claims the group's full total, so the
    // confirmation waits for the amount and they go together via `onSavePair`.
    // The page-level counterpart asserts this at the `fetch` layer.
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows the title, the amount found, the helper text and the status line", () => {
    const form = buildExpenseForm({
      proposals: specimenProposals(),
      answers: specimenAnswers(),
      knownVehicles: [SPECIMEN_VAN],
      taxYear: "2025/26",
    });
    const materials = form.cards.find((c) => c.id === "materials");
    if (!materials) throw new Error("fixture missing the materials card");

    render(
      <ExpenseCardView
        card={materials}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
      />,
    );

    expect(screen.getByText("Tools & materials")).toBeTruthy();
    expect(screen.getByText("£10,200.00")).toBeTruthy();
    expect(
      screen.getByText("Spending found; not an approved tax deduction."),
    ).toBeTruthy();
    // Confirmed in full via `confirm_batch` — the id a HIGH-confidence
    // proposal is asked under, and (since the read-side fix) the id
    // `priorAnswersForGroup` reads it back under, so this card carries a real
    // `business_use: "all"` answer rather than relying on `cardStatusLine`'s
    // ready_for_draft fallback to describe it.
    expect(screen.getByText("£10,200.00 confirmed for work.")).toBeTruthy();
    expect(
      materials.fields.find((f) => f.id === "business_use")?.answer,
    ).toEqual({ kind: "choice", value: "all" });

    // FieldRow now builds on the shared `Field`/`FieldLabel`/`FieldDescription`
    // primitives (components/ui/field.tsx) rather than a hand-rolled
    // label/paragraph pair. The control must still be reachable by its label
    // text — that's what the tests select controls by — and its help text
    // must still render as this field's own paragraph.
    expect(
      screen.getByLabelText("Were these purchases for work?"),
    ).toBeTruthy();
    expect(screen.getByTestId("field-help").textContent).toMatch(/We found/);
  });

  /**
   * ⚠️ Resolution 3. A `CardField` may carry a `suggestion` instead of an
   * `answer` — a prior answer whose scope no longer matches the group, offered
   * as something the subbie MAY reuse, never as something already recorded.
   * Built with a real stale scope (via `answerScopes`) rather than a
   * hand-crafted `suggestion` field, so the test can't drift from what
   * `buildExpenseForm` actually produces.
   */
  it("renders a stale prior answer as a suggestion, never as a prefilled value", () => {
    const group = {
      merchantKey: "screwfix",
      exampleDescription: "SCREWFIX 123",
      lines: [
        {
          date: "2026-01-01",
          description: "SCREWFIX 123",
          moneyOutPence: 5_000,
        },
      ],
      totalPence: 5_000,
    };
    const proposal = asProposal({
      group,
      outcome: {
        kind: "proposed",
        category: "materials",
        confidence: "high",
        reason: "Builders' merchant.",
      },
    });
    // The group's answer was given about a DIFFERENT, since-changed line set —
    // a stored digest over an old transaction that is not in `group.lines`
    // above makes `scopeStillCovers` return false for both answers.
    const staleDigest = scopeDigest(["some-earlier-transaction"]);
    // The page's own composition: `splitByScope` first (that is where the
    // filter lives — see lib/expense-form/answer-scope.ts), then
    // `buildExpenseForm` over the in-scope half with the stale half passed
    // through as the source of each field's suggestion.
    const { inScope, stale } = splitByScope(
      [
        {
          questionId: "confirm_batch:screwfix",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
        {
          questionId: "group_work_amount:screwfix",
          kind: "group_work_amount",
          merchantKey: "screwfix",
          workPence: 3_000,
        },
      ],
      [proposal],
      new Map([
        ["confirm_batch:screwfix", staleDigest],
        ["group_work_amount:screwfix", staleDigest],
      ]),
    );
    const form = buildExpenseForm({
      proposals: [proposal],
      answers: inScope,
      staleAnswers: stale,
      taxYear: "2025/26",
    });
    const card = form.cards.find((c) => c.id === "screwfix");
    if (!card) throw new Error("fixture missing the screwfix card");
    // Sanity check on the premise: the answer really did go stale rather than
    // apply, or the rest of this test would be checking nothing.
    expect(card.fields.find((f) => f.id === "business_use")?.answer).toBeNull();
    expect(lineKeys(group.lines)).not.toEqual(["some-earlier-transaction"]);

    render(
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
      />,
    );

    // Offered, with its scope clear — never silently applied. Matched on the
    // suggestion banner's own text rather than a bare `getByText("Some for
    // work")`, which also matches the (unselected) "Some work" radio
    // below it.
    const banner = screen.getByText(/you previously said/i);
    expect(banner.textContent).toContain("Some work");
    const suggestionNote = screen
      .getByText("Previous answer")
      .closest('[data-slot="alert"]');
    expect(suggestionNote?.getAttribute("role")).toBe("note");
    expect(suggestionNote?.querySelector("svg[aria-hidden=true]")).toBeTruthy();

    // NEVER prefilled: the choice control still reads as unanswered — no
    // radio in the group carries `aria-checked="true"`.
    const radioGroup = screen.getByLabelText("Were these purchases for work?");
    expect(
      within(radioGroup)
        .getAllByRole("radio")
        .every((r) => r.getAttribute("aria-checked") === "false"),
    ).toBe(true);

    // And because nothing has actually been chosen yet, the amount reveal
    // stays hidden — the suggestion does not silently open it either.
    expect(screen.queryByLabelText("How much was for work?")).toBeNull();
  });

  // ── Task 13: excluded cards get their own control ─────────────────────────

  it("shows a deny-list card the phrase that matched, and a way to correct it", () => {
    render(
      <ExpenseCardView
        card={denyListCard()}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
      />,
    );
    expect(screen.getByText(/payment on account/)).toBeTruthy();
    expect(screen.getByLabelText("Category")).toBeTruthy();
    const explanation = screen
      .getByText("Why we left this out")
      .closest('[data-slot="alert"]');
    expect(explanation?.getAttribute("role")).toBe("note");
    expect(explanation?.querySelector("svg[aria-hidden=true]")).toBeTruthy();
  });

  it("saves a corrected category, and 'not for the business' as null", async () => {
    const onSave = vi.fn();
    render(
      <ExpenseCardView
        card={denyListCard()}
        values={new Map()}
        onChange={noop}
        onSave={onSave}
        onSavePair={noop}
      />,
    );
    chooseSelectOption(screen.getByLabelText("Category"), "Materials");
    expect(onSave).toHaveBeenCalledWith({
      questionId: "deny_list_correction:travis perkins",
      kind: "deny_list_correction",
      category: "materials",
    });

    chooseSelectOption(
      screen.getByLabelText("Category"),
      "Not for the business",
    );
    expect(onSave).toHaveBeenCalledWith({
      questionId: "deny_list_correction:travis perkins",
      kind: "deny_list_correction",
      category: null,
    });
  });

  it("saves a personal-spend correction under personal_spend, never a hardcoded kind", async () => {
    const onSave = vi.fn();
    render(
      <ExpenseCardView
        card={personalCard()}
        values={new Map()}
        onChange={noop}
        onSave={onSave}
        onSavePair={noop}
      />,
    );
    chooseSelectOption(
      screen.getByLabelText("Was any of this for work?"),
      "Materials",
    );
    expect(onSave).toHaveBeenCalledWith({
      questionId: "personal_spend:netflix",
      kind: "personal_spend",
      category: "materials",
    });
  });

  it("renders claimed_elsewhere with no control at all, and copy that isn't a refusal", () => {
    render(
      <ExpenseCardView
        card={claimedElsewhereCard()}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
      />,
    );
    expect(screen.getByText(/already included a different way/)).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("saves a cash withdrawal category and work-spend amount together from its card", () => {
    const onSave = vi.fn();
    render(
      <ExpenseCardView
        card={cashWithdrawalCard()}
        values={new Map()}
        onChange={noop}
        onSave={onSave}
        onSavePair={noop}
      />,
    );
    expect(screen.getByText(/1 payment/i)).toBeTruthy();
    expect(screen.queryByText(/We've asked about this below/)).toBeNull();
    const category = screen.getByRole("combobox", {
      name: "What was this cash withdrawal for?",
    });
    const save = screen.getByRole("button", { name: "Save cash withdrawal" });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    chooseSelectOption(category, "Materials");
    const amount = screen.getByRole("textbox", {
      name: "Business amount of this cash withdrawal",
    });
    expect((amount as HTMLInputElement).value).toBe("");
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(amount, { target: { value: "-10" } });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(amount, { target: { value: "30.00" } });
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledWith({
      questionId: questionId("cash_withdrawal", "atm withdrawal"),
      kind: "cash_withdrawal",
      category: "materials",
      spentPence: 3_000,
    });
  });

  it("can mark a cash withdrawal as not for the business without an amount", () => {
    const onSave = vi.fn();
    render(
      <ExpenseCardView
        card={cashWithdrawalCard()}
        values={new Map()}
        onChange={noop}
        onSave={onSave}
        onSavePair={noop}
      />,
    );
    chooseSelectOption(
      screen.getByRole("combobox", {
        name: "What was this cash withdrawal for?",
      }),
      "Not for the business",
    );
    expect(
      screen.queryByRole("textbox", { name: /Business amount/ }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Save cash withdrawal" }),
    );
    expect(onSave).toHaveBeenCalledWith({
      questionId: questionId("cash_withdrawal", "atm withdrawal"),
      kind: "cash_withdrawal",
      category: null,
      spentPence: 0,
    });
  });

  it("prefills a saved cash withdrawal so its category and amount can be corrected", () => {
    const saved: Answer = {
      questionId: questionId("cash_withdrawal", "atm withdrawal"),
      kind: "cash_withdrawal",
      category: "materials",
      spentPence: 3_000,
    };
    const card = cashWithdrawalCard([saved]);
    const savedValue = card.fields[0]?.answer;
    expect(savedValue).toEqual({
      kind: "cash_withdrawal",
      category: "materials",
      spentPence: 3_000,
    });
    if (savedValue === null || savedValue === undefined)
      throw new Error("fixture missing saved cash-withdrawal answer");
    render(
      <ExpenseCardView
        card={card}
        values={new Map([["cash_withdrawal", savedValue]])}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
      />,
    );
    expect(
      screen.getByRole("combobox", {
        name: "What was this cash withdrawal for?",
      }).textContent,
    ).toContain("Materials");
    expect(
      (
        screen.getByRole("textbox", {
          name: "Business amount of this cash withdrawal",
        }) as HTMLInputElement
      ).value,
    ).toBe("30.00");
  });

  /**
   * ⛔ C2, ON SCREEN. A rescued deny-list card must still carry the picker
   * that rescued it — otherwise a mis-tap (Materials instead of "Not for the
   * business") claims a genuine HMRC payment with no route back from any
   * surface. Also pins the help text: `FORM_COPY.denyListWarning` says "We
   * left this out because…" and its `{matched}` is substituted only while the
   * card's own `exclusionReason` is `never_allowable`, so reusing it here
   * would print a literal `{matched}` under a sentence that is no longer true.
   */
  it("keeps the picker, and drops the left-it-out warning, once a deny-list card is corrected", () => {
    const form = buildExpenseForm({
      proposals: [
        asProposal({
          group: {
            merchantKey: "travis perkins",
            exampleDescription: "Travis Perkins",
            lines: [],
            totalPence: 82_000,
          },
          outcome: {
            kind: "never_allowable",
            matched: "payment on account",
          },
        }),
      ],
      answers: [
        {
          questionId: "deny_list_correction:travis perkins",
          kind: "deny_list_correction",
          category: "materials",
        },
      ],
      taxYear: "2025/26",
    });
    const card = form.cards.find((c) => c.id === "travis perkins");
    if (!card) throw new Error("fixture missing the corrected card");
    render(
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
      />,
    );
    const picker = screen.getByLabelText(FORM_COPY.denyListCorrect);
    expect(picker).toBeTruthy();
    expect(screen.getByText(FORM_COPY.correctionMade)).toBeTruthy();
    expect(screen.queryByText(/\{matched\}/)).toBeNull();
    expect(screen.queryByText(/We left this out because/)).toBeNull();
  });

  /**
   * M6. The two reasons above happen to have their own wording; the general
   * case had none. A group the customer RESCUED into `phone_and_internet`
   * carries an outstanding `apportionment:<key>` question that no field on
   * this card can answer — `pushCategoryFollowUps` asks it through the
   * still-mounted runner below — so the card is badged "Needs your answer"
   * and counted while offering nothing that clears either. `askedBelow` is
   * what lets it say so.
   */
  it("says where the question is when a rescued card carries no control for it", () => {
    const form = buildExpenseForm({
      proposals: [
        asProposal({
          group: {
            merchantKey: "ee",
            exampleDescription: "EE",
            lines: [],
            totalPence: 600_00,
          },
          outcome: {
            kind: "personal",
            confidence: "high",
            reason: "Looks like a household bill.",
          },
        }),
      ],
      answers: [
        {
          questionId: "personal_spend:ee",
          kind: "personal_spend",
          category: "phone_and_internet",
        },
      ],
      taxYear: "2025/26",
    });
    const card = form.cards.find((c) => c.id === "ee");
    if (!card) throw new Error("fixture missing the rescued card");
    render(
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
      />,
    );
    expect(screen.getByText(FORM_COPY.askedBelow)).toBeTruthy();
  });

  it("does not point every merchant below while a case-wide van answer is pending", () => {
    const card = {
      ...toolsCard(),
      status: "needs_answer" as const,
      askedBelow: true,
      questionBelow: false,
    };
    render(
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
      />,
    );
    expect(screen.queryByText(FORM_COPY.askedBelow)).toBeNull();
  });

  // ── Task 15: highlight the cards that still need an answer ───────────────
  describe("the needs-answer highlight", () => {
    it("marks a card that still needs an answer", () => {
      render(
        <ExpenseCardView
          card={toolsCard()}
          values={new Map()}
          onChange={noop}
          onSave={noop}
          onSavePair={noop}
        />,
      );
      expect(screen.getByText(FORM_COPY.needsAnswerBadge)).toBeTruthy();
    });

    it("does not mark a card that is already counted", () => {
      const form = buildExpenseForm({
        proposals: specimenProposals(),
        answers: specimenAnswers(),
        knownVehicles: [SPECIMEN_VAN],
        taxYear: "2025/26",
      });
      const materials = form.cards.find((c) => c.id === "materials");
      if (!materials) throw new Error("fixture missing the materials card");
      // Premise: confirmed in full, so it is `ready_for_draft`, never
      // `needs_answer` — otherwise this test would prove nothing.
      expect(materials.status).toBe("ready_for_draft");

      render(
        <ExpenseCardView
          card={materials}
          values={new Map()}
          onChange={noop}
          onSave={noop}
          onSavePair={noop}
        />,
      );
      expect(screen.queryByText(FORM_COPY.needsAnswerBadge)).toBeNull();
    });

    it("never badges 'Anything else?', even though it is needs_answer by construction", () => {
      const card = anythingElseCard();
      // Premise: this card really does carry the status the badge would
      // otherwise key off — the exclusion in `needsAnswer` is what stops it.
      expect(card.status).toBe("needs_answer");

      render(
        <ExpenseCardView
          card={card}
          values={seededValues(card)}
          onChange={noop}
          onSave={noop}
          onSavePair={noop}
        />,
      );
      expect(screen.queryByText(FORM_COPY.needsAnswerBadge)).toBeNull();
    });
  });

  // ── Task 19: accountancy's "Both"/"Personal tax return" must not read as
  // the generic "some"/"none" ────────────────────────────────────────────────
  describe("the accountancy card's some/none choices", () => {
    it("asks for one merchant percentage and saves the corresponding work amount", async () => {
      const onSavePair = vi.fn();
      render(
        <Harness
          card={accountancyCard()}
          onSave={noop}
          onSavePair={onSavePair}
          compact
        />,
      );

      await userEvent.click(
        within(screen.getByLabelText("What did the accountant do?")).getByRole(
          "radio",
          { name: "Some work" },
        ),
      );

      expect(
        screen.queryByLabelText("Business accounts part of the fee"),
      ).toBeNull();
      expect(
        screen.getByText(
          "What percentage of this accountant's fee was for work?",
        ),
      ).toBeTruthy();
      const percentage = screen.getByRole("spinbutton", {
        name: "Percentage of these payments that was for work",
      });
      await userEvent.type(percentage, "50");
      fireEvent.blur(percentage);

      expect(
        screen.getByText(/50% of this fee counts: £300\.00 of £600\.00 found/),
      ).toBeTruthy();
      expect(onSavePair).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "confirm_batch", accepted: true }),
        expect.objectContaining({
          kind: "group_work_amount",
          workPence: 30_000,
        }),
      );
    });

    it("shows a saved partial fee without changing its counted pennies on read-back", () => {
      const card = accountancyCardWithPartialAmount();
      render(
        <Harness
          card={card}
          initialValues={seededValues(card)}
          onSave={noop}
          onSavePair={noop}
          compact
        />,
      );

      expect(
        screen
          .getByRole("spinbutton", {
            name: "Percentage of these payments that was for work",
          })
          .getAttribute("value"),
      ).toBe("33.33");
      expect(
        screen.getByText(
          /33\.33% of this fee counts: £200\.00 of £600\.00 found/,
        ),
      ).toBeTruthy();
    });

    it("shows work-use radios from all work through some work to all personal", () => {
      render(
        <Harness card={accountancyCard()} onSave={noop} onSavePair={noop} />,
      );

      const service = screen.getByLabelText("What did the accountant do?");
      expect(within(service).getAllByRole("radio")).toEqual(
        ["All work", "Some work", "All personal"].map((name) =>
          within(service).getByRole("radio", { name }),
        ),
      );
    });

    /**
     * ⚠️ THE OVER-CLAIM THIS TEST GUARDS. Before the fix, `choiceAnswerDraft`
     * tested the raw literal `"some"` — never true for accountancy's "Both"
     * (draft value `"both"`) — so "Both" fell through to `confirmAnswerDraft`
     * and saved `accepted: true` on SELECTION ALONE, with no amount. Read back
     * by `priorAnswersForGroup`, an accepted confirmation with no
     * `group_work_amount` is indistinguishable from ALL, claiming the whole
     * £600.00 fee — including the personal-tax-return part the customer never
     * said was business.
     *
     * ⚠️ THE DEAD END THIS TEST ALSO GUARDS. `pendingConfirmDraft` used to test
     * the same raw `"some"` literal, so once `choiceAnswerDraft` was fixed to
     * decline the bare save, "Both" never registered as a pending
     * confirmation either — the amount then posted ALONE via `onSave` (never
     * `onSavePair`), which the server refuses as `400 not_answerable` because
     * no confirmation exists yet for the group. Asserting `onSavePair` fires
     * (never `onSave`) is what catches that half; asserting the PENCE below is
     * what catches the over-claim — a control-only assertion passes either
     * way, since the radio reads "Both" regardless.
     */
    it('"Both" saves nothing on selection, then posts the confirmation and the typed amount together — never the whole fee', async () => {
      const onSave = vi.fn();
      const onSavePair = vi.fn();
      render(
        <Harness
          card={accountancyCard()}
          onSave={onSave}
          onSavePair={onSavePair}
        />,
      );

      const service = screen.getByLabelText("What did the accountant do?");
      await userEvent.click(
        within(service).getByRole("radio", { name: "Some work" }),
      );

      expect(onSave).not.toHaveBeenCalled();
      expect(onSavePair).not.toHaveBeenCalled();

      const amount = await screen.findByLabelText(
        "Business accounts part of the fee",
      );
      await userEvent.type(amount, "200");
      await userEvent.tab();

      expect(onSave).not.toHaveBeenCalled();
      expect(onSavePair).toHaveBeenCalledTimes(1);
      const [confirm, workAmount] = onSavePair.mock.calls[0] as [
        AnswerDraft,
        AnswerDraft,
      ];
      expect(confirm).toEqual({
        questionId: "confirm_batch:abc-accountants",
        kind: "confirm_batch",
        accepted: true,
        category: "professional_fees",
      });
      // THE PENCE ASSERTION: the claim is the £200.00 the customer typed,
      // never the £600.00 statement total.
      expect(workAmount).toEqual({
        questionId: "group_work_amount:abc-accountants",
        kind: "group_work_amount",
        merchantKey: "abc-accountants",
        workPence: 20_000,
      });
    });

    /**
     * ⚠️ THE OTHER OVER-CLAIM THIS TEST GUARDS. Before the fix,
     * `confirmAnswerDraft`'s `accepted` was `!== "none" && !== "no"` — true
     * for accountancy's `"personal_tax_return"`, so choosing it saved
     * `accepted: true` and claimed the WHOLE fee for a customer who said it
     * was entirely personal. `isChoiceNoneValue` fixes it by looking up this
     * presentation's own decline value rather than comparing a hardcoded
     * literal.
     */
    it('"Personal tax return" declines the group and claims nothing', async () => {
      const onSave = vi.fn();
      const onSavePair = vi.fn();
      render(
        <Harness
          card={accountancyCard()}
          onSave={onSave}
          onSavePair={onSavePair}
        />,
      );

      const service = screen.getByLabelText("What did the accountant do?");
      await userEvent.click(
        within(service).getByRole("radio", { name: "All personal" }),
      );

      expect(onSavePair).not.toHaveBeenCalled();
      expect(onSave).toHaveBeenCalledTimes(1);
      // THE PENCE ASSERTION: `accepted: false` declines the WHOLE group — no
      // figure of any size is claimed for it.
      expect(onSave).toHaveBeenCalledWith({
        questionId: "confirm_batch:abc-accountants",
        kind: "confirm_batch",
        accepted: false,
        category: "professional_fees",
      });

      // No amount box ever opens — there is nothing to enter a figure for.
      expect(
        screen.queryByLabelText("Business accounts part of the fee"),
      ).toBeNull();
    });
  });

  describe("correcting Some to All (Task 20)", () => {
    /**
     * ⚠️ THE UNDER-CLAIM THIS TEST GUARDS — the reported reset's mirror
     * image. `group_work_amount` is append-only and latest-wins per question
     * id, so once "Some work" has posted a partial figure (£50 of this
     * £200 group), `priorAnswersForGroup` (build.ts) reads the group back as
     * SOME forever. A bare confirmation on selecting "All work" would
     * leave the £50 on record and understate the claim by £150 — every
     * figure real, nothing erroring. `choiceAnswerDraft` now posts the PAIR
     * (the confirmation and a NEW `group_work_amount` equal to the whole
     * statement total), so a re-derived claim uses the corrected figure.
     *
     * ⚠️ FIX ROUND 1: the choice control now DOES re-render reading "All for
     * work" selected, and the money field stays answerable holding the
     * corrected figure — `CardField.when`'s `equalsIfAnswered` (types.ts) widens the
     * money field's gate to accept ALL too, but only once this field's own
     * id already carries an answer, so a FRESH "All work" (nothing to
     * correct) still shows no box. See `priorAnswersForGroup`'s own ⚠️
     * (build.ts) for why this had to ship together with that widening: read
     * back as ALL on its own, the money field would go invisible in the save
     * route's own rebuild and the correction would 400.
     */
    it('selecting "All work" over a stored partial amount posts the pair and claims the whole group', async () => {
      const onSave = vi.fn();
      const onSavePair = vi.fn();
      const card = toolsCardWithPartialAmount();
      render(
        <Harness
          card={card}
          // Seeded from the card's own stored answers, not a blank start —
          // this correction must begin from an ALREADY-answered "Some for
          // work", which is the whole point of the fixture.
          initialValues={seededValues(card)}
          onSave={onSave}
          onSavePair={onSavePair}
        />,
      );

      const businessUse = screen.getByLabelText(
        "Were these purchases for work?",
      );
      // The read-back BEFORE the correction: the stored £50 already reads as
      // "Some work", never "All" — confirming the starting state this
      // test's fixture claims to build.
      expect(
        within(businessUse)
          .getByRole("radio", { name: "Some work" })
          .getAttribute("aria-checked"),
      ).toBe("true");

      await userEvent.click(
        within(businessUse).getByRole("radio", { name: "All work" }),
      );

      expect(onSave).not.toHaveBeenCalled();
      expect(onSavePair).toHaveBeenCalledTimes(1);
      // Typed as `Answer`, not `AnswerDraft`: both members this control ever
      // pairs (`confirm_batch`/`confirm_group` and `group_work_amount`) are
      // real `Answer` kinds, never one of the runner-only draft kinds
      // `AnswerDraft` also covers — and `buildExpenseForm` below needs the
      // narrower type to accept them.
      const [confirm, amount] = onSavePair.mock.calls[0] as [Answer, Answer];
      expect(confirm).toEqual({
        questionId: "confirm_batch:screwfix",
        kind: "confirm_batch",
        accepted: true,
        category: "tools_and_equipment",
      });
      // THE PENCE ASSERTION: the corrected figure is the WHOLE £200.00
      // group, never the stale £50.00 it replaces.
      expect(amount).toEqual({
        questionId: "group_work_amount:screwfix",
        kind: "group_work_amount",
        merchantKey: "screwfix",
        workPence: 20_000,
      });

      // What the save route would actually persist, and the claim that
      // results — the figure the reported bug's mirror image would
      // understate to £50.00. THE STALE £50 ROW GOES IN FIRST, deliberately
      // — `live_question_answers` is append-only, so the real persisted log
      // holds both rows, and `byId` (build.ts) is built by iterating answers
      // in order, last-write-wins per question id. Passing only the new pair
      // would pass even if latest-wins were silently broken; this is what
      // actually exercises it.
      const staleAmount: Answer = {
        questionId: "group_work_amount:screwfix",
        kind: "group_work_amount",
        merchantKey: "screwfix",
        workPence: 5_000,
      };
      const corrected = buildExpenseForm({
        proposals: [screwfixMaterialsProposal()],
        answers: [staleAmount, confirm, amount],
        taxYear: "2025/26",
      });
      const correctedCard = corrected.cards.find((c) => c.id === "screwfix");
      expect(correctedCard?.claimablePence).toBe(20_000);

      // THE READ-BACK ASSERTION (fix round 1): the choice control itself now
      // reads "All work", never "Some" — and the money field, seeded with
      // the corrected £200.00, stays ANSWERABLE because `equalsIfAnswered`
      // admits ALL once this field already carries an answer. The compact
      // customer review hides its percentage row separately.
      const correctedFields = correctedCard?.fields ?? [];
      expect(
        correctedFields.find((f) => f.id === "business_use")?.answer,
      ).toEqual({ kind: "choice", value: "all" });
      expect(
        correctedFields.find((f) => f.id === "work_amount_minor")?.answer,
      ).toEqual({ kind: "money", pence: 20_000 });
      const seeded = new Map(
        correctedFields.flatMap((f) =>
          f.answer ? [[f.id, f.answer] as const] : [],
        ),
      );
      expect(
        visibleCardFields(correctedFields, seeded).map((f) => f.id),
      ).toContain("work_amount_minor");
    });

    /**
     * ⚠️ THE OTHER HALF OF THE WIDENED GATE — a FRESH "All work" (never
     * touched "Some") must still show no money box. `CardField.when`'s
     * `equalsIfAnswered` only reveals the money field once its OWN id
     * already carries an answer (`answers.has(f.id)`), and a fresh
     * selection posts no amount at all (`choiceAnswerDraft`'s ALL branch
     * requires a money value to be HELD IN THE DRAFT MAP for that field —
     * nothing to correct here) — so this never becomes true. Note the draft
     * map stays the discriminant in both directions: it is empty for this
     * fresh selection, and non-empty for the in-flight correction the test
     * below covers, where the persisted answer is still null. Guards against
     * "fixing" the gate by dropping the `answers.has` condition, which would
     * show every ALL selection a money box it has no figure for.
     */
    it('a fresh "All work" selection (nothing stored yet) posts no amount and shows no box', async () => {
      const onSave = vi.fn();
      const onSavePair = vi.fn();
      render(
        <Harness card={toolsCard()} onSave={onSave} onSavePair={onSavePair} />,
      );

      const businessUse = screen.getByLabelText(
        "Were these purchases for work?",
      );
      await userEvent.click(
        within(businessUse).getByRole("radio", { name: "All work" }),
      );

      expect(onSavePair).not.toHaveBeenCalled();
      expect(onSave).toHaveBeenCalledTimes(1);
      expect(onSave).toHaveBeenCalledWith({
        questionId: "confirm_batch:materials",
        kind: "confirm_batch",
        accepted: true,
        category: "materials",
      });
      expect(screen.queryByLabelText("How much was for work?")).toBeNull();
    });

    /**
     * ⚠️ FIX ROUND 2 — THE RACE THE PERSISTED READ LOST. Drafts are re-seeded
     * only when a fresh `form` prop arrives after `router.refresh()`
     * (`ExpenseFormPage`), so between a "Some work → £50" blur-save and
     * that refresh landing, `card.fields[work_amount_minor].answer` is STILL
     * NULL while the draft map already holds the £50. A customer who types £50
     * and then clicks "All work" in one gesture does exactly this: the
     * click blurs the input (firing the £50 save) and then runs `handleSelect`
     * against the stale card.
     *
     * Gated on `amountField.answer`, that posted a BARE confirmation — the £50
     * survived as the group's latest `group_work_amount` and the claim came
     * out at £50 of a £10,200.00 group. Self-healing (a second ALL click after
     * the refresh corrects it) and visible, but it is a wrong figure on a
     * return in the meantime, and it is the same under-claim the whole of Task
     * 20 exists to close, narrowed to a race.
     *
     * THE FIXTURE IS THE POINT: a card with NO stored answers at all
     * (`toolsCard()`) whose draft map holds both halves of the in-flight
     * interaction. Asserting `answer === null` first is what proves the state
     * really is the mid-race one rather than an ordinary correction.
     */
    it("corrects to the whole group when the typed amount is only a DRAFT, not yet stored", async () => {
      const onSave = vi.fn();
      const onSavePair = vi.fn();
      const card = toolsCard();
      // Premise: nothing is on record for either field — the £50 save is still
      // in flight, so only the draft map knows about it.
      expect(
        card.fields.find((f) => f.id === "business_use")?.answer,
      ).toBeNull();
      expect(
        card.fields.find((f) => f.id === "work_amount_minor")?.answer,
      ).toBeNull();

      render(
        <Harness
          card={card}
          initialValues={
            new Map<string, CardAnswerValue>([
              ["business_use", { kind: "choice", value: "some" }],
              ["work_amount_minor", { kind: "money", pence: 5_000 }],
            ])
          }
          onSave={onSave}
          onSavePair={onSavePair}
        />,
      );

      const businessUse = screen.getByLabelText(
        "Were these purchases for work?",
      );
      await userEvent.click(
        within(businessUse).getByRole("radio", { name: "All work" }),
      );

      // A BARE `onSave` here is the defect: it leaves the draft £50 as the
      // group's latest amount once it lands.
      expect(onSave).not.toHaveBeenCalled();
      expect(onSavePair).toHaveBeenCalledTimes(1);
      const [confirm, amount] = onSavePair.mock.calls[0] as [Answer, Answer];
      expect(confirm).toEqual({
        questionId: "confirm_batch:materials",
        kind: "confirm_batch",
        accepted: true,
        category: "materials",
      });
      // THE PENCE ASSERTION: the whole £10,200.00 group, never the £50.00
      // draft it corrects.
      expect(amount).toEqual({
        questionId: "group_work_amount:materials",
        kind: "group_work_amount",
        merchantKey: "materials",
        workPence: card.statementTotalPence,
      });
      expect(card.statementTotalPence).toBe(1_020_000);
    });

    /**
     * ⚠️ MINOR 4 — the ONE presentation whose data shape genuinely differs.
     * Accountancy's money field id (`business_fee_minor`) and its ALL literal
     * (`"business_accounts"`) are both different from every other `split()`
     * caller's (`work_amount_minor`, `"all"`) — a differing-literal-per-
     * presentation shape is exactly where the Task 19 over-claim lived, so
     * this pins the one presentation `isChoiceAllValue`'s table lookup (not
     * the tools_materials test above) actually has to get right.
     */
    it('"Business accounts / bookkeeping" over a stored "Both" amount posts the pair and claims the whole fee', async () => {
      const onSave = vi.fn();
      const onSavePair = vi.fn();
      const card = accountancyCardWithPartialAmount();
      render(
        <Harness
          card={card}
          initialValues={seededValues(card)}
          onSave={onSave}
          onSavePair={onSavePair}
        />,
      );

      const service = screen.getByLabelText("What did the accountant do?");
      expect(
        within(service)
          .getByRole("radio", { name: "Some work" })
          .getAttribute("aria-checked"),
      ).toBe("true");

      await userEvent.click(
        within(service).getByRole("radio", {
          name: "All work",
        }),
      );

      expect(onSave).not.toHaveBeenCalled();
      expect(onSavePair).toHaveBeenCalledTimes(1);
      const [confirm, amount] = onSavePair.mock.calls[0] as [Answer, Answer];
      expect(confirm).toEqual({
        questionId: "confirm_batch:abc-accountants",
        kind: "confirm_batch",
        accepted: true,
        category: "professional_fees",
      });
      // THE PENCE ASSERTION: the corrected figure is the WHOLE £600.00 fee,
      // never the stale £200.00 it replaces.
      expect(amount).toEqual({
        questionId: "group_work_amount:abc-accountants",
        kind: "group_work_amount",
        merchantKey: "abc-accountants",
        workPence: 60_000,
      });
    });
  });
});
function anythingElseCard(): ExpenseCard {
  const card = buildExpenseForm({
    proposals: [],
    answers: [],
    taxYear: "2025/26",
  }).cards.find((c) => c.id === "additional_expenses");
  if (!card) throw new Error("expected optional extra-cost card");
  return card;
}

/**
 * Seeded the way `ExpenseFormPage` seeds it — from each field's saved answer —
 * so a control starts where a returning subbie finds it.
 */
function seededValues(card: ExpenseCard): ReadonlyMap<string, CardAnswerValue> {
  return new Map(
    card.fields.flatMap((f) => (f.answer ? [[f.id, f.answer] as const] : [])),
  );
}

/**
 * The phone card — the `workUsePercent` presentation, whose stored answer is a
 * PERCENTAGE (`apportionment`, private use) rather than an amount. Built with
 * no answers so the share starts genuinely blank. £456.00 in the specimen.
 */
function phoneCard(): ExpenseCard {
  const form = buildExpenseForm({
    proposals: specimenProposals(),
    answers: [],
    knownVehicles: [SPECIMEN_VAN],
    taxYear: "2025/26",
  });
  const card = form.cards.find((c) => c.id === "phone");
  if (!card) throw new Error("fixture missing the phone card");
  return card;
}

/** A materials card whose group total is zero, so no share is defined. */
function zeroTotalToolsCard(): ExpenseCard {
  const form = buildExpenseForm({
    proposals: [
      asProposal({
        group: {
          merchantKey: "empty-merchant",
          exampleDescription: "Empty Merchant",
          lines: [],
          totalPence: 0,
        },
        outcome: {
          kind: "proposed",
          category: "materials",
          confidence: "high",
          reason: "Materials.",
        },
      }),
    ],
    answers: [],
    taxYear: "2025/26",
  });
  const card = form.cards.find((c) => c.id === "empty-merchant");
  if (!card) throw new Error("fixture missing the zero-total card");
  return card;
}

const SHARE_BOX = "Percentage of these payments that was for work";
const AMOUNT_BOX = "Amount of these payments that was for work";

/**
 * Rich's money box and the work-use share are ONE answer with two ways in
 * (James, 2026-09-11: "can we have this as a percentage or does it have to be
 * exact"). Which of the two is STORED is decided by the card, never by which
 * box was typed in — see `CardField.linkedShareTotalPence`. These tests pin
 * that: the derived box always shows what the stored answer implies, and only
 * the card's own answer kind is ever posted.
 */
describe("the linked amount and percentage boxes", () => {
  it("fills the share box from an amount typed on a money-backed card", async () => {
    render(<Harness card={toolsCard()} onSave={noop} onSavePair={noop} />);
    await userEvent.click(screen.getByRole("radio", { name: "Some work" }));

    // £2,550 of the specimen materials group's £10,200.
    await userEvent.type(
      screen.getByLabelText("How much was for work?"),
      "2550",
    );
    expect((screen.getByLabelText(SHARE_BOX) as HTMLInputElement).value).toBe(
      "25",
    );
  });

  it("fills the amount box from a share, and still posts only the amount", async () => {
    const onSavePair = vi.fn();
    render(
      <Harness card={toolsCard()} onSave={noop} onSavePair={onSavePair} />,
    );
    await userEvent.click(screen.getByRole("radio", { name: "Some work" }));

    await userEvent.type(screen.getByLabelText(SHARE_BOX), "25");
    expect(
      (screen.getByLabelText("How much was for work?") as HTMLInputElement)
        .value,
    ).toBe("2550.00");

    await userEvent.tab();
    // ⚠️ THE INVARIANT. A share typed here must NOT become a second answer:
    // this card stores pence, and an `apportionment` alongside it would be a
    // second reduction on one group.
    expect(onSavePair).toHaveBeenCalledTimes(1);
    const [confirm, amount] = onSavePair.mock.calls[0];
    expect(confirm.kind).toMatch(/^confirm_/);
    expect(amount).toEqual({
      questionId: "group_work_amount:materials",
      kind: "group_work_amount",
      merchantKey: "materials",
      workPence: 255000,
    });
  });

  it("fills the share box from an amount typed on a percentage-backed card", async () => {
    render(<Harness card={phoneCard()} onSave={noop} onSavePair={noop} />);

    // £123.45 of the specimen phone group's £456.00 is 27.0723…%.
    await userEvent.type(screen.getByLabelText(AMOUNT_BOX), "123.45");
    expect(
      (
        screen.getByLabelText(
          "What percentage was for work?",
        ) as HTMLInputElement
      ).value,
    ).toBe("27.07");
  });

  /**
   * ⚠️ THE SNAP, AND WHY IT IS NOT A ROUNDING BUG. This card stores the
   * SHARE, and the claim is computed back out of it — so 27.07% of £456.00
   * claims £123.44, not the £123.45 typed. Leaving £123.45 on screen would
   * show a figure no part of the return will ever use, which is the one thing
   * this codebase refuses to do with a money box.
   */
  it("posts the share and settles the amount on what that share claims", async () => {
    const onSave = vi.fn();
    render(<Harness card={phoneCard()} onSave={onSave} onSavePair={noop} />);

    await userEvent.type(screen.getByLabelText(AMOUNT_BOX), "123.45");
    await userEvent.tab();

    expect(onSave).toHaveBeenCalledTimes(1);
    // The WORK share, posted through the draft kind the route converts — never
    // a `group_work_amount`, which would switch this card's apportionment off.
    expect(onSave.mock.calls[0][0]).toEqual({
      questionId: "apportionment:phone",
      kind: "apportionment_work_use",
      merchantKey: "phone",
      workUsePercent: 27.07,
    });
    expect((screen.getByLabelText(AMOUNT_BOX) as HTMLInputElement).value).toBe(
      "123.44",
    );
  });

  it("shows a returning subbie both boxes, seeded from the stored answer", () => {
    const card = toolsCardWithPartialAmount();
    render(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(card)}
      />,
    );
    // £50 of the £200 group, stored as pence, read back as its 25%.
    expect(
      (screen.getByLabelText("How much was for work?") as HTMLInputElement)
        .value,
    ).toBe("50");
    expect((screen.getByLabelText(SHARE_BOX) as HTMLInputElement).value).toBe(
      "25",
    );
  });

  /**
   * The accountancy card is DELIBERATELY out of scope: its money field
   * (`business_fee_minor`) is built by hand rather than by `split()`, and
   * "the business accounts part of the fee" is not a share of a merchant
   * group the way the work-use questions are. Pinned so adding the flag there
   * is a decision someone takes on purpose, not a drive-by.
   */
  it("leaves the accountancy fee box alone", async () => {
    render(
      <Harness
        card={accountancyCardWithPartialAmount()}
        onSave={noop}
        onSavePair={noop}
      />,
    );
    expect(screen.queryByLabelText(SHARE_BOX)).toBeNull();
  });

  // No share is defined against a zero total, so the second box is withheld
  // rather than rendered as a permanently dead 0%.
  it("offers no share box when the group total is zero", async () => {
    render(
      <Harness card={zeroTotalToolsCard()} onSave={noop} onSavePair={noop} />,
    );
    await userEvent.click(screen.getByRole("radio", { name: "Some work" }));

    expect(screen.getByLabelText("How much was for work?")).toBeTruthy();
    expect(screen.queryByLabelText(SHARE_BOX)).toBeNull();
  });
});

/**
 * ⚠️ "I CLEARED THE BOX" AND "THAT FIGURE IS UNUSABLE" ARE DIFFERENT THINGS,
 * and the linked boxes shipped treating them alike: any value we could not use
 * blanked the SIBLING box too, silently, on every keystroke past the limit.
 *
 * It bites on a plausible entry, not a corner case. Our found total is only as
 * complete as the statements a subbie has sent, so someone who remembers a £500
 * phone bill against our £456 watched both boxes empty themselves with nothing
 * said. Four entry points had it, not the one the review found.
 */
describe("an entry the linked boxes cannot use", () => {
  const message = () => screen.queryByRole("alert")?.textContent ?? "";

  async function someForWork() {
    await userEvent.click(screen.getByRole("radio", { name: "Some work" }));
  }

  it("keeps the share box when the amount exceeds the group total", async () => {
    const onSavePair = vi.fn();
    render(
      <Harness card={toolsCard()} onSave={noop} onSavePair={onSavePair} />,
    );
    await someForWork();
    const amount = screen.getByLabelText(
      "How much was for work?",
    ) as HTMLInputElement;

    // £2,550 of the specimen's £10,200 is a clean 25%.
    await userEvent.type(amount, "2550");
    expect((screen.getByLabelText(SHARE_BOX) as HTMLInputElement).value).toBe(
      "25",
    );

    // One more digit takes it to £25,500, past everything we found.
    await userEvent.type(amount, "0");
    expect((screen.getByLabelText(SHARE_BOX) as HTMLInputElement).value).toBe(
      "25",
    );
    expect(amount.getAttribute("aria-invalid")).toBe("true");
    expect(message()).toContain("£10,200.00");

    // And it is not storable either: blurring an unusable figure saves nothing.
    await userEvent.tab();
    expect(onSavePair).not.toHaveBeenCalled();
  });

  it("keeps the amount box when the share exceeds 100%", async () => {
    render(<Harness card={toolsCard()} onSave={noop} onSavePair={noop} />);
    await someForWork();
    const share = screen.getByLabelText(SHARE_BOX) as HTMLInputElement;

    await userEvent.type(share, "25");
    expect(
      (screen.getByLabelText("How much was for work?") as HTMLInputElement)
        .value,
    ).toBe("2550.00");

    await userEvent.type(share, "0");
    expect(
      (screen.getByLabelText("How much was for work?") as HTMLInputElement)
        .value,
    ).toBe("2550.00");
    expect(share.getAttribute("aria-invalid")).toBe("true");
    expect(message()).toContain("0 and 100");
  });

  // The case the PR #544 review actually found.
  it("keeps the percentage when the amount exceeds the group total", async () => {
    const onSave = vi.fn();
    render(<Harness card={phoneCard()} onSave={onSave} onSavePair={noop} />);
    const amount = screen.getByLabelText(AMOUNT_BOX) as HTMLInputElement;
    const percent = () =>
      screen.getByLabelText(
        "What percentage was for work?",
      ) as HTMLInputElement;

    // £400 of the specimen phone group's £456.00 is 87.72%.
    await userEvent.type(amount, "400");
    expect(percent().value).toBe("87.72");

    // £4,000 is nearly ten times what we found.
    await userEvent.type(amount, "0");
    expect(percent().value).toBe("87.72");
    expect(amount.getAttribute("aria-invalid")).toBe("true");
    expect(message()).toContain("£456.00");

    await userEvent.tab();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("keeps the amount when the percentage exceeds 100%", async () => {
    render(<Harness card={phoneCard()} onSave={noop} onSavePair={noop} />);
    const percent = screen.getByLabelText(
      "What percentage was for work?",
    ) as HTMLInputElement;

    await userEvent.type(percent, "80");
    expect((screen.getByLabelText(AMOUNT_BOX) as HTMLInputElement).value).toBe(
      "364.80",
    );

    await userEvent.type(percent, "0");
    expect((screen.getByLabelText(AMOUNT_BOX) as HTMLInputElement).value).toBe(
      "364.80",
    );
    expect(percent.getAttribute("aria-invalid")).toBe("true");
  });

  // ⚠️ THE HALF THAT MUST NOT CHANGE. Emptying a box withdraws the entry, so
  // its sibling SHOULD follow it to empty. Only an unusable value is spared.
  it("still clears the sibling when a box is emptied", async () => {
    render(<Harness card={toolsCard()} onSave={noop} onSavePair={noop} />);
    await someForWork();
    const amount = screen.getByLabelText(
      "How much was for work?",
    ) as HTMLInputElement;

    await userEvent.type(amount, "2550");
    expect((screen.getByLabelText(SHARE_BOX) as HTMLInputElement).value).toBe(
      "25",
    );

    await userEvent.clear(amount);
    expect((screen.getByLabelText(SHARE_BOX) as HTMLInputElement).value).toBe(
      "",
    );
    expect(amount.getAttribute("aria-invalid")).not.toBe("true");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  /**
   * ⚠️ A MISTYPED FIGURE IS NOT A MISSING STATEMENT, and one message cannot
   * serve both. Both faults reach the same rejection, so the first cut of this
   * fix told anyone who fat-fingered a decimal point that their spending "may
   * be on a statement you haven't sent us yet" — untrue, and it sends them
   * hunting a document they already gave us. Caught in review on this branch.
   */
  it("blames the typing, not a missing statement, when the amount is unreadable", async () => {
    render(<Harness card={phoneCard()} onSave={noop} onSavePair={noop} />);
    const amount = screen.getByLabelText(AMOUNT_BOX) as HTMLInputElement;

    await userEvent.type(amount, "12.345");
    expect(amount.getAttribute("aria-invalid")).toBe("true");
    expect(message()).toContain("250.50");
    expect(message()).not.toContain("statement");
    expect(message()).not.toContain("£456.00");
  });

  it("blames the typing on the money-backed card too", async () => {
    render(<Harness card={toolsCard()} onSave={noop} onSavePair={noop} />);
    await someForWork();
    const amount = screen.getByLabelText(
      "How much was for work?",
    ) as HTMLInputElement;

    await userEvent.type(amount, "abc");
    expect(amount.getAttribute("aria-invalid")).toBe("true");
    expect(message()).not.toContain("statement");
    expect(message()).not.toContain("£10,200.00");
  });

  // The two faults must keep their own sentences: over the total still points
  // at the statement we have not been sent.
  it("still names the missing statement when the figure is merely too big", async () => {
    render(<Harness card={phoneCard()} onSave={noop} onSavePair={noop} />);

    await userEvent.type(screen.getByLabelText(AMOUNT_BOX), "4000");
    expect(message()).toContain("£456.00");
    expect(message()).toContain("statement");
  });

  // Correcting the figure has to clear the state too, or the card stays red
  // over a number it has already accepted.
  it("drops the warning once a usable figure is typed", async () => {
    render(<Harness card={phoneCard()} onSave={noop} onSavePair={noop} />);
    const amount = screen.getByLabelText(AMOUNT_BOX) as HTMLInputElement;

    await userEvent.type(amount, "4000");
    expect(amount.getAttribute("aria-invalid")).toBe("true");

    await userEvent.clear(amount);
    await userEvent.type(amount, "400");
    expect(amount.getAttribute("aria-invalid")).not.toBe("true");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      (
        screen.getByLabelText(
          "What percentage was for work?",
        ) as HTMLInputElement
      ).value,
    ).toBe("87.72");
  });
});

const ACCOUNTANCY_FEE_BOX = "Business accounts part of the fee";

/**
 * ⚠️ REPLACES_THE_VALUE: `userEvent.type(box, "{selectall}500")` APPENDS here,
 * it does not replace. These boxes are Base UI `Input` primitives, and under
 * jsdom `{selectall}` leaves no usable selection for the following keystrokes
 * to overwrite, so a box holding "700" ends up holding "700500" and the test
 * asserts against a figure nobody typed. Measured, not assumed.
 *
 * `fireEvent.change` is the single change event a real select-all-and-type (or
 * a paste) produces, so it is what these tests use wherever a box must go from
 * one complete figure straight to another. `userEvent.clear` is not always an
 * option: clearing WITHDRAWS the entry, which by design takes both boxes and
 * both faults with it, erasing the very state under test.
 */

/**
 * ⚠️ THE BOX WITH NO SIBLING, and the one `MoneyControl` path #551 left alone.
 * `business_fee_minor` carries a `maxMinor` but no `linkedShareTotalPence`, so
 * it takes the UNLINKED branch: before this fix that branch set no problem at
 * all, so an over-total fee updated the draft, then `commit` returned silently
 * on `!valid`. The box looked filled in and accepted while nothing was saved.
 *
 * ⚠️ IT MUST NOT GAIN THE SHARE PAIR while being fixed. "The business accounts
 * part of the fee" is not a share of a merchant group, and a test above pins
 * that this card has no percentage box. Validating the entry is the whole
 * change; linking it would be a different card.
 */
describe("an accountancy fee the box cannot use", () => {
  const message = () => screen.queryByRole("alert")?.textContent ?? "";

  async function feeBox(onSavePair: (c: AnswerDraft, a: AnswerDraft) => void) {
    render(
      <Harness
        card={accountancyCard()}
        onSave={noop}
        onSavePair={onSavePair}
      />,
    );
    const service = screen.getByLabelText("What did the accountant do?");
    await userEvent.click(
      within(service).getByRole("radio", { name: "Some work" }),
    );
    return (await screen.findByLabelText(
      ACCOUNTANCY_FEE_BOX,
    )) as HTMLInputElement;
  }

  it("says so when the fee is above the statement total, instead of refusing in silence", async () => {
    const onSavePair = vi.fn();
    const fee = await feeBox(onSavePair);

    // £700 of a £600.00 fee: more than every statement we hold for them.
    await userEvent.type(fee, "700");
    expect(fee.getAttribute("aria-invalid")).toBe("true");
    expect(message()).toContain("£600.00");
    expect(message()).toContain("statement");

    // The silence was never the storing half: blurring still saves nothing.
    await userEvent.tab();
    expect(onSavePair).not.toHaveBeenCalled();
  });

  // The same two-sentence split the linked boxes got: a mistyped decimal point
  // must not be reported as spending we have not been sent.
  it("blames the typing, not a missing statement, when the fee is unreadable", async () => {
    const fee = await feeBox(noop);

    await userEvent.type(fee, "12.345");
    expect(fee.getAttribute("aria-invalid")).toBe("true");
    expect(message()).toContain("250.50");
    expect(message()).not.toContain("statement");
    expect(message()).not.toContain("£600.00");
  });

  it("drops the warning and saves once the fee is usable", async () => {
    const onSavePair = vi.fn();
    const fee = await feeBox(onSavePair);

    await userEvent.type(fee, "700");
    expect(fee.getAttribute("aria-invalid")).toBe("true");

    // `fireEvent`, not `userEvent`: see `REPLACES_THE_VALUE` below.
    fireEvent.change(fee, { target: { value: "500" } });
    expect(fee.value).toBe("500");
    expect(fee.getAttribute("aria-invalid")).not.toBe("true");
    expect(screen.queryByRole("alert")).toBeNull();

    await userEvent.tab();
    expect(onSavePair).toHaveBeenCalledTimes(1);
    const [, amount] = onSavePair.mock.calls[0] as [AnswerDraft, AnswerDraft];
    expect(amount).toEqual({
      questionId: "group_work_amount:abc-accountants",
      kind: "group_work_amount",
      merchantKey: "abc-accountants",
      workPence: 50_000,
    });
  });

  // The message has to be REACHABLE, not merely present. `aria-invalid` alone
  // tells a screen reader that something is wrong without saying what.
  it("points the box at its own message", async () => {
    const fee = await feeBox(noop);

    await userEvent.type(fee, "700");
    const describedBy = fee.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy ?? "")?.textContent).toContain(
      "£600.00",
    );
  });
});

/**
 * ⚠️ ONE PROBLEM SLOT CANNOT SERVE TWO BOXES. Both inputs used to write the
 * same `invalid`, so flagging the amount and then mistyping the share
 * OVERWROTE the amount's fault: its `aria-invalid` cleared while it still held
 * the rejected figure, and the only message left on screen was the share's. A
 * subbie tabbing back got no cue that the amount still needed fixing, and
 * `commit` kept refusing without saying why.
 *
 * Nothing wrong was ever stored (commit blocks on either slot), so this is
 * about what the subbie is TOLD, not about what reaches a return.
 */
describe("two linked boxes flagged at once", () => {
  const messages = () =>
    screen.queryAllByRole("alert").map((el) => el.textContent ?? "");

  it("keeps both faults on screen on the money-backed card", async () => {
    render(<Harness card={toolsCard()} onSave={noop} onSavePair={noop} />);
    await userEvent.click(screen.getByRole("radio", { name: "Some work" }));
    const amount = screen.getByLabelText(
      "How much was for work?",
    ) as HTMLInputElement;
    const share = screen.getByLabelText(SHARE_BOX) as HTMLInputElement;

    // £25,500 against the specimen's £10,200.
    await userEvent.type(amount, "25500");
    expect(amount.getAttribute("aria-invalid")).toBe("true");

    // Now break the share too, WITHOUT clearing it: "25" becomes "250".
    await userEvent.type(share, "0");
    expect(share.getAttribute("aria-invalid")).toBe("true");

    // The regression: this used to be false, with only the share's message up.
    expect(amount.getAttribute("aria-invalid")).toBe("true");
    expect(messages()).toHaveLength(2);
    expect(messages().join(" ")).toContain("£10,200.00");
    expect(messages().join(" ")).toContain("0 and 100");
  });

  /**
   * ⚠️ THE ORDER HERE IS FORCED, and the reason is the rule below: a USABLE
   * entry rewrites its sibling, so it must clear the sibling's fault too.
   * Flagging the percentage first and then typing an UNREADABLE amount is the
   * only way to hold both at once, because an unreadable figure is the one
   * kind that rewrites nothing. Every digit of a too-big amount is usable on
   * the way up (£4, £40, £400 are all fine against £456), so typing one would
   * clear the percentage's fault before reaching the fault of its own.
   */
  it("keeps both faults on screen on the percentage-backed card", async () => {
    render(<Harness card={phoneCard()} onSave={noop} onSavePair={noop} />);
    const amount = screen.getByLabelText(AMOUNT_BOX) as HTMLInputElement;
    const percent = screen.getByLabelText(
      "What percentage was for work?",
    ) as HTMLInputElement;

    await userEvent.type(percent, "150");
    expect(percent.getAttribute("aria-invalid")).toBe("true");

    await userEvent.type(amount, "abc");
    expect(amount.getAttribute("aria-invalid")).toBe("true");

    // The regression: this used to be false, with only the amount's message up.
    expect(percent.getAttribute("aria-invalid")).toBe("true");
    expect(messages()).toHaveLength(2);
    expect(messages().join(" ")).toContain("0 and 100");
    expect(messages().join(" ")).toContain("250.50");
  });

  /**
   * ⚠️ THE HALF THAT MUST NOT OVERCORRECT. Two slots must not mean two
   * SEPARATE lifetimes: a usable entry in one box RE-DERIVES the other, so the
   * sibling's old fault is gone with the figure that caused it. Clearing only
   * its own slot would leave the amount box red over a figure it no longer
   * holds.
   */
  it("clears both once a usable share re-derives the amount", async () => {
    render(<Harness card={toolsCard()} onSave={noop} onSavePair={noop} />);
    await userEvent.click(screen.getByRole("radio", { name: "Some work" }));
    const amount = screen.getByLabelText(
      "How much was for work?",
    ) as HTMLInputElement;
    const share = screen.getByLabelText(SHARE_BOX) as HTMLInputElement;

    await userEvent.type(amount, "25500");
    expect(amount.getAttribute("aria-invalid")).toBe("true");

    // `fireEvent` per REPLACES_THE_VALUE. Typing it digit by digit would not
    // reach the case either: "25" can only become a DIFFERENT usable share by
    // passing through an unusable "250", or through a backspace to "2" that
    // re-derives and clears the amount's fault early.
    fireEvent.change(share, { target: { value: "40" } });
    expect(share.getAttribute("aria-invalid")).not.toBe("true");
    expect(amount.getAttribute("aria-invalid")).not.toBe("true");
    expect(amount.value).toBe("4080.00");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // Each box points at ITS OWN message, so tabbing back to the amount reads
  // the amount's fault rather than whichever one was written last.
  it("points each box at its own message", async () => {
    render(<Harness card={toolsCard()} onSave={noop} onSavePair={noop} />);
    await userEvent.click(screen.getByRole("radio", { name: "Some work" }));
    const amount = screen.getByLabelText(
      "How much was for work?",
    ) as HTMLInputElement;
    const share = screen.getByLabelText(SHARE_BOX) as HTMLInputElement;

    await userEvent.type(amount, "25500");
    await userEvent.type(share, "0");

    const amountMessage = document.getElementById(
      amount.getAttribute("aria-describedby") ?? "",
    );
    const shareMessage = document.getElementById(
      share.getAttribute("aria-describedby") ?? "",
    );
    expect(amountMessage?.textContent).toContain("£10,200.00");
    expect(shareMessage?.textContent).toContain("0 and 100");
  });
});

/**
 * A phone card at an arbitrary total, with a work share already stored, so a
 * test can GROW the group the way a newly parsed statement does.
 * `privateUsePercent` is what the table holds; Rich asks work use.
 */
function phoneCardAtTotal(
  totalPence: number,
  workUsePercent: number,
): ExpenseCard {
  const form = buildExpenseForm({
    proposals: [
      asProposal({
        group: {
          merchantKey: "phone",
          exampleDescription: "Vodafone",
          lines: [],
          totalPence,
        },
        outcome: {
          kind: "proposed",
          category: "phone_and_internet",
          confidence: "high",
          reason: "Phone bill.",
        },
      }),
    ],
    answers: [
      {
        questionId: questionId("confirm_batch", "phone"),
        kind: "confirm_batch",
        accepted: true,
        category: "phone_and_internet",
      },
      {
        questionId: questionId("apportionment", "phone"),
        kind: "apportionment",
        privateUsePercent: 100 - workUsePercent,
      },
    ],
    taxYear: "2025/26",
  });
  const card = form.cards.find((c) => c.id === "phone");
  if (!card) throw new Error("fixture missing the phone card");
  return card;
}

/** The materials card at an arbitrary total, with pence already stored. */
function toolsCardAtTotal(totalPence: number, workPence: number): ExpenseCard {
  const form = buildExpenseForm({
    proposals: [
      asProposal({
        group: {
          merchantKey: "screwfix",
          exampleDescription: "Screwfix",
          lines: [],
          totalPence,
        },
        outcome: {
          kind: "proposed",
          category: "tools_and_equipment",
          confidence: "high",
          reason: "Materials.",
        },
      }),
    ],
    answers: [
      {
        questionId: questionId("confirm_batch", "screwfix"),
        kind: "confirm_batch",
        accepted: true,
        category: "tools_and_equipment",
      },
      {
        questionId: questionId("group_work_amount", "screwfix"),
        kind: "group_work_amount",
        merchantKey: "screwfix",
        workPence,
      },
    ],
    taxYear: "2025/26",
  });
  const card = form.cards.find((c) => c.id === "screwfix");
  if (!card) throw new Error("fixture missing the materials card");
  return card;
}

function selectedPayment(
  merchantKey: string,
  category: LedgerRow["category"],
  lineKey: string,
): LedgerRow {
  return {
    lineKey,
    merchantKey,
    date: "2025-06-01",
    description: `PAYMENT ${lineKey}`,
    amountPence: 10_000,
    category,
    workUsePercent: category === null ? 0 : 50,
    groupWorkUsePercent: 50,
    source: "line",
    sourceFileIndex: null,
    notEditableReason: null,
  };
}

describe("linked amount after excluding a merchant payment", () => {
  it("uses only a 0–100% phone share and saves zero as no claim", async () => {
    const card = phoneCard();
    const onSave = vi.fn();
    const onSavePair = vi.fn();
    render(
      <Harness card={card} onSave={onSave} onSavePair={onSavePair} compact />,
    );
    const shareLabel = "How much of each bill is for work?";
    expect(screen.queryByRole("radio")).toBeNull();
    const share = screen.getByLabelText(shareLabel) as HTMLInputElement;
    expect(share.value).toBe("50");
    expect(onSave).not.toHaveBeenCalled();
    expect(onSavePair).not.toHaveBeenCalled();
    await userEvent.clear(share);
    await userEvent.type(share, "50");
    fireEvent.blur(share);
    expect(onSavePair).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "confirm_batch", accepted: true }),
      expect.objectContaining({
        kind: "apportionment_work_use",
        workUsePercent: 50,
      }),
    );

    await userEvent.clear(share);
    await userEvent.type(share, "100");
    fireEvent.blur(share);
    expect(onSavePair).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "confirm_batch", accepted: true }),
      expect.objectContaining({
        kind: "apportionment_work_use",
        workUsePercent: 100,
      }),
    );

    await userEvent.clear(share);
    await userEvent.type(share, "0");
    fireEvent.blur(share);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "confirm_batch", accepted: false }),
    );
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("preserves an existing phone percentage instead of the 50% default", () => {
    const percent = asWorkUsePercent(80);
    if (percent === null) throw new Error("invalid fixture percentage");
    render(
      <Harness
        card={phoneCard()}
        onSave={noop}
        onSavePair={noop}
        initialValues={
          new Map<string, CardAnswerValue>([
            ["work_use_percent", { kind: "work_use_percent", percent }],
          ])
        }
        compact
      />,
    );
    expect(
      (
        screen.getByLabelText(
          "How much of each bill is for work?",
        ) as HTMLInputElement
      ).value,
    ).toBe("80");
  });

  it("hides the compact percentage after changing a saved partial merchant to All work", async () => {
    const card = toolsCardAtTotal(20_000, 10_000);
    const onSavePair = vi.fn();
    render(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={onSavePair}
        initialValues={seededValues(card)}
        compact
      />,
    );
    expect(screen.getByLabelText(SHARE_BOX)).toBeTruthy();

    await userEvent.click(screen.getByRole("radio", { name: "All work" }));

    expect(screen.queryByLabelText(SHARE_BOX)).toBeNull();
    expect(onSavePair).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "confirm_batch", accepted: true }),
      expect.objectContaining({ kind: "group_work_amount", workPence: 20_000 }),
    );

    // The server's saved read-back still carries a full work amount.
    const correctedCard = toolsCardAtTotal(20_000, 20_000);
    cleanup();
    render(
      <Harness
        card={correctedCard}
        onSave={noop}
        onSavePair={onSavePair}
        initialValues={seededValues(correctedCard)}
        compact
      />,
    );
    expect(screen.queryByLabelText(SHARE_BOX)).toBeNull();
  });

  it("restores a saved non-shortcut share after returning to Some work", async () => {
    const card = toolsCardAtTotal(20_000, 17_544);
    const onSavePair = vi.fn();
    render(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={onSavePair}
        initialValues={seededValues(card)}
        compact
      />,
    );
    expect((screen.getByLabelText(SHARE_BOX) as HTMLInputElement).value).toBe(
      "87.72",
    );
    await userEvent.click(screen.getByRole("radio", { name: "All personal" }));
    expect(screen.queryByLabelText(SHARE_BOX)).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "Some work" }));
    expect((screen.getByLabelText(SHARE_BOX) as HTMLInputElement).value).toBe(
      "87.72",
    );
    expect(onSavePair).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "confirm_batch", accepted: true }),
      expect.objectContaining({ kind: "group_work_amount", workPence: 17_544 }),
    );
  });

  it("asks only for a merchant percentage in the compact Questions review", () => {
    const card = toolsCardAtTotal(20_000, 10_000);
    const onSavePair = vi.fn();
    const initialRows = [
      selectedPayment("screwfix", "tools_and_equipment", "a"),
      selectedPayment("screwfix", "tools_and_equipment", "b"),
    ];
    const { rerender } = render(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={onSavePair}
        initialValues={seededValues(card)}
        ledgerRows={initialRows}
        compact
      />,
    );
    expect(screen.queryByLabelText("How much was for work?")).toBeNull();
    expect(screen.getByText("How much of each bill is for work?")).toBeTruthy();
    expect(screen.queryByText(/Enter only the work part/)).toBeNull();
    expect((screen.getByLabelText(SHARE_BOX) as HTMLInputElement).value).toBe(
      "50",
    );
    expect(screen.getByText(/£100.00 of £200.00 found/)).toBeTruthy();

    rerender(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={onSavePair}
        initialValues={seededValues(card)}
        ledgerRows={[initialRows[0], selectedPayment("screwfix", null, "b")]}
        compact
      />,
    );
    expect(screen.getByText(/£50.00 of £200.00 found/)).toBeTruthy();
    expect((screen.getByLabelText(SHARE_BOX) as HTMLInputElement).value).toBe(
      "50",
    );

    fireEvent.change(screen.getByLabelText(SHARE_BOX), {
      target: { value: "75" },
    });
    fireEvent.blur(screen.getByLabelText(SHARE_BOX));
    expect(screen.getByText(/£75.00 of £200.00 found/)).toBeTruthy();
    expect(onSavePair).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "confirm_batch" }),
      expect.objectContaining({ kind: "group_work_amount", workPence: 15_000 }),
    );
  });

  it("asks only for the phone percentage and updates its counted summary", () => {
    const card = phoneCardAtTotal(20_000, 50);
    const initialRows = [
      selectedPayment("phone", "phone_and_internet", "a"),
      selectedPayment("phone", "phone_and_internet", "b"),
    ];
    const { rerender } = render(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(card)}
        ledgerRows={initialRows}
        compact
      />,
    );
    expect(screen.queryByLabelText(AMOUNT_BOX)).toBeNull();
    expect(screen.getByText(/£100.00 of £200.00 found/)).toBeTruthy();

    rerender(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(card)}
        ledgerRows={[initialRows[0], selectedPayment("phone", null, "b")]}
        compact
      />,
    );
    expect(screen.getByText(/£50.00 of £200.00 found/)).toBeTruthy();
  });

  it("keeps Some work at 50% while showing the amount counted from selected payments", () => {
    const card = toolsCardAtTotal(20_000, 10_000);
    const onSave = vi.fn();
    const onSavePair = vi.fn();
    const initialRows = [
      selectedPayment("screwfix", "tools_and_equipment", "a"),
      selectedPayment("screwfix", "tools_and_equipment", "b"),
    ];
    const { rerender } = render(
      <Harness
        card={card}
        onSave={onSave}
        onSavePair={onSavePair}
        initialValues={seededValues(card)}
        ledgerRows={initialRows}
      />,
    );
    const amount = screen.getByLabelText(
      "How much was for work?",
    ) as HTMLInputElement;
    const share = screen.getByLabelText(SHARE_BOX) as HTMLInputElement;
    expect(amount.value).toBe("100");
    expect(share.value).toBe("50");

    rerender(
      <Harness
        card={card}
        onSave={onSave}
        onSavePair={onSavePair}
        initialValues={seededValues(card)}
        ledgerRows={[initialRows[0], selectedPayment("screwfix", null, "b")]}
      />,
    );
    expect(amount.value).toBe("50.00");
    expect(share.value).toBe("50");

    fireEvent.change(amount, { target: { value: "30.00" } });
    expect(share.value).toBe("30");
    fireEvent.blur(amount);
    expect(onSavePair).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "confirm_batch" }),
      expect.objectContaining({ kind: "group_work_amount", workPence: 6_000 }),
    );
  });

  it("updates a phone merchant's linked amount when one bill is excluded", () => {
    const card = phoneCardAtTotal(20_000, 50);
    const initialRows = [
      selectedPayment("phone", "phone_and_internet", "a"),
      selectedPayment("phone", "phone_and_internet", "b"),
    ];
    const { rerender } = render(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(card)}
        ledgerRows={initialRows}
      />,
    );
    const amount = screen.getByLabelText(AMOUNT_BOX) as HTMLInputElement;
    const share = screen.getByLabelText(
      "What percentage was for work?",
    ) as HTMLInputElement;
    expect(amount.value).toBe("100.00");

    rerender(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(card)}
        ledgerRows={[initialRows[0], selectedPayment("phone", null, "b")]}
      />,
    );
    expect(amount.value).toBe("50.00");
    expect(share.value).toBe("50");

    rerender(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(card)}
        ledgerRows={[
          selectedPayment("phone", null, "a"),
          selectedPayment("phone", null, "b"),
        ]}
      />,
    );
    expect((screen.getByLabelText(AMOUNT_BOX) as HTMLInputElement).value).toBe(
      "0.00",
    );
    expect(share.value).toBe("50");
  });

  it("keeps the work share when all selected payments are unticked", () => {
    const card = toolsCardAtTotal(20_000, 10_000);
    const onSavePair = vi.fn();
    const { rerender } = render(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={onSavePair}
        initialValues={seededValues(card)}
        ledgerRows={[
          selectedPayment("screwfix", "tools_and_equipment", "a"),
          selectedPayment("screwfix", "tools_and_equipment", "b"),
        ]}
      />,
    );
    rerender(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={onSavePair}
        initialValues={seededValues(card)}
        ledgerRows={[
          selectedPayment("screwfix", null, "a"),
          selectedPayment("screwfix", null, "b"),
        ]}
      />,
    );
    const amount = screen.getByLabelText(
      "How much was for work?",
    ) as HTMLInputElement;
    const share = screen.getByLabelText(SHARE_BOX) as HTMLInputElement;
    expect(amount.value).toBe("0.00");
    expect(share.value).toBe("50");
    fireEvent.change(share, { target: { value: "40" } });
    fireEvent.blur(share);
    expect(amount.value).toBe("0.00");
    expect(onSavePair).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "confirm_batch" }),
      expect.objectContaining({ kind: "group_work_amount", workPence: 8_000 }),
    );
  });

  it("matches per-payment penny rounding in the counted amount", () => {
    const card = toolsCardAtTotal(404, 202);
    const rows = ["a", "b", "c", "d"].map((key) => ({
      ...selectedPayment("screwfix", "tools_and_equipment", key),
      amountPence: 101,
    }));
    const { rerender } = render(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(card)}
        ledgerRows={rows}
      />,
    );
    rerender(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(card)}
        ledgerRows={[rows[0], rows[1], rows[2], { ...rows[3], category: null }]}
      />,
    );
    expect(
      (screen.getByLabelText("How much was for work?") as HTMLInputElement)
        .value,
    ).toBe("1.53");
  });

  it("refreshes the amount when a different payment selection has the same total", () => {
    const card = toolsCardAtTotal(404, 202);
    const rows = [101, 101, 100, 102].map((amountPence, index) => ({
      ...selectedPayment("screwfix", "tools_and_equipment", String(index)),
      amountPence,
    }));
    const { rerender } = render(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(card)}
        ledgerRows={rows.map((row, index) =>
          index < 2 ? row : { ...row, category: null },
        )}
      />,
    );
    const amount = screen.getByLabelText(
      "How much was for work?",
    ) as HTMLInputElement;
    expect(amount.value).toBe("1.02");

    rerender(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(card)}
        ledgerRows={rows.map((row, index) =>
          index < 2 ? { ...row, category: null } : row,
        )}
      />,
    );
    expect(amount.value).toBe("1.01");
  });
});

describe("payment-by-payment merchant decisions", () => {
  it("saves a payment rescued from personal spending into travel by line", async () => {
    const form = buildExpenseForm({
      proposals: [
        asProposal({
          group: {
            merchantKey: "tesco stores 3241",
            exampleDescription: "TESCO STORES 3241",
            totalPence: 4_000,
            lines: [
              {
                date: "2025-06-01",
                description: "TESCO STORES 3241",
                moneyOutPence: 4_000,
              },
            ],
          },
          outcome: {
            kind: "personal",
            confidence: "high",
            reason: "Household shopping.",
          },
        }),
      ],
      answers: [
        {
          questionId: "personal_spend:tesco stores 3241",
          kind: "personal_spend",
          category: "travel_and_subsistence",
        },
        { questionId: "stays_away", kind: "stays_away", staysAway: true },
      ],
      taxYear: "2025/26",
    });
    const card = form.cards.find(
      (candidate) => candidate.id === "tesco stores 3241",
    );
    if (!card) throw new Error("missing recategorized Tesco card");
    const onSave = vi.fn(async () => true);
    const onSaveDispositions = vi.fn(async () => true);
    render(
      <Collapsible defaultOpen>
        <ExpenseCardView
          card={card}
          values={seededValues(card)}
          onChange={noop}
          onSave={onSave}
          onSavePair={noop}
          compact
          paymentSelection
          ownership={{ kind: "token", token: "tok" }}
          ledgerRows={[selectedPayment("tesco stores 3241", null, "tesco-1")]}
          onSaveDispositions={onSaveDispositions}
          paymentDisclosureOpen
        />
      </Collapsible>,
    );
    const payment = within(screen.getByRole("table"))
      .getAllByRole("row")[1]
      .querySelector('[role="checkbox"]');
    if (!payment) throw new Error("missing payment checkbox");
    await userEvent.click(payment);
    await waitFor(() =>
      expect(onSaveDispositions).toHaveBeenCalledWith([
        {
          lineKey: "tesco-1",
          merchantKey: "tesco stores 3241",
          category: "travel_and_subsistence",
          workUsePercent: 100,
        },
      ]),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(payment.getAttribute("aria-checked")).toBe("true");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("uses travel payment ticks instead of a merchant Yes/No choice", async () => {
    const form = buildExpenseForm({
      proposals: [
        asProposal({
          group: {
            merchantKey: "premier inn",
            exampleDescription: "Premier Inn",
            totalPence: 8_200,
            lines: [
              {
                date: "2025-05-24",
                description: "PREMIER INN BIRMINGHAM",
                moneyOutPence: 8_200,
              },
            ],
          },
          outcome: {
            kind: "proposed",
            category: "travel_and_subsistence",
            confidence: "high",
            reason: "Hotel stay.",
          },
        }),
      ],
      answers: [],
      taxYear: "2025/26",
    });
    const card = form.cards.find((candidate) => candidate.id === "premier inn");
    expect(card?.presentationCategory).toBe("accommodation");
    if (!card) return;
    const onSave = vi.fn(async () => true);
    render(
      <Collapsible>
        <ExpenseCardView
          card={card}
          values={seededValues(card)}
          onChange={noop}
          onSave={onSave}
          onSavePair={noop}
          compact
          paymentSelection
          ownership={{ kind: "token", token: "tok" }}
          ledgerRows={[selectedPayment("premier inn", null, "stay-1")]}
          onSaveDispositions={async () => true}
        />
      </Collapsible>,
    );

    expect(screen.queryByRole("radio", { name: /Yes|No/ })).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: /View 1 payment/ }),
    );
    const payment = within(screen.getByRole("table"))
      .getAllByRole("row")[1]
      .querySelector('[role="checkbox"]');
    expect(payment).toBeTruthy();
    if (!payment) return;
    expect(payment.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(payment);
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "confirm_batch",
          accepted: true,
          paymentsConfirmed: true,
          selectedLineKeys: ["stay-1"],
        }),
      ),
    );
  });
});

describe("merchant category choices", () => {
  it("shows only the merchant category dropdown on a single-merchant van card", () => {
    const form = buildExpenseForm({
      proposals: specimenProposals(),
      answers: specimenAnswers(),
      knownVehicles: [SPECIMEN_VAN],
      taxYear: "2025/26",
    });
    const card = form.cards.find(
      (item) => item.presentationCategory === "vehicle",
    );
    if (!card) throw new Error("Missing van card");
    expect(card.groups).toHaveLength(1);
    render(
      <ExpenseCardView
        card={card}
        values={seededValues(card)}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
        compact
      />,
    );
    expect(
      screen.getAllByRole("combobox", { name: /Category for/ }),
    ).toHaveLength(1);
    const merchant = screen.getByRole("region", {
      name: `${card.groups[0].exampleDescription} vehicle costs`,
    });
    expect(
      within(merchant).getByRole("combobox", { name: /Category for/ }),
    ).toBeTruthy();
  });

  it("offers one merged Travel, accommodation & food category", async () => {
    const form = buildExpenseForm({
      proposals: specimenProposals(),
      answers: [
        {
          questionId: questionId("confirm_batch", "materials"),
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
      ],
      knownVehicles: [SPECIMEN_VAN],
      taxYear: "2025/26",
    });
    const card = form.cards.find((candidate) => candidate.id === "materials");
    if (!card) throw new Error("missing materials card");
    const onSave = vi.fn(async () => true);
    render(
      <ExpenseCardView
        card={card}
        values={seededValues(card)}
        onChange={noop}
        onSave={onSave}
        onSavePair={noop}
        compact
      />,
    );

    const trigger = screen.getByRole("combobox", {
      name: "Category for Travis Perkins",
    });
    openSelect(trigger);
    expect(screen.getAllByRole("option")).toHaveLength(8);
    expect(screen.getByRole("option", { name: "Van costs" })).toBeTruthy();
    expect(
      screen.getByRole("option", { name: "Phone & internet" }),
    ).toBeTruthy();
    const travelAndFood = screen.getByRole("option", {
      name: "Travel, accommodation & food",
    });
    expect(screen.queryByRole("option", { name: "Food" })).toBeNull();
    fireEvent.pointerDown(travelAndFood);
    fireEvent.pointerUp(travelAndFood);
    fireEvent.click(travelAndFood);
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "confirm_batch",
          category: "travel_and_subsistence",
          reviewGroup: "travel_and_accommodation",
          paymentsConfirmed: false,
        }),
      ),
    );
  });

  it("carries a phone merchant's work percentage into a fixed-work category", async () => {
    const card = phoneCardAtTotal(10_000, 50);
    const onSavePair = vi.fn();
    render(
      <ExpenseCardView
        card={card}
        values={seededValues(card)}
        onChange={noop}
        onSave={noop}
        onSavePair={onSavePair}
        compact
      />,
    );
    expect(screen.queryByRole("radio")).toBeNull();
    chooseSelectOption(
      screen.getByRole("combobox", { name: "Category for Vodafone" }),
      "Materials",
    );
    expect(screen.getByRole("radio", { name: "All work" })).toBeTruthy();
    await waitFor(() => expect(onSavePair).toHaveBeenCalledTimes(1));
    expect(onSavePair.mock.calls[0][0]).toEqual(
      expect.objectContaining({ category: "materials", accepted: true }),
    );
    expect(onSavePair.mock.calls[0][1]).toEqual(
      expect.objectContaining({ kind: "group_work_amount", workPence: 5_000 }),
    );
  });

  it("lets a new phone merchant change category before giving a phone percentage", async () => {
    const onSavePair = vi.fn();
    render(
      <Harness
        card={phoneCard()}
        onSave={noop}
        onSavePair={onSavePair}
        compact
      />,
    );
    expect(screen.queryByRole("radio")).toBeNull();
    chooseSelectOption(
      screen.getByRole("combobox", { name: /Category for/ }),
      "Materials",
    );
    await userEvent.click(screen.getByRole("radio", { name: "All work" }));
    expect(onSavePair).toHaveBeenCalledWith(
      expect.objectContaining({ category: "materials", accepted: true }),
      expect.objectContaining({ kind: "group_work_amount" }),
    );
  });

  it("shows a saved Food merchant under the merged category choice", () => {
    const form = buildExpenseForm({
      proposals: [
        asProposal({
          group: {
            merchantKey: "corner shop",
            exampleDescription: "Corner Shop",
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
    if (!card) throw new Error("missing Food card");
    render(
      <ExpenseCardView
        card={card}
        values={seededValues(card)}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
        compact
      />,
    );
    const trigger = screen.getByRole("combobox", {
      name: "Category for Corner Shop",
    });
    expect(trigger.textContent).toContain("Travel, accommodation & food");
    openSelect(trigger);
    expect(screen.queryByRole("option", { name: "Food" })).toBeNull();
  });
});

/**
 * ⚠️ THE DERIVED BOX GOES STALE WHEN THE GROUP GROWS. Both texts are seeded
 * once with `useState` and `FieldRow` keys on the stable `field.id`, so a card
 * left open while another statement lands keeps showing a figure derived from
 * the OLD total. On the percentage-backed card that is the harmful direction:
 * the stored answer is the share, so the amount on screen is not what the
 * answer claims any more, and it is a MONEY figure.
 *
 * ⚠️ KEYING THE ROW ON THE TOTAL IS NOT THE FIX. That remounts the control and
 * destroys in-progress typing on every `router.refresh()`. Only the DERIVED
 * box is rewritten here, so the box holding the stored figure keeps whatever
 * the subbie is part-way through typing.
 */
describe("a group total that grows while the card is open", () => {
  it("re-derives the amount box on a percentage-backed card", () => {
    const card = phoneCardAtTotal(45_600, 70);
    const { rerender } = render(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(card)}
      />,
    );
    // 70% of £456.00.
    expect((screen.getByLabelText(AMOUNT_BOX) as HTMLInputElement).value).toBe(
      "319.20",
    );

    const grown = phoneCardAtTotal(90_000, 70);
    rerender(
      <Harness
        card={grown}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(grown)}
      />,
    );
    // The SAME stored 70%, of the £900.00 we now hold.
    expect((screen.getByLabelText(AMOUNT_BOX) as HTMLInputElement).value).toBe(
      "630.00",
    );
    expect(
      (
        screen.getByLabelText(
          "What percentage was for work?",
        ) as HTMLInputElement
      ).value,
    ).toBe("70");
  });

  it("re-derives the share box on a money-backed card", () => {
    const card = toolsCardAtTotal(20_000, 5_000);
    const { rerender } = render(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(card)}
      />,
    );
    // £50 of £200.
    expect((screen.getByLabelText(SHARE_BOX) as HTMLInputElement).value).toBe(
      "25",
    );

    const grown = toolsCardAtTotal(40_000, 5_000);
    rerender(
      <Harness
        card={grown}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(grown)}
      />,
    );
    // The SAME stored £50, now a smaller slice of £400.
    expect((screen.getByLabelText(SHARE_BOX) as HTMLInputElement).value).toBe(
      "12.5",
    );
    // ⚠️ UNTOUCHED, and not reformatted to "50.00" either: this box holds the
    // figure that is STORED, so the resync must not rewrite it at all.
    expect(
      (screen.getByLabelText("How much was for work?") as HTMLInputElement)
        .value,
    ).toBe("50");
  });

  /**
   * A total that grows but still does not reach the figure typed leaves that
   * figure unusable — and an unusable figure withdraws nothing, so the share
   * box must keep its last good value rather than being blanked by a refresh
   * the subbie never asked for.
   */
  it("leaves the share box alone when the new total still cannot express the amount", async () => {
    const card = toolsCardAtTotal(20_000, 5_000);
    const { rerender } = render(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(card)}
      />,
    );
    const amount = screen.getByLabelText(
      "How much was for work?",
    ) as HTMLInputElement;

    // £900 against £200 (`fireEvent` per REPLACES_THE_VALUE).
    fireEvent.change(amount, { target: { value: "900" } });
    expect(amount.getAttribute("aria-invalid")).toBe("true");
    // The share box kept the 25% the last usable amount implied.
    expect((screen.getByLabelText(SHARE_BOX) as HTMLInputElement).value).toBe(
      "25",
    );

    // £400 now, but £900 is still beyond it.
    const grown = toolsCardAtTotal(40_000, 5_000);
    rerender(
      <Harness
        card={grown}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(grown)}
      />,
    );

    expect((screen.getByLabelText(SHARE_BOX) as HTMLInputElement).value).toBe(
      "25",
    );
    expect(amount.getAttribute("aria-invalid")).toBe("true");
  });

  /**
   * ⚠️ THE GUARANTEE THE REMOUNT FIX WOULD HAVE BROKEN. A refresh lands while
   * the subbie is mid-figure: the box they are typing in must survive it.
   */
  it("leaves a half-typed entry in the stored box alone", async () => {
    const card = phoneCardAtTotal(45_600, 70);
    const { rerender } = render(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(card)}
      />,
    );
    const percent = screen.getByLabelText(
      "What percentage was for work?",
    ) as HTMLInputElement;
    // Clearing first is safe here: no fault is in play, and jsdom gives a
    // number input no selection for `{selectall}` to use.
    await userEvent.clear(percent);
    await userEvent.type(percent, "55");

    const grown = phoneCardAtTotal(90_000, 70);
    rerender(
      <Harness
        card={grown}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(grown)}
      />,
    );

    expect(percent.value).toBe("55");
    // And the derived box follows the figure actually on screen, not the
    // stored one: 55% of the new £900.00.
    expect((screen.getByLabelText(AMOUNT_BOX) as HTMLInputElement).value).toBe(
      "495.00",
    );
  });

  /**
   * A figure rejected against the OLD total can be perfectly good against the
   * new one, so the fault must not outlive the bound that produced it.
   */
  it("clears an over-total fault the new total makes good", async () => {
    const card = toolsCardAtTotal(20_000, 5_000);
    const { rerender } = render(
      <Harness
        card={card}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(card)}
      />,
    );
    const amount = screen.getByLabelText(
      "How much was for work?",
    ) as HTMLInputElement;

    // £300 against the £200 we had found (`fireEvent` per REPLACES_THE_VALUE).
    fireEvent.change(amount, { target: { value: "300" } });
    expect(amount.getAttribute("aria-invalid")).toBe("true");

    const grown = toolsCardAtTotal(40_000, 5_000);
    rerender(
      <Harness
        card={grown}
        onSave={noop}
        onSavePair={noop}
        initialValues={seededValues(grown)}
      />,
    );

    expect(amount.getAttribute("aria-invalid")).not.toBe("true");
    expect(screen.queryByRole("alert")).toBeNull();
    expect((screen.getByLabelText(SHARE_BOX) as HTMLInputElement).value).toBe(
      "75",
    );
  });
});

// ── Task 13: the payment disclosure is now an EDITABLE ledger ──────────────

/**
 * A materials card whose Screwfix group carries seven REAL lines — every
 * other fixture in this file builds a group with `lines: []`, which is fine
 * for the fields these tests exercise but renders no disclosure at all
 * (`GroupLedgerDisclosure`'s own invariant). Built through the real
 * `buildExpenseForm`, like every other card fixture here, so the card's own
 * `groups` come from the same place production reads them from.
 */
function screwfixCardWithLines(): ExpenseCard {
  const lines = Array.from({ length: 7 }, (_, i) => ({
    date: `2026-01-0${i + 1}`,
    description: `SCREWFIX 402 #${i + 1}`,
    moneyOutPence: 1_000 * (i + 1),
  }));
  const form = buildExpenseForm({
    proposals: [
      asProposal({
        group: {
          merchantKey: "screwfix",
          exampleDescription: "Screwfix 402",
          lines,
          totalPence: lines.reduce((sum, l) => sum + l.moneyOutPence, 0),
        },
        outcome: {
          kind: "proposed",
          category: "tools_and_equipment",
          confidence: "high",
          reason: "Materials.",
        },
      }),
    ],
    answers: [],
    taxYear: "2025/26",
  });
  const card = form.cards.find((c) => c.id === "screwfix");
  if (!card) throw new Error("fixture missing the screwfix card");
  return card;
}

/**
 * The CASE-WIDE ledger a real page would build via `buildLedger` (Task 13's
 * own doc on `ExpenseCardView.ledgerRows`) — carrying a SHELL row alongside
 * Screwfix's, so the initial-filter test below has another group's row to
 * prove it does NOT show. Both merchants are marked line-editable, mirroring
 * a case where `applyAnswers` has actually reached the disposition path for
 * each.
 */
function screwfixCaseLedgerRows(screwfix: ExpenseCard): readonly LedgerRow[] {
  const screwfixGroup = screwfix.groups[0];
  if (!screwfixGroup) throw new Error("fixture missing the screwfix group");
  const screwfixProposal = asProposal({
    group: screwfixGroup,
    outcome: {
      kind: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Materials.",
    },
  });
  const shellProposal = asProposal({
    group: {
      merchantKey: "shell",
      exampleDescription: "SHELL",
      lines: [
        { date: "2026-01-02", description: "SHELL", moneyOutPence: 2_000 },
      ],
      totalPence: 2_000,
    },
    outcome: {
      kind: "proposed",
      category: "motor_and_fuel",
      confidence: "high",
      reason: "Fuel.",
    },
  });
  const proposals = [screwfixProposal, shellProposal];
  return buildLedger(
    proposals.map((p) => p.group),
    new Map(proposals.map((p) => [p.group.merchantKey, p])),
    new Map(),
    {
      lineEditableMerchantKeys: new Set(["screwfix", "shell"]),
      groupWorkShareByMerchantKey: new Map(),
    },
  );
}

describe("ExpenseCardView payment disclosure", () => {
  it("labels Van Costs payments by merchant", () => {
    const base = toolsCard();
    const card: ExpenseCard = {
      ...base,
      id: "van-costs",
      title: "Van costs",
      presentationCategory: "vehicle",
      claimCategory: "motor_and_fuel",
      fields: [],
      groups: [
        {
          merchantKey: "shell",
          exampleDescription: "SHELL",
          totalPence: 4_200,
          lines: [
            { date: "2025-08-12", description: "SHELL", moneyOutPence: 4_200 },
          ],
        },
        {
          merchantKey: "esso",
          exampleDescription: "ESSO",
          totalPence: 5_000,
          lines: [
            { date: "2025-08-13", description: "ESSO", moneyOutPence: 5_000 },
          ],
        },
      ],
    };
    const rows: LedgerRow[] = card.groups.map((group) => ({
      lineKey: group.merchantKey,
      merchantKey: group.merchantKey,
      date: group.lines[0].date,
      description: group.exampleDescription,
      amountPence: group.totalPence,
      category: "motor_and_fuel",
      workUsePercent: 100,
      source: "suggested",
      sourceFileIndex: null,
      notEditableReason: null,
    }));
    render(
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
        ledgerRows={rows}
        ownership={{ kind: "token", token: "tok" }}
        paymentSelection
      />,
    );
    expect(
      screen.getByRole("table", { name: "Payments from SHELL" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("table", { name: "Payments from ESSO" }),
    ).toBeTruthy();
  });

  it("shows phone payments without individual selection controls", () => {
    const group = {
      merchantKey: "vodafone",
      exampleDescription: "Vodafone",
      lines: [
        {
          date: "2025-04-21",
          description: "VODAFONE APR",
          moneyOutPence: 10_000,
          sourceFileIndex: 0,
        },
        {
          date: "2025-05-21",
          description: "VODAFONE MAY",
          moneyOutPence: 10_000,
          sourceFileIndex: 1,
        },
      ],
      totalPence: 20_000,
    };
    const proposal = asProposal({
      group,
      outcome: {
        kind: "proposed",
        category: "phone_and_internet",
        confidence: "high",
        reason: "Phone bill.",
      },
    });
    const answers: Answer[] = [
      {
        questionId: questionId("confirm_batch", "vodafone"),
        kind: "confirm_batch",
        accepted: true,
        category: "phone_and_internet",
      },
      {
        questionId: questionId("apportionment", "vodafone"),
        kind: "apportionment",
        privateUsePercent: 50,
      },
    ];
    const card = buildExpenseForm({
      proposals: [proposal],
      answers,
      taxYear: "2025/26",
    }).cards.find((candidate) => candidate.id === "vodafone");
    if (!card) throw new Error("fixture missing the phone card");
    const rows = buildLedger(
      [group],
      new Map([[group.merchantKey, proposal]]),
      new Map(),
      {
        lineEditableMerchantKeys: new Set([group.merchantKey]),
        groupWorkShareByMerchantKey: new Map([[group.merchantKey, 50]]),
      },
    );
    const onSaveDispositions = vi.fn(async () => true);
    render(
      <StatementOpenerProvider
        ownership={{ kind: "session", leadId: "lead-1" }}
        batchId="batch-1"
        fileNames={["phone-apr.pdf", "phone-may.pdf"]}
      >
        <Collapsible>
          <ExpenseCardView
            card={card}
            values={seededValues(card)}
            onChange={noop}
            onSave={noop}
            onSavePair={noop}
            ledgerRows={rows}
            onSaveDispositions={onSaveDispositions}
            ownership={{ kind: "session", leadId: "lead-1" }}
            compact
            paymentSelection
          />
        </Collapsible>
      </StatementOpenerProvider>,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "View 2 payments from Vodafone" }),
    );
    const table = screen.getByRole("table");
    expect(within(table).queryAllByRole("checkbox")).toHaveLength(0);
    expect(
      within(table).getByRole("button", { name: "Open phone-apr.pdf" }),
    ).toBeTruthy();
    expect(
      within(table).getByRole("button", { name: "Open phone-may.pdf" }),
    ).toBeTruthy();
    expect(within(table).queryByText("No source")).toBeNull();
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent?.trim()),
    ).toEqual(["Date", "As printed on your statement", "Source", "Amount"]);
    expect(
      within(table).queryByRole("columnheader", { name: "Select payment" }),
    ).toBeNull();
    expect(
      within(table)
        .getAllByRole("row")
        .slice(1)
        .every((row) => within(row).getAllByRole("cell").length === 4),
    ).toBe(true);
    expect(within(table).queryByRole("combobox")).toBeNull();
    expect(onSaveDispositions).not.toHaveBeenCalled();
  });

  it("saves ordinary merchant ticks as an exact payment selection", async () => {
    const card = screwfixCardWithLines();
    const rows = screwfixCaseLedgerRows(card);
    const onSave = vi.fn(async () => true);
    render(
      <Collapsible defaultOpen>
        <ExpenseCardView
          card={card}
          values={new Map()}
          onChange={noop}
          onSave={onSave}
          onSavePair={noop}
          ledgerRows={rows}
          ownership={{ kind: "session", leadId: "lead-1" }}
          compact
          paymentSelection
          paymentDisclosureOpen
        />
      </Collapsible>,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Some work" }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ accepted: true, selectedLineKeys: [] }),
      ),
    );
    expect(
      screen
        .getByRole("radio", { name: "Some work" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    const table = screen.getByRole("table", {
      name: "Payments from Screwfix 402",
    });
    fireEvent.click(
      within(within(table).getAllByRole("row")[1]).getByRole("checkbox"),
    );
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          accepted: true,
          selectedLineKeys: [rows[0].lineKey],
        }),
      ),
    );
  });

  it("accepts more payment ticks while saving and persists their combined selection in order", async () => {
    const card = screwfixCardWithLines();
    const rows = screwfixCaseLedgerRows(card);
    let finishFirst: ((saved: boolean) => void) | undefined;
    const onSave = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockResolvedValue(true);
    render(
      <Collapsible defaultOpen>
        <ExpenseCardView
          card={card}
          values={new Map()}
          onChange={noop}
          onSave={onSave}
          onSavePair={noop}
          ledgerRows={rows}
          ownership={{ kind: "session", leadId: "lead-1" }}
          compact
          paymentSelection
          paymentDisclosureOpen
        />
      </Collapsible>,
    );
    const table = screen.getByRole("table", {
      name: "Payments from Screwfix 402",
    });
    const payments = within(table)
      .getAllByRole("checkbox")
      .filter((box) => box.getAttribute("aria-label")?.startsWith("Count "));
    expect(payments.length).toBeGreaterThan(1);
    fireEvent.click(payments[0]);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(
      within(table)
        .getByRole("checkbox", {
          name: payments[1].getAttribute("aria-label") ?? "",
        })
        .hasAttribute("data-disabled"),
    ).toBe(false);
    fireEvent.click(
      within(table).getByRole("checkbox", {
        name: payments[1].getAttribute("aria-label") ?? "",
      }),
    );
    expect(
      within(table)
        .getByRole("checkbox", {
          name: payments[1].getAttribute("aria-label") ?? "",
        })
        .getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(
      within(table).getByRole("checkbox", {
        name: payments[2].getAttribute("aria-label") ?? "",
      }),
    );
    expect(onSave).toHaveBeenCalledTimes(1);
    await act(async () => {
      finishFirst?.(true);
    });
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave.mock.calls[1][0]).toMatchObject({
      accepted: true,
      selectedLineKeys: rows.slice(0, 3).map((row) => row.lineKey),
    });
  });

  it("restores the last saved merchant selection when a queued save fails", async () => {
    const card = screwfixCardWithLines();
    const rows = screwfixCaseLedgerRows(card);
    let finishFirst: ((saved: boolean) => void) | undefined;
    const onSave = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockResolvedValue(false);
    render(
      <Collapsible defaultOpen>
        <ExpenseCardView
          card={card}
          values={new Map()}
          onChange={noop}
          onSave={onSave}
          onSavePair={noop}
          ledgerRows={rows}
          ownership={{ kind: "session", leadId: "lead-1" }}
          compact
          paymentSelection
          paymentDisclosureOpen
        />
      </Collapsible>,
    );
    const table = screen.getByRole("table", {
      name: "Payments from Screwfix 402",
    });
    const payments = within(table)
      .getAllByRole("checkbox")
      .filter((box) => box.getAttribute("aria-label")?.startsWith("Count "));
    fireEvent.click(payments[0]);
    fireEvent.click(
      within(table).getByRole("checkbox", {
        name: payments[1].getAttribute("aria-label") ?? "",
      }),
    );
    await act(async () => {
      finishFirst?.(true);
    });
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        within(table)
          .getByRole("checkbox", {
            name: payments[0].getAttribute("aria-label") ?? "",
          })
          .getAttribute("aria-checked"),
      ).toBe("true"),
    );
    expect(
      within(table)
        .getByRole("checkbox", {
          name: payments[1].getAttribute("aria-label") ?? "",
        })
        .getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("keeps the Workwear header checkbox visible in All work and Some work", async () => {
    const group = {
      merchantKey: "arco",
      exampleDescription: "ARCO",
      lines: [
        { date: "2025-08-12", description: "ARCO BOOTS", moneyOutPence: 4_200 },
        {
          date: "2025-08-13",
          description: "ARCO GLOVES",
          moneyOutPence: 3_000,
        },
      ],
      totalPence: 7_200,
    };
    const proposal = asProposal({
      group,
      outcome: {
        kind: "proposed",
        category: "protective_clothing",
        confidence: "high",
        reason: "Workwear.",
      },
    });
    const card = buildExpenseForm({
      proposals: [proposal],
      answers: [
        {
          questionId: "confirm_batch:arco",
          kind: "confirm_batch",
          accepted: true,
          category: "protective_clothing",
        },
      ],
      taxYear: "2025/26",
    }).cards.find((candidate) => candidate.id === "arco");
    if (!card) throw new Error("fixture missing Workwear card");
    const rows = buildLedger(
      [group],
      new Map([[group.merchantKey, proposal]]),
      new Map(),
      {
        lineEditableMerchantKeys: new Set([group.merchantKey]),
        groupWorkShareByMerchantKey: new Map(),
      },
    );
    const onSave = vi.fn(async (_draft: AnswerDraft) => true);
    render(
      <Collapsible defaultOpen>
        <ExpenseCardView
          card={card}
          values={seededValues(card)}
          onChange={noop}
          onSave={onSave}
          onSavePair={noop}
          ledgerRows={rows}
          ownership={{ kind: "session", leadId: "lead-1" }}
          compact
          paymentSelection
          paymentDisclosureOpen
        />
      </Collapsible>,
    );
    const table = screen.getByRole("table", { name: "Payments from ARCO" });
    expect(
      within(table).getByRole("checkbox", { name: "Deselect all payments" }),
    ).toBeTruthy();
    fireEvent.click(
      within(table).getByRole("checkbox", { name: /Count ARCO BOOTS/ }),
    );
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          accepted: true,
          selectedLineKeys: [
            rows.find((row) => row.description === "ARCO GLOVES")?.lineKey,
          ],
        }),
      ),
    );
    expect(
      within(table).getByRole("checkbox", { name: "Select all payments" }),
    ).toBeTruthy();

    fireEvent.click(
      within(table).getByRole("checkbox", { name: "Select all payments" }),
    );
    await waitFor(() =>
      expect(
        screen
          .getByRole("radio", { name: "All work" })
          .getAttribute("aria-checked"),
      ).toBe("true"),
    );
    fireEvent.click(
      within(table).getByRole("checkbox", { name: "Deselect all payments" }),
    );
    await waitFor(() =>
      expect(
        screen
          .getByRole("radio", { name: "All personal" })
          .getAttribute("aria-checked"),
      ).toBe("true"),
    );
    expect(onSave.mock.calls.at(-1)?.[0]).toMatchObject({
      accepted: false,
      selectedLineKeys: [],
    });

    fireEvent.click(
      within(table).getByRole("checkbox", { name: /Count ARCO BOOTS/ }),
    );
    await waitFor(() =>
      expect(
        screen
          .getByRole("radio", { name: "Some work" })
          .getAttribute("aria-checked"),
      ).toBe("true"),
    );
    fireEvent.click(
      within(table).getByRole("checkbox", { name: /Count ARCO GLOVES/ }),
    );
    await waitFor(() =>
      expect(
        screen
          .getByRole("radio", { name: "All work" })
          .getAttribute("aria-checked"),
      ).toBe("true"),
    );
    expect(onSave.mock.calls.at(-1)?.[0]).toMatchObject({
      accepted: true,
      selectedLineKeys: expect.arrayContaining(rows.map((row) => row.lineKey)),
    });

    fireEvent.click(
      within(table).getByRole("checkbox", { name: /Count ARCO BOOTS/ }),
    );
    await waitFor(() =>
      expect(
        screen
          .getByRole("radio", { name: "Some work" })
          .getAttribute("aria-checked"),
      ).toBe("true"),
    );
    fireEvent.click(
      within(table).getByRole("checkbox", { name: /Count ARCO GLOVES/ }),
    );
    await waitFor(() =>
      expect(
        screen
          .getByRole("radio", { name: "All personal" })
          .getAttribute("aria-checked"),
      ).toBe("true"),
    );
    expect(onSave.mock.calls.at(-1)?.[0]).toMatchObject({
      accepted: false,
      selectedLineKeys: [],
    });
  });

  it("opens an EDITABLE ledger, not a read-only list", () => {
    const card = screwfixCardWithLines();
    render(
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
        ledgerRows={screwfixCaseLedgerRows(card)}
        ownership={{ kind: "session", leadId: "lead-1" }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /see the 7 payments/i }),
    );
    // The read-only list (`GroupLines`) had no per-row control at all. One
    // editable control per row is the fix. Counted on the category picker
    // itself since the "Change this" button that used to reveal it was
    // removed (22 Sep 2026): the controls are now always on the row.
    expect(
      screen.getAllByRole("combobox", { name: /^Select category for / }),
    ).toHaveLength(7);
  });

  it("passes the card's own merchantKey as the initial filter", () => {
    const card = screwfixCardWithLines();
    render(
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
        ledgerRows={screwfixCaseLedgerRows(card)}
        ownership={{ kind: "session", leadId: "lead-1" }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /see the 7 payments/i }),
    );
    // The case's ledger carries SHELL's row too; opening Screwfix's
    // disclosure must not show it.
    expect(screen.getAllByTestId("ledger-row")).toHaveLength(7);
    expect(screen.queryByText("SHELL")).toBeNull();
  });

  it("keeps the trigger's accessible name naming the merchant", () => {
    const card = screwfixCardWithLines();
    render(
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
        ledgerRows={screwfixCaseLedgerRows(card)}
      />,
    );
    // `GroupLines` needed this: the visible text is merchant-agnostic, which
    // is fine with one trigger on screen and ambiguous on a page of them,
    // where a screen-reader user listing buttons otherwise cannot tell them
    // apart.
    expect(
      screen.getByRole("button", {
        name: /see the 7 payments from screwfix 402/i,
      }),
    ).toBeTruthy();
  });
});

/**
 * A rescued group's card, WITH payment lines so its ledger disclosure renders.
 *
 * Same shape as the `askedBelow` fixture above (a `personal` proposal the
 * customer rescued into `phone_and_internet`, leaving an `apportionment:<key>`
 * question no field on this card can answer), built through the real
 * `buildExpenseForm` so the flag cannot be hand-stamped into agreement with
 * the assertion.
 */
function rescuedCardWithLines(): ExpenseCard {
  const form = buildExpenseForm({
    proposals: [
      asProposal({
        group: {
          merchantKey: "ee",
          exampleDescription: "EE",
          lines: [
            { date: "2026-01-04", description: "EE", moneyOutPence: 30_000 },
            { date: "2026-02-04", description: "EE", moneyOutPence: 30_000 },
          ],
          totalPence: 60_000,
        },
        outcome: {
          kind: "personal",
          confidence: "high",
          reason: "Looks like a household bill.",
        },
      }),
    ],
    answers: [
      {
        questionId: "personal_spend:ee",
        kind: "personal_spend",
        category: "phone_and_internet",
      },
    ],
    taxYear: "2025/26",
  });
  const card = form.cards.find((c) => c.id === "ee");
  if (!card) throw new Error("fixture missing the rescued card");
  return card;
}

/**
 * The case ledger for one group with NOTHING line-editable — exactly what
 * `applyAnswers` produces for a group whose claim is still decided as a whole
 * (`lineEditableMerchantKeys` is filled only where its guards fall through),
 * which `notEditableReasonFor` turns into `decided_as_a_whole`.
 */
function groupDecidedLedgerRows(card: ExpenseCard): readonly LedgerRow[] {
  const group = card.groups[0];
  if (!group) throw new Error("fixture missing the group");
  const proposal = asProposal({
    group,
    outcome: {
      kind: "personal",
      confidence: "high",
      reason: "Looks like a household bill.",
    },
  });
  return buildLedger(
    [group],
    new Map([[group.merchantKey, proposal]]),
    new Map(),
    {
      lineEditableMerchantKeys: new Set<string>(),
      groupWorkShareByMerchantKey: new Map(),
    },
  );
}

/**
 * ⛔ THE POINTER MUST NOT BE DEAD. A `decided_as_a_whole` row tells the subbie
 * to change their answer about the merchant instead, and offers a control that
 * scrolls to and focuses the owning card's first question.
 *
 * ⚠️ THE REAL GATE IS "does this card render a focusable field?", NOT
 * `askedBelow`. The two sets overlap but are not equal: `askedBelow` is
 * `.some()` over the card's outstanding question ids, so it goes true the
 * moment ANY one of them has no field here, even when the card also carries
 * an answerable field for a DIFFERENT outstanding question. `rescuedCardWithLines`
 * below is exactly that counter-example: `askedBelow` is `true` (its
 * apportionment question has no field on this card) while it still renders one
 * visible `personal_category` control, so the pointer DOES resolve to
 * something real there. A genuinely dead pointer needs a card with ZERO
 * visible fields, which `cashWithdrawalCard` (defined near the top of this
 * file) provides.
 */
describe("the ledger's go-to-that-question pointer", () => {
  it("keeps a rescued phone merchant's category control while its payments are read only", () => {
    const card = rescuedCardWithLines();
    const rows = groupDecidedLedgerRows(card);
    // Both premises asserted: `askedBelow` is true (proving this is the
    // narrower-than-`askedBelow` case, not merely a card with no outstanding
    // question at all) AND the card renders a real field the pointer can
    // resolve to, which is what makes suppressing it here a bug rather than
    // the intended refusal.
    expect(card.askedBelow).toBe(true);
    expect(card.fields.some((field) => field.id === "personal_category")).toBe(
      true,
    );
    expect(
      rows.every((row) => row.notEditableReason === "decided_as_a_whole"),
    ).toBe(true);

    render(
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
        ledgerRows={rows}
        ownership={{ kind: "session", leadId: "lead-1" }}
      />,
    );
    expect(screen.getByText("Was any of this for work?")).toBeTruthy();
    expect(
      screen.getByRole("table", { name: "Payments from EE" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("link", { name: "Go to that question" }),
    ).toBeNull();
  });

  it("links a cash payment back to its card's category and amount control", () => {
    const card = cashWithdrawalCard();
    const rows = groupDecidedLedgerRows(card);
    expect(card.askedBelow).toBe(false);
    expect(card.fields.length).toBe(1);
    expect(
      rows.every((row) => row.notEditableReason === "decided_as_a_whole"),
    ).toBe(true);

    render(
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
        ledgerRows={rows}
        ownership={{ kind: "session", leadId: "lead-1" }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /see the 1 payment/i }));
    expect(screen.getAllByTestId("ledger-row-not-editable").length).toBe(1);
    expect(
      screen
        .getByRole("link", { name: "Go to that question" })
        .getAttribute("href"),
    ).toBe(`#${card.id}`);
  });

  it("still offers it where the card DOES carry the question", () => {
    // The other direction, so blanket suppression is caught too. Screwfix's
    // card carries its own `business_use` field, so `askedBelow` is false and
    // the pointer resolves to a real control.
    const card = screwfixCardWithLines();
    const rows = groupDecidedLedgerRows(card);
    expect(card.askedBelow).toBe(false);

    render(
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
        ledgerRows={rows}
        ownership={{ kind: "session", leadId: "lead-1" }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /see the 7 payments/i }),
    );
    const pointers = screen.getAllByRole("link", {
      name: "Go to that question",
    });
    expect(pointers.length).toBe(7);
    // It points at THIS card, not at the row's merchant key — the two differ
    // on a vehicle-aggregated card, which is where the pointer was dead.
    expect(pointers[0].getAttribute("href")).toBe(`#${card.id}`);
  });

  /**
   * ⛔ THE DOM CONTRACTS THE POINTER RIDES ON, ASSERTED WHERE THEY ARE WRITTEN.
   * `id={card.id}` is what makes the `href="#<id>"` above navigate, and
   * `[data-slot="field"]` inside the card is what the focus walk queries.
   * Neither had a test in this component's own suite: deleting the `id`
   * attribute left the whole branch green, because the only focus test uses a
   * hand-built stand-in card rather than this component.
   */
  it("carries the real DOM id and a field slot the pointer can resolve", () => {
    const card = screwfixCardWithLines();
    render(
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
      />,
    );
    const root = document.querySelector<HTMLElement>(
      '[data-slot="expense-card"]',
    );
    expect(root).toBeTruthy();
    // A real `id`, not only the `data-card-id` marker: a fragment link
    // resolves against `id` and nothing else.
    expect(root?.id).toBe(card.id);
    expect(root?.getAttribute("data-card-id")).toBe(card.id);
    // And the walk's target exists inside it, with something focusable in it.
    const field = root?.querySelector<HTMLElement>('[data-slot="field"]');
    expect(field).toBeTruthy();
    expect(
      field?.querySelector(
        ':is(input, select, button, [role="radio"], [role="combobox"])',
      ),
    ).toBeTruthy();
  });
});

it("selects Some work immediately while its save is still pending and restores it on failure", async () => {
  const card = screwfixCardWithLines();
  let finish: ((ok: boolean) => void) | undefined;
  const onSave = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
  );
  const openPayments = vi.fn();
  const onChange = vi.fn();
  render(
    <Collapsible defaultOpen>
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={onChange}
        onSave={onSave}
        onSavePair={noop}
        ledgerRows={screwfixCaseLedgerRows(card)}
        ownership={{ kind: "token", token: "tok" }}
        compact
        paymentSelection
        onRequestOpenPayments={openPayments}
      />
    </Collapsible>,
  );
  fireEvent.click(screen.getByRole("radio", { name: "Some work" }));
  expect(
    screen
      .getByRole("radio", { name: "Some work" })
      .getAttribute("aria-checked"),
  ).toBe("true");
  expect(openPayments).toHaveBeenCalledOnce();
  // Local optimistic state must not dirty the parent form before a save.
  expect(onChange).not.toHaveBeenCalled();
  await act(async () => {
    finish?.(false);
  });
  expect(
    screen
      .getByRole("radio", { name: "Some work" })
      .getAttribute("aria-checked"),
  ).toBe("false");
});

// Count the merchant's full source list, not a narrowed/selected payment list.
it.each([false, true])(
  "offers only All work and All personal for one payment (compact: %s)",
  async (compact) => {
    const original = screwfixCardWithLines();
    const group = {
      ...original.groups[0],
      lines: original.groups[0].lines.slice(0, 1),
    };
    const card = { ...original, groups: [group] };
    const onSave = vi.fn(async () => true);
    render(
      <Collapsible defaultOpen>
        <ExpenseCardView
          card={card}
          values={new Map()}
          onChange={noop}
          onSave={onSave}
          onSavePair={noop}
          compact={compact}
          ledgerRows={screwfixCaseLedgerRows(card)}
        />
      </Collapsible>,
    );
    expect(screen.queryByRole("radio", { name: "Some work" })).toBeNull();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    await userEvent.click(screen.getByRole("radio", { name: "All work" }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ accepted: true }),
    );
    await userEvent.click(screen.getByRole("radio", { name: "All personal" }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ accepted: false }),
    );
  },
);

it("keeps Some work available for multiple payments", () => {
  const card = screwfixCardWithLines();
  render(
    <Collapsible defaultOpen>
      <ExpenseCardView
        card={card}
        values={new Map()}
        onChange={noop}
        onSave={noop}
        onSavePair={noop}
        compact
        ledgerRows={screwfixCaseLedgerRows(card)}
      />
    </Collapsible>,
  );
  expect(screen.getByRole("radio", { name: "Some work" })).toBeTruthy();
});
