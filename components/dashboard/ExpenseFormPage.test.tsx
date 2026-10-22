// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render as renderComponent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RevisionProvider } from "@/components/return-revisions/RevisionContext";
import { buildLedger } from "@/lib/dispositions/ledger";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import { splitByScope } from "@/lib/expense-form/answer-scope";
import { buildExpenseForm } from "@/lib/expense-form/build";
import { FORM_COPY } from "@/lib/expense-form/copy";
import { lineKeys, scopeDigest } from "@/lib/expense-form/scope";
import {
  SPECIMEN_VAN,
  specimenAnswers,
  specimenProposals,
} from "@/lib/expense-form/specimen-fixture";
import type { Answer, AnswerDraft } from "@/lib/live-questions/types";
import { chooseSelectOption } from "@/test/select-option";
import { ExpenseFormPage, statementSweepCards } from "./ExpenseFormPage";
import {
  ConfirmAnswersButton,
  QuestionsFormNavigation,
} from "./QuestionsFormNavigation";

// LiveQuestionsFlow's own pattern: there is no router in jsdom, so a spy
// stands in for the App Router's re-derivation.
const refresh = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }) }));

// This repo's vitest config does not enable `globals`, so testing-library's
// auto-cleanup never registers on its own — matches QuestionRunner.test.tsx.
/** Detail fixtures explicitly open the sections they inspect. */
function render(...args: Parameters<typeof renderComponent>) {
  const result = renderComponent(...args);
  for (const group of result.container.querySelectorAll(
    '[data-slot="category-group"]',
  )) {
    const trigger = group.querySelector<HTMLElement>(
      '[data-slot="collapsible-trigger"]',
    );
    const label = trigger?.getAttribute("aria-label") ?? "";
    if (
      trigger?.getAttribute("aria-expanded") === "false" &&
      (label.includes(FORM_COPY.needsAnswerBadge) ||
        label.includes("counted of"))
    )
      fireEvent.click(trigger);
  }
  for (const trigger of screen.queryAllByRole("button", {
    name: "Toggle Anything else?",
  }))
    fireEvent.click(trigger);
  return result;
}

afterEach(() => {
  cleanup();
  refresh.mockClear();
  push.mockClear();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () => new Response(JSON.stringify({ ok: true }), { status: 201 }),
    ),
  );
});

/**
 * Rich's specimen, built through the REAL `buildExpenseForm` — never a
 * hand-written `ExpenseForm` literal — so this test cannot drift from the
 * actual shape the library produces. Same fixture as the golden-master test:
 * materials confirmed in full (£10,200.00), phone confirmed at 70%
 * (£319.20), the van HELD at a possible £1,488 despite its percentage being
 * answered, and Arco/the accountant held with no possible figure at all.
 */
function form() {
  return buildExpenseForm({
    proposals: specimenProposals(),
    answers: specimenAnswers(),
    knownVehicles: [SPECIMEN_VAN],
    taxYear: "2025/26",
    isSpecimen: true,
  });
}

/**
 * Open a category group, the way a subbie would.
 *
 * ⚠️ NEEDED BY EVERY FIXTURE WHOSE CARDS ARE ALREADY ANSWERED.
 * `CategoryCardGroup` seeds itself open only while something in the category
 * still needs an answer, and Base UI's `Collapsible.Panel` does not mount a
 * closed panel at all — so a `ready_for_draft` card's fields are genuinely
 * absent from the DOM until its trigger is clicked. Idempotent: a group that
 * is already open is left alone, so a test can call this without asserting
 * anything about the (separately tested) default.
 */
/**
 * Move to the step a category now lives on.
 *
 * ⚠️ SCOPED TO THE NAV, because the step's own title appears twice on screen
 * once it is active: on the panel button and on the category's collapsible
 * trigger. An unscoped role query matches both and throws.
 */
/**
 * A category's own collapsible trigger, excluding the navigation panel's
 * button of the same name. Does NOT navigate: callers that need the step
 * active call `goToStep` first.
 */
function categoryTrigger(title: RegExp): HTMLElement {
  const nav = screen.queryByRole("navigation", { name: "Your questions" });
  const found = screen
    .getAllByRole("button", { name: title })
    .find((el) => !nav?.contains(el));
  if (!found) throw new Error(`no category trigger for ${title}`);
  return found;
}

async function goToStep(title: RegExp) {
  // ⚠️ ABSENT ON A ONE-CATEGORY FORM, deliberately: `QuestionSteps` renders no
  // panel and no back/next when there is only one step, since both would be
  // controls that go nowhere. Many fixtures below are exactly that shape, so
  // a missing nav is "already there" rather than a failure.
  const nav = screen.queryByRole("navigation", { name: "Your questions" });
  if (!nav) return;
  await userEvent.click(within(nav).getByRole("button", { name: title }));
}

async function openCategory(title: RegExp) {
  // ⚠️ NAVIGATE FIRST (22 Sep 2026). Categories are steps now, and an
  // inactive step is `hidden`, so its trigger is out of the accessibility
  // tree entirely and `getByRole` cannot see it.
  await goToStep(title);
  const nav = screen.queryByRole("navigation", { name: "Your questions" });
  const trigger = screen
    .getAllByRole("button", { name: title })
    .find((el) => !nav?.contains(el));
  if (!trigger) throw new Error(`no category trigger for ${title}`);
  if (!trigger.hasAttribute("data-panel-open")) {
    await userEvent.click(trigger);
  }
  // ⚠️ VERIFIED, NOT ASSUMED. Most call sites below follow this with an
  // ABSENCE assertion ("the amount box is not shown yet"), which a helper that
  // silently failed to open anything would satisfy every time. One line here
  // forecloses that whole class of vacuous pass.
  expect(trigger.hasAttribute("data-panel-open")).toBe(true);
}

/**
 * Two builders' merchants that both title as "Tools & materials" —
 * `presentationCategoryFor` maps "materials" and "tools_and_equipment" onto
 * the same presentation category. Rich's specimen holds no two same-category
 * groups, so this is a small hand-built pair (the same fixture shape
 * `CategoryCardGroup.test.tsx` uses) rather than a slice of it.
 *
 * At module scope because two unrelated describe blocks need it: the
 * all-answered qualifier test wants a form where EVERY category collapses,
 * which the specimen cannot give.
 */
function twoMaterialsProposals(): readonly Proposal[] {
  return [
    asProposal({
      group: {
        merchantKey: "travis-perkins",
        exampleDescription: "TRAVIS PERKINS",
        lines: [
          {
            date: "2026-01-05",
            description: "TRAVIS PERKINS",
            moneyOutPence: 50_000,
          },
        ],
        totalPence: 50_000,
      },
      outcome: {
        kind: "proposed",
        category: "materials",
        confidence: "high",
        reason: "Builders' merchant.",
      },
    }),
    asProposal({
      group: {
        merchantKey: "screwfix",
        exampleDescription: "SCREWFIX",
        lines: [
          {
            date: "2026-01-12",
            description: "SCREWFIX",
            moneyOutPence: 12_000,
          },
        ],
        totalPence: 12_000,
      },
      outcome: {
        kind: "proposed",
        category: "tools_and_equipment",
        confidence: "high",
        reason: "Tool supplier.",
      },
    }),
  ];
}

// NB: this repo has no `@testing-library/jest-dom`, so assertions use plain
// `.toBeTruthy()` (getBy* throws otherwise, so this just documents intent)
// and `.toBeNull()` for a queryBy* that must find nothing — see
// NextStepsPanel.test.tsx / OnlineHandover.test.tsx for the same convention.
describe("ExpenseFormPage", () => {
  it("shows Anything else as one disclosure without a nested expense card", () => {
    const { container } = render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        presentation="review"
        form={buildExpenseForm({
          proposals: [],
          answers: [],
          taxYear: "2025/26",
        })}
      />,
    );
    const section = container.querySelector("#manual-costs");
    expect(
      section?.querySelectorAll('[data-slot="expense-card"]'),
    ).toHaveLength(0);
    expect(
      within(section as HTMLElement).getByText("What was it?"),
    ).toBeTruthy();
    expect(
      within(section as HTMLElement).queryAllByText("Anything else?"),
    ).toHaveLength(1);
  });

  it("intercepts the journey Form link and focuses an unfinished answer", async () => {
    const proposals = twoMaterialsProposals();
    const blocked = vi.fn();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(
      <QuestionsFormNavigation formHref="/upload/tok/return">
        <a
          href="/upload/tok/return"
          onClick={(event) => {
            blocked(event.defaultPrevented);
            event.preventDefault();
          }}
        >
          Form
        </a>
        <ExpenseFormPage
          ownership={{ kind: "token", token: "tok" }}
          presentation="review"
          form={buildExpenseForm({
            proposals,
            answers: [],
            taxYear: "2025/26",
          })}
          nextStepHref="/upload/tok/return"
        />
      </QuestionsFormNavigation>,
    );
    await userEvent.click(screen.getByRole("link", { name: "Form" }));
    expect(blocked).toHaveBeenCalledWith(true);
    expect(push).not.toHaveBeenCalled();
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    const invalid = document.getElementById(
      "validation-travis-perkins-business_use",
    );
    await waitFor(() =>
      expect(invalid?.contains(document.activeElement)).toBe(true),
    );
    expect(screen.getByRole("alert").textContent).toContain("TRAVIS PERKINS");
    vi.restoreAllMocks();
  });
  it("places work choices above Payments, expanded guidance before its table, and Category below", async () => {
    const proposals = twoMaterialsProposals();
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        presentation="review"
        form={buildExpenseForm({ proposals, answers: [], taxYear: "2025/26" })}
        ledgerRows={buildLedger(
          proposals.map((proposal) => proposal.group),
          new Map(
            proposals.map((proposal) => [proposal.group.merchantKey, proposal]),
          ),
          new Map(),
        )}
      />,
    );
    const payments = screen.getByRole("button", {
      name: /View 1 payment from TRAVIS PERKINS/,
    });
    const category = screen.getByRole("combobox", {
      name: "Category for TRAVIS PERKINS",
    });
    const workChoice = within(
      payments.closest('[data-slot="expense-card"]') as HTMLElement,
    ).getByRole("radio", { name: "All work" });
    expect(
      workChoice.compareDocumentPosition(payments) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      payments.compareDocumentPosition(category) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.queryByText("Tick each payment that was wholly for work."),
    ).toBeNull();
    await userEvent.click(payments);
    const guidance = screen.getByText(
      "Tick each payment that was wholly for work.",
    );
    const panel = guidance.closest('[data-slot="collapsible-content"]');
    expect(panel?.classList.contains("border-t")).toBe(true);
    expect(panel?.contains(payments)).toBe(false);
    expect(
      payments.compareDocumentPosition(guidance) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const table = panel?.querySelector("table");
    expect(table).toBeTruthy();
    expect(
      guidance.compareDocumentPosition(table as Node) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
  it("automatically applies the default phone share to all bills and keeps it editable", async () => {
    const proposals = specimenProposals().filter(
      (proposal) => proposal.group.merchantKey === "phone",
    );
    const build = (answers: readonly Answer[]) =>
      buildExpenseForm({
        proposals,
        answers,
        taxYear: "2025/26",
      });
    const initial = build([]);
    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={initial}
        presentation="review"
      />,
    );
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const body = JSON.parse(
      String(vi.mocked(fetch).mock.calls[0][1]?.body),
    ) as {
      ownership: unknown;
      answers: AnswerDraft[];
    };
    expect(body.ownership).toEqual({ kind: "token", token: "tok" });
    expect(body.answers).toEqual([
      expect.objectContaining({
        questionId: "confirm_batch:phone",
        kind: "confirm_batch",
        accepted: true,
        category: "phone_and_internet",
      }),
      {
        questionId: "apportionment:phone",
        kind: "apportionment_work_use",
        merchantKey: "phone",
        workUsePercent: 50,
      },
    ]);
    // Rebuild through the actual claim engine using the submitted pair.
    // The answers API stores private use, converting the submitted work share.
    const storedAnswers = (drafts: readonly AnswerDraft[]): Answer[] =>
      drafts.map((draft) => {
        if (draft.kind === "apportionment_work_use")
          return {
            questionId: draft.questionId,
            kind: "apportionment",
            privateUsePercent: 100 - draft.workUsePercent,
          };
        if (draft.kind === "confirm_batch" || draft.kind === "confirm_group")
          return draft;
        throw new Error("unexpected phone answer");
      });
    const savedAnswers = storedAnswers(body.answers);
    const saved = build(savedAnswers);
    expect(saved.draftTotalPence).toBe(22_800);
    rerender(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={saved}
        presentation="review"
      />,
    );
    const phone = document.getElementById("review-phone_and_internet");
    expect(phone?.textContent).toContain("£228.00 counted");
    expect(fetch).toHaveBeenCalledTimes(1);
    const input = screen.getByRole("spinbutton", {
      name: "How much of each bill is for work?",
    });
    await userEvent.clear(input);
    await userEvent.type(input, "75");
    await userEvent.tab();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    const edited = JSON.parse(
      String(vi.mocked(fetch).mock.calls[1][1]?.body),
    ) as {
      answers: AnswerDraft[];
    };
    expect(edited.answers[1]).toEqual(
      expect.objectContaining({ workUsePercent: 75 }),
    );
    expect(build(storedAnswers(edited.answers)).draftTotalPence).toBe(34_200);
  });

  it.each([0, 80])(
    "preserves a saved %i%% phone share without applying the default",
    (workUsePercent) => {
      const proposals = specimenProposals().filter(
        (proposal) => proposal.group.merchantKey === "phone",
      );
      const saved = buildExpenseForm({
        proposals,
        answers: [
          {
            questionId: "confirm_batch:phone",
            kind: "confirm_batch",
            accepted: workUsePercent > 0,
            category: "phone_and_internet",
          },
          {
            questionId: "apportionment:phone",
            kind: "apportionment",
            privateUsePercent: 100 - workUsePercent,
          },
        ],
        taxYear: "2025/26",
      });
      render(
        <ExpenseFormPage
          ownership={{ kind: "token", token: "tok" }}
          form={saved}
          presentation="review"
        />,
      );
      expect(
        (
          screen.getByRole("spinbutton", {
            name: "How much of each bill is for work?",
          }) as HTMLInputElement
        ).value,
      ).toBe(String(workUsePercent));
      expect(fetch).not.toHaveBeenCalled();
      expect(saved.draftTotalPence).toBe(
        Math.round((45_600 * workUsePercent) / 100),
      );
    },
  );

  it("reports a failed automatic phone save without claiming it or retrying in a loop", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("{}", { status: 500 }));
    const initial = buildExpenseForm({
      proposals: specimenProposals().filter(
        (proposal) => proposal.group.merchantKey === "phone",
      ),
      answers: [],
      taxYear: "2025/26",
    });
    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={initial}
        presentation="review"
      />,
    );
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "We couldn't save that answer",
      ),
    );
    rerender(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={{ ...initial }}
        presentation="review"
      />,
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    expect(
      document.getElementById("review-phone_and_internet")?.textContent,
    ).toContain("£0.00 counted");
  });

  it("sorts excluded merchants automatically and lets the customer change their categories", async () => {
    const proposals: Proposal[] = [
      asProposal({
        group: {
          merchantKey: "personal-shop",
          exampleDescription: "Personal Shop",
          lines: [
            {
              date: "2025-08-12",
              description: "Personal Shop",
              moneyOutPence: 4_000,
            },
          ],
          totalPence: 4_000,
        },
        outcome: {
          kind: "personal",
          confidence: "high",
          reason: "Personal shopping.",
        },
      }),
      asProposal({
        group: {
          merchantKey: "unknown-shop",
          exampleDescription: "Unknown Shop",
          lines: [
            {
              date: "2025-08-12",
              description: "Unknown Shop",
              moneyOutPence: 3_000,
            },
          ],
          totalPence: 3_000,
        },
        outcome: { kind: "unplaceable", reason: "Unknown merchant." },
      }),
      asProposal({
        group: {
          merchantKey: "cash",
          exampleDescription: "ATM cash withdrawal",
          lines: [
            {
              date: "2025-08-12",
              description: "ATM cash withdrawal",
              moneyOutPence: 2_000,
            },
          ],
          totalPence: 2_000,
        },
        outcome: { kind: "unplaceable", reason: "Cash withdrawal." },
      }),
    ];
    const build = (answers: readonly Answer[]) =>
      buildExpenseForm({ proposals, answers, taxYear: "2025/26" });
    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={build([])}
        presentation="review"
        nextStepHref="/upload/tok/return"
      />,
    );
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    const answers = vi
      .mocked(fetch)
      .mock.calls.map(
        ([, options]) => JSON.parse(String(options?.body)).answer as Answer,
      );
    expect(answers).toEqual(
      expect.arrayContaining([
        {
          questionId: "personal_spend:personal-shop",
          kind: "personal_spend",
          category: null,
        },
        {
          questionId: "place_unknown:unknown-shop",
          kind: "place_unknown",
          category: null,
        },
        {
          questionId: "cash_withdrawal:cash",
          kind: "cash_withdrawal",
          category: null,
          spentPence: 0,
        },
      ]),
    );
    const sorted = build(answers);
    expect(
      sorted.cards.filter(
        (card) =>
          card.status === "needs_answer" && card.id !== "additional_expenses",
      ),
    ).toHaveLength(0);
    expect(sorted.draftTotalPence).toBe(0);
    rerender(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={sorted}
        presentation="review"
        nextStepHref="/upload/tok/return"
      />,
    );
    expect(fetch).toHaveBeenCalledTimes(3);
    const next = screen.getByRole("button", { name: "Confirm answers" });
    expect(next).toHaveProperty("disabled", false);
    await userEvent.click(next);
    expect(push).toHaveBeenCalledWith("/upload/tok/return");
    await userEvent.click(
      screen.getByRole("button", { name: "Toggle not counted as expenses" }),
    );
    const excluded = document.getElementById("review-excluded");
    if (!excluded) throw new Error("expected excluded merchants");
    for (const group of excluded.querySelectorAll(
      '[data-slot="category-group"]',
    )) {
      const trigger = group.querySelector<HTMLElement>(
        '[data-slot="collapsible-trigger"]',
      );
      if (trigger?.getAttribute("aria-expanded") === "false")
        fireEvent.click(trigger);
    }
    const selectors = within(excluded).getAllByRole("combobox");
    expect(selectors).toHaveLength(3);
    for (const selector of selectors)
      expect(
        selector.querySelector('[data-slot="select-value"]')?.textContent,
      ).toBe("Not for the business");
    chooseSelectOption(selectors[0], "Materials");
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
    const correction = JSON.parse(
      String(vi.mocked(fetch).mock.calls[3][1]?.body),
    ).answer;
    expect(correction.category).toBe("materials");
    expect(correction.kind).toBe("personal_spend");
  });

  it("keeps van merchants behind the question inside the Van costs card", async () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={form()}
        presentation="review"
        vanSetup={{
          van: null,
          decided: false,
          privateUsePercent: null,
          details: null,
          taxYear: "2025/26",
        }}
      />,
    );
    const category = document.getElementById("review-van");
    expect(category).not.toBeNull();
    if (!category) return;
    const trigger = category.querySelector("[data-category-trigger]");
    expect(trigger?.hasAttribute("data-panel-open")).toBe(true);
    await userEvent.click(trigger as HTMLElement);
    expect(trigger?.hasAttribute("data-panel-open")).toBe(false);
    await userEvent.click(trigger as HTMLElement);
    expect(trigger?.hasAttribute("data-panel-open")).toBe(true);
    expect(
      within(category).getByText("Do you use a van for work?"),
    ).toBeTruthy();
    expect(
      within(category).queryByRole("region", { name: "Shell vehicle costs" }),
    ).toBeNull();
    await userEvent.click(within(category).getByRole("radio", { name: "Yes" }));
    expect(
      category.querySelector('[data-slot="vehicle-merchant-section"]'),
    ).not.toBeNull();
    await userEvent.click(
      within(
        within(category).getByRole("radiogroup", {
          name: "Do you use a van for work?",
        }),
      ).getByRole("radio", { name: "No" }),
    );
    expect(
      within(category).queryByRole("region", { name: "Shell vehicle costs" }),
    ).toBeNull();
  });

  it("shows and highlights van payments when no separate setup gate is supplied", async () => {
    const built = form();
    const vanCard = built.cards.find(
      (card) => card.presentationCategory === "vehicle",
    ) as (typeof built.cards)[number];
    const confirmation = vanCard.fields.find((field) =>
      field.id.startsWith("motor_confirm:"),
    );
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={built}
        presentation="review"
      />,
    );
    expect(
      screen.getByRole("region", { name: "Shell vehicle costs" }),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Confirm answers" }),
    );
    expect(
      document
        .getElementById(`validation-${vanCard.id}-${confirmation?.id}`)
        ?.getAttribute("data-form-invalid"),
    ).toBe("true");
  });

  it("saves the fixed van method without showing follow-up questions", async () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={form()}
        presentation="review"
        vanSetup={{
          van: SPECIMEN_VAN,
          decided: true,
          privateUsePercent: 20,
          details: null,
          taxYear: "2025/26",
        }}
        vanQuestions={[
          {
            id: "motor_method:specimen-van",
            kind: "motor_method",
            vehicle: SPECIMEN_VAN,
            locked: null,
          },
        ]}
      />,
    );

    const category = document.getElementById("review-van");
    expect(category).not.toBeNull();
    if (!category) return;
    expect(
      category
        .querySelector("[data-category-trigger]")
        ?.getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      within(category).queryByText("More questions about your van"),
    ).toBeNull();
    expect(
      category.querySelector('section[aria-label$=" questions"]'),
    ).toBeNull();
    expect(
      within(category).queryByText(/We claim your actual running costs/),
    ).toBeNull();
    expect(within(category).queryByText(FORM_COPY.askedBelow)).toBeNull();
    expect(
      within(category).queryByRole("button", { name: "Continue" }),
    ).toBeNull();
    await waitFor(() => {
      const calls = vi.mocked(fetch).mock.calls;
      expect(
        calls.some(([url, options]) => {
          if (url !== "/api/dashboard/answers" || !options?.body) return false;
          const body = JSON.parse(String(options.body)) as {
            answer?: { kind?: string; method?: string };
          };
          return (
            body.answer?.kind === "motor_method" &&
            body.answer.method === "actuals"
          );
        }),
      ).toBe(true);
    });
    expect(refresh).toHaveBeenCalled();
  });

  it("merges Travel and Food behind one stay-away question", async () => {
    const stayAway = {
      questionId: "stays_away",
      kind: "stays_away" as const,
      staysAway: true,
    };
    const reviewForm = buildExpenseForm({
      proposals: specimenProposals(),
      answers: [...specimenAnswers(), stayAway],
      knownVehicles: [SPECIMEN_VAN],
      taxYear: "2025/26",
    });
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={reviewForm}
        presentation="review"
      />,
    );
    expect(document.getElementById("review-food")).toBeNull();
    const category = document.getElementById("review-travel_and_accommodation");
    expect(category).not.toBeNull();
    if (!category) return;
    expect(
      within(category).getByRole("button", {
        name: /^Travel, accommodation & food,/,
      }),
    ).toBeTruthy();
    const trigger = category.querySelector("[data-category-trigger]");
    expect(trigger?.hasAttribute("data-panel-open")).toBe(true);
    await userEvent.click(trigger as HTMLElement);
    expect(trigger?.hasAttribute("data-panel-open")).toBe(false);
    await userEvent.click(trigger as HTMLElement);
    expect(trigger?.hasAttribute("data-panel-open")).toBe(true);
    expect(
      within(category).getByText("Do you ever stay away for work?"),
    ).toBeTruthy();
    expect(
      category.querySelector('[data-slot="merchant-review-header"]'),
    ).not.toBeNull();
    expect(within(category).queryByRole("note")).toBeNull();
  });

  it("shows no Travel or Food merchants after a No answer", async () => {
    const reviewForm = buildExpenseForm({
      proposals: specimenProposals(),
      answers: [
        ...specimenAnswers(),
        { questionId: "stays_away", kind: "stays_away", staysAway: false },
      ],
      knownVehicles: [SPECIMEN_VAN],
      taxYear: "2025/26",
    });
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={reviewForm}
        presentation="review"
      />,
    );
    const category = document.getElementById("review-travel_and_accommodation");
    expect(category).not.toBeNull();
    if (!category) return;
    expect(
      category
        .querySelector("[data-category-trigger]")
        ?.getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      within(category)
        .getByRole("radio", { name: "No" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      category.querySelector('[data-slot="merchant-review-header"]'),
    ).toBeNull();
  });

  it("shows tools and materials in separate reference groups on the one-page review", () => {
    const reviewForm = buildExpenseForm({
      proposals: twoMaterialsProposals(),
      answers: [],
      taxYear: "2025/26",
    });
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={reviewForm}
        presentation="review"
      />,
    );

    const groups = screen.getAllByTestId("review-group");
    expect(groups).toHaveLength(2);
    expect(groups[0].id).toBe("review-tools_and_equipment");
    expect(groups[1].id).toBe("review-materials");
    expect(categoryTrigger(/Tools & equipment/)).toBeTruthy();
    expect(categoryTrigger(/Materials/)).toBeTruthy();
  });

  it("keeps a changed merchant amount aligned in its heading and sidebar link", () => {
    const initial = form();
    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={initial}
        presentation="review"
      />,
    );
    const heading = () =>
      Array.from(
        document
          .getElementById("review-phone_and_internet")
          ?.querySelector('[data-slot="category-total"]')?.children ?? [],
        (line) => line.textContent,
      );
    const link = () =>
      screen
        .getByRole("navigation", { name: "Jump to a category" })
        .querySelector('a[href="#review-phone_and_internet"]')?.textContent;
    expect(heading()).toEqual(["£456.00 found", "£319.20 counted (70%)"]);
    expect(link()).toContain("£319.20 counted of £456.00 found");

    const changed = {
      ...initial,
      cards: initial.cards.map((card) =>
        card.presentationCategory === "phone"
          ? { ...card, claimablePence: 15_960 }
          : card,
      ),
    };
    rerender(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={changed}
        presentation="review"
      />,
    );
    expect(heading()).toEqual(["£456.00 found", "£159.60 counted (35%)"]);
    expect(link()).toContain("£159.60 counted of £456.00 found");
  });

  it("reveals and focuses the next unsorted merchant even when a filter hides it", async () => {
    const reviewForm = buildExpenseForm({
      proposals: twoMaterialsProposals(),
      answers: [],
      taxYear: "2025/26",
    });
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true })),
    );
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={reviewForm}
        presentation="review"
      />,
    );
    expect(screen.getByRole("button", { name: "Not sorted (2)" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /^Sorted/ }));
    expect(screen.getByText(/Nothing matches/)).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Go to next unsorted" }),
    );
    expect(
      screen.getByRole("button", { name: /^All/ }).getAttribute("aria-pressed"),
    ).toBe("true");
    const merchant = document.querySelector(
      '[data-merchant-focus="travis-perkins"]',
    );
    expect(merchant).toBeTruthy();
    expect(document.activeElement).toBe(merchant);
    expect(scrollIntoView).toHaveBeenCalled();
    expect(scrollIntoView).toHaveBeenCalledWith({
      behavior: "auto",
      block: "center",
    });
  });

  it("jumps from the cost-group rail to a filtered-out section", async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this);
    });
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={form()}
        presentation="review"
      />,
    );

    const navigation = screen.getByRole("navigation", {
      name: "Jump to a category",
    });
    const destination = within(navigation).getByRole("link", {
      name: /Professional fees/,
    });
    expect(destination.getAttribute("href")).toBe("#review-professional_fees");

    await userEvent.type(screen.getByRole("searchbox"), "no matching merchant");
    expect(document.getElementById("review-professional_fees")?.hidden).toBe(
      true,
    );
    await userEvent.click(destination);

    const group = document.getElementById("review-professional_fees");
    expect(group).toBeTruthy();
    expect(scrolled).toContain(group);
    expect(document.activeElement).toBe(
      group?.querySelector("[data-category-trigger]"),
    );
    expect(screen.getByRole("searchbox")).toHaveProperty("value", "");
  });

  it("reveals and highlights unfinished merchants when review confirmation is clicked", async () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={form()}
        presentation="review"
      />,
    );

    const summary = screen.getByRole("complementary", {
      name: "Your work costs summary",
    });
    expect(
      within(summary).getByRole("button", { name: "Confirm answers" }),
    ).toHaveProperty("disabled", false);
    await userEvent.click(
      within(summary).getByRole("button", { name: "Confirm answers" }),
    );
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toMatch(/Form/);
    expect(
      document.querySelectorAll('[data-form-invalid="true"]').length,
    ).toBeGreaterThan(0);
    expect(within(summary).getByRole("status").textContent).toMatch(
      /merchants? still need(s)? an answer/,
    );
  });

  it("counts return and vehicle questions separately from merchants and blocks progression", () => {
    const complete = buildExpenseForm({
      proposals: [],
      answers: [
        { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles: [] },
      ],
      taxYear: "2025/26",
    });
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={complete}
        presentation="review"
        requiredQuestions={
          [
            { id: "vehicle_roster", kind: "vehicle_roster" },
            { id: "turnover_declared", kind: "turnover_declared" },
          ] as import("@/lib/live-questions/types").Question[]
        }
        remainingQuestions={
          [
            { id: "turnover_declared", kind: "turnover_declared" },
          ] as import("@/lib/live-questions/types").Question[]
        }
        nextStepHref="/upload/tok/return"
      />,
    );
    const summary = screen.getByRole("complementary", {
      name: "Your work costs summary",
    });
    expect(within(summary).getByRole("status").textContent).toContain(
      "1 question in the cost groups still needs an answer",
    );
    expect(within(summary).getByRole("status").textContent).toContain(
      "1 more question is below the cost groups",
    );
    expect(within(summary).getByRole("status").textContent).not.toContain(
      "merchant",
    );
    expect(
      within(summary).getByRole("button", { name: "Confirm answers" }),
    ).toHaveProperty("disabled", false);
  });

  it("blocks continuation when a previously sorted merchant has an unsaved correction", async () => {
    const saved = buildExpenseForm({
      proposals: specimenProposals().filter(
        (p) => p.group.merchantKey === "phone",
      ),
      answers: specimenAnswers(),
      knownVehicles: [SPECIMEN_VAN],
      taxYear: "2025/26",
    });
    // Isolate the already-sorted phone merchant from the fixture's vehicle questions.
    saved.cards = saved.cards.filter((card) =>
      card.groups.some((group) => group.merchantKey === "phone"),
    );
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={saved}
        presentation="review"
        nextStepHref="/upload/tok/return"
      />,
    );
    const confirm = screen.getByRole("button", { name: "Confirm answers" });
    expect(confirm).toHaveProperty("disabled", false);
    const input = screen.getByRole("spinbutton", {
      name: "How much of each bill is for work?",
    });
    await userEvent.clear(input);
    await userEvent.type(input, "25");
    expect(confirm).toHaveProperty("disabled", false);
    expect(screen.getByRole("button", { name: "Not sorted (1)" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain(
      "Finish and save your changes",
    );
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response("failed", { status: 500 }),
    );
    await userEvent.tab();
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("couldn't save"),
    );
    expect(confirm).toHaveProperty("disabled", false);
    await userEvent.click(confirm);
    expect(push).not.toHaveBeenCalled();
  });

  it("blocks an invalid edit to an already saved phone percentage", async () => {
    const saved = buildExpenseForm({
      proposals: specimenProposals().filter(
        (p) => p.group.merchantKey === "phone",
      ),
      answers: specimenAnswers(),
      knownVehicles: [SPECIMEN_VAN],
      taxYear: "2025/26",
    });
    saved.cards = saved.cards.filter((card) =>
      card.groups.some((group) => group.merchantKey === "phone"),
    );
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={saved}
        presentation="review"
        nextStepHref="/upload/tok/return"
      />,
    );
    fireEvent.change(
      screen.getByRole("spinbutton", {
        name: "How much of each bill is for work?",
      }),
      { target: { value: "101" } },
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Not sorted (0)" }),
    );
    expect(
      screen.queryByRole("spinbutton", {
        name: "How much of each bill is for work?",
      }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "Confirm answers" }),
    );
    expect(push).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        "You cannot continue to Form yet. Fix the highlighted answers below.",
      ).parentElement?.textContent,
    ).toContain(FORM_COPY.workShareOutOfRange);
    expect(document.querySelector('[data-form-invalid="true"]')).toBeTruthy();
    expect(
      screen.getByRole("spinbutton", {
        name: "How much of each bill is for work?",
      }),
    ).toHaveProperty("value", "101");
  });

  it("allows continuation after a merchant payment selection saves", async () => {
    const saved = buildExpenseForm({
      proposals: twoMaterialsProposals().slice(0, 1),
      answers: [],
      taxYear: "2025/26",
    });
    saved.cards = saved.cards.filter((card) => card.groups.length > 0);
    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={saved}
        presentation="review"
        nextStepHref="/upload/tok/return"
      />,
    );
    await userEvent.click(screen.getByRole("radio", { name: "All work" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const answer = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body))
      .answer as Answer;
    const complete = buildExpenseForm({
      proposals: twoMaterialsProposals().slice(0, 1),
      answers: [answer],
      taxYear: "2025/26",
    });
    complete.cards = complete.cards.filter((card) => card.groups.length > 0);
    rerender(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={complete}
        presentation="review"
        nextStepHref="/upload/tok/return"
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Confirm answers" }),
    );
    expect(push).toHaveBeenCalledWith("/upload/tok/return");
  });

  it("retains a failed van autosave when Van costs is collapsed", async () => {
    const complete = buildExpenseForm({
      proposals: [],
      answers: [],
      taxYear: "2025/26",
    });
    complete.cards = [];
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={complete}
        presentation="review"
        nextStepHref="/upload/tok/return"
        vanSetup={{
          van: SPECIMEN_VAN,
          decided: true,
          privateUsePercent: 20,
          details: {
            questionId: `van_details:${SPECIMEN_VAN.id}`,
            kind: "van_details",
            vehicleId: SPECIMEN_VAN.id,
            onFinance: true,
            financeProvider: "Van finance",
            boughtMonth: null,
            purchasePence: null,
          },
          taxYear: "2025/26",
        }}
      />,
    );
    const van = document.getElementById("review-van") as HTMLElement;
    const trigger = van.querySelector("[data-category-trigger]") as HTMLElement;
    if (!trigger.hasAttribute("data-panel-open"))
      await userEvent.click(trigger);
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response("failed", { status: 500 }),
    );
    const percentage = within(van).getByRole("spinbutton");
    fireEvent.change(percentage, { target: { value: "50" } });
    fireEvent.blur(percentage);
    await waitFor(() =>
      expect(
        within(van).getByRole("button", { name: "Retry van details" }),
      ).toBeTruthy(),
    );
    await userEvent.click(trigger);
    expect(trigger.hasAttribute("data-panel-open")).toBe(false);
    expect(van.contains(percentage)).toBe(true);
    await userEvent.click(
      screen.getByRole("button", { name: "Confirm answers" }),
    );
    expect(push).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Retry van details" }),
    ).toBeTruthy();
    expect(screen.getByRole("spinbutton")).toHaveProperty("value", "50");
  });

  it("takes a complete review straight to the Form step", async () => {
    const complete = buildExpenseForm({
      proposals: [],
      answers: [
        { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles: [] },
      ],
      taxYear: "2025/26",
    });
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={complete}
        presentation="review"
        nextStepHref="/upload/tok/return"
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Confirm answers" }),
    );
    expect(push).toHaveBeenCalledWith("/upload/tok/return");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("blocks the Form step while Some work has no selected payments", async () => {
    const proposal = asProposal({
      group: {
        merchantKey: "merchant-pending-some",
        exampleDescription: "Builder Supply",
        lines: [
          {
            date: "2025-08-12",
            description: "Builder Supply materials",
            moneyOutPence: 4_200,
          },
        ],
        totalPence: 4_200,
      },
      outcome: {
        kind: "proposed",
        category: "materials",
        confidence: "high",
        reason: "Building materials.",
      },
    });
    const pending = buildExpenseForm({
      proposals: [proposal],
      answers: [
        {
          questionId: "confirm_batch:merchant-pending-some",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
          selectedLineKeys: [],
        },
      ],
      taxYear: "2025/26",
    });
    expect(
      pending.cards.find((card) => card.id === "merchant-pending-some")?.status,
    ).toBe("needs_answer");
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={pending}
        presentation="review"
        nextStepHref="/upload/tok/return"
      />,
    );

    const button = screen.getByRole("button", { name: "Confirm answers" });
    expect(button).toHaveProperty("disabled", false);
    await userEvent.click(button);
    expect(push).not.toHaveBeenCalled();
  });

  it("includes an outright van purchase in the review total and names its source", () => {
    const reviewForm = form();
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={reviewForm}
        presentation="review"
        vanPurchasePence={200_000}
      />,
    );
    const summary = screen.getByLabelText("Your work costs summary");
    expect(
      within(summary).getAllByText(
        `£${((reviewForm.draftTotalPence + 200_000) / 100).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`,
      ),
    ).toBeTruthy();
    expect(
      within(summary).getByText(
        /Includes £2,000.00 for your van bought outright/,
      ),
    ).toBeTruthy();
    expect(
      Array.from(
        document
          .getElementById("review-van")
          ?.querySelector('[data-slot="category-total"]')?.children ?? [],
        (line) => line.textContent,
      ),
    ).toEqual(["£3,860.00 found", "£2,000.00 counted (52%)"]);
  });

  it("renders the Van group when an outright purchase is its only cost", () => {
    const empty = buildExpenseForm({
      proposals: [],
      answers: [],
      taxYear: "2025/26",
    });
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={empty}
        presentation="review"
        vanPurchasePence={200_000}
      />,
    );
    expect(document.getElementById("review-van")).not.toBeNull();
    expect(document.getElementById("review-van")?.textContent).toContain(
      "£2,000.00",
    );
  });

  it("opens the excluded section when the next unanswered merchant is AI-excluded", async () => {
    const proposal = asProposal({
      group: {
        merchantKey: "private shop",
        exampleDescription: "Private shop",
        lines: [
          {
            date: "2025-05-01",
            description: "PRIVATE SHOP",
            moneyOutPence: 10_000,
          },
        ],
        totalPence: 10_000,
      },
      outcome: {
        kind: "personal",
        confidence: "high",
        reason: "Looks private.",
        personalReason: "other",
      },
    });
    const reviewForm = buildExpenseForm({
      proposals: [proposal],
      answers: [
        {
          questionId: "personal_spend:private shop",
          kind: "personal_spend",
          category: "phone_and_internet",
        },
      ],
      taxYear: "2025/26",
    });
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={reviewForm}
        presentation="review"
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Go to next unsorted" }),
    );
    expect(
      screen
        .getByRole("button", { name: "Toggle not counted as expenses" })
        .getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      document.querySelector('[data-merchant-focus="private shop"]'),
    ).not.toBeNull();
  });
  it("keeps high-confidence groups in the batch instead of duplicating them as cards", () => {
    const built = buildExpenseForm({
      proposals: [
        asProposal({
          group: {
            merchantKey: "batch-me",
            exampleDescription: "BATCH ME",
            lines: [
              {
                date: "2026-01-01",
                description: "BATCH ME",
                moneyOutPence: 1_000,
              },
            ],
            totalPence: 1_000,
          },
          outcome: {
            kind: "proposed",
            category: "materials",
            confidence: "high",
            reason: "Shop.",
          },
        }),
      ],
      answers: [],
      taxYear: "2025/26",
    });

    expect(statementSweepCards(built)).toEqual([]);
  });

  it("orders individual statement decisions by value and offers an undo path", async () => {
    const built = buildExpenseForm({
      proposals: [
        asProposal({
          group: {
            merchantKey: "small",
            exampleDescription: "SMALL SHOP",
            lines: [
              {
                date: "2026-01-01",
                description: "SMALL SHOP",
                moneyOutPence: 1_000,
              },
            ],
            totalPence: 1_000,
          },
          outcome: {
            kind: "proposed",
            category: "materials",
            confidence: "medium",
            reason: "Shop.",
          },
        }),
        asProposal({
          group: {
            merchantKey: "large",
            exampleDescription: "LARGE SHOP",
            lines: [
              {
                date: "2026-01-02",
                description: "LARGE SHOP",
                moneyOutPence: 9_000,
              },
            ],
            totalPence: 9_000,
          },
          outcome: {
            kind: "proposed",
            category: "materials",
            confidence: "medium",
            reason: "Shop.",
          },
        }),
      ],
      answers: [],
      taxYear: "2025/26",
    });

    expect(
      statementSweepCards(built).map((card) => card.groups[0]?.merchantKey),
    ).toEqual(["large", "small"]);

    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={built}
        presentation="sweep"
      />,
    );
    expect(screen.getByText("1 of 2")).toBeTruthy();
    expect(screen.getByText(/LARGE SHOP/)).toBeTruthy();
    expect(screen.queryByText(/SMALL SHOP/)).toBeNull();

    await userEvent.click(
      within(screen.getByLabelText("Were these purchases for work?")).getByRole(
        "radio",
        { name: "All work" },
      ),
    );
    expect(await screen.findByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("shows Rich's title and the amount found on every card", async () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={form()}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Check your main work costs" }),
    ).toBeTruthy();
    // ON THE CARD, which is what this test is about — so open its category
    // first and then look INSIDE the card. The group trigger names the same
    // figure in its own slot, so an unscoped query matches both and would pass
    // even if the card stopped showing the amount found. (It used to match one
    // element by accident, because the trigger ran the figure together with
    // the merchant count and status in a single span.)
    await openCategory(/Tools & materials/);
    const card = document.querySelector<HTMLElement>(
      '[data-slot="expense-card"]',
    );
    expect(card).toBeTruthy();
    if (!card) return;
    expect(within(card).getByText("£10,200.00")).toBeTruthy();
  });

  it("reveals the work-amount box only after Some is chosen", async () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={form()}
      />,
    );
    // The materials card is `ready_for_draft` in the specimen, so its category
    // starts collapsed — open it before querying its fields.
    await openCategory(/Tools & materials/);
    expect(screen.queryByLabelText("How much was for work?")).toBeNull();
    // Scoped to this field's own radio group — CHOICE_OPTIONS.toolsBusinessUse
    // (and its "Some work" option) is shared with the "other" category's
    // business_use field, so a bare page-wide `getByRole` would be ambiguous.
    await userEvent.click(
      within(screen.getByLabelText("Were these purchases for work?")).getByRole(
        "radio",
        { name: "Some work" },
      ),
    );
    expect(screen.getByLabelText("How much was for work?")).toBeTruthy();
  });

  it("shows the private remainder live as the work share is typed", async () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={form()}
      />,
    );
    // ⚠️ NO LONGER UNIQUE, and that is the fix rather than a regression. The
    // van's identical "What percentage was for work?" field used to be
    // collapsed inside "Still being checked"; it is `needs_answer`, so its
    // category opens by default. Both fields are on screen, so this picks the
    // phone card's by its card rather than by page-wide uniqueness — which was
    // only ever true because the other one was hidden.
    await openCategory(/Phone/);
    // BY CARD ID, not by the title text. The phone card's own title is now
    // suppressed inside its group (it repeated the group heading word for
    // word), so `getByText("Phone")` would find the group trigger and
    // `.closest("[data-card-id]")` would walk up past every card to null.
    const phoneCard = document.querySelector('[data-card-id="phone"]');
    if (!(phoneCard instanceof HTMLElement)) throw new Error("no phone card");
    const percent = within(phoneCard).getByLabelText(
      "What percentage was for work?",
    );
    await userEvent.clear(percent);
    await userEvent.type(percent, "80");
    // Scoped for the same reason as the field above: the van card is on screen
    // now and carries its own remainder line.
    expect(within(phoneCard).getByText("20% private")).toBeTruthy();
  });

  it("keeps the two totals apart and never shows a combined figure", () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={form()}
      />,
    );
    // ⚠️ NOT "Still being checked" any more. Every held card in this fixture is
    // `needs_answer` — waiting on the SUBBIE — and in production that is the
    // only held status that occurs, since no caller supplies `reviewReasons`.
    // Calling it "still being checked" told people to wait for their own
    // homework, and there is no status-headed section left to say it in.
    expect(screen.queryByText("Still being checked")).toBeNull();
    // BOTH totals are on screen — the held one was computed by
    // `buildExpenseForm` and rendered nowhere, so the spec's "two totals
    // displayed separately" was half met.
    expect(screen.getByText("£10,519.20")).toBeTruthy();
    // ⚠️ THE HELD FIGURE NOW SITS AT THE TOP, beside the draft total, because
    // it spans every category and so cannot live inside a category group. It
    // must not simply disappear with the section that used to hold it:
    // `/dashboard/questions` renders no `ClaimSummaryBanner`, so this line is
    // the only place that screen states it.
    expect(screen.getByText("Held so far:")).toBeTruthy();
    // ONCE. The van is the only quantifiable held card in this fixture, so
    // its possible figure IS the held total, and one statement of a number is
    // what stops two of them reading as two different totals.
    expect(screen.getAllByText("£1,488.00")).toHaveLength(1);
    // ⚠️ £10,519.20 + £1,488 must appear NOWHERE. A combined total is the number
    // someone would put on a return, and it would be wrong.
    expect(screen.queryByText("£12,007.20")).toBeNull();
  });

  /**
   * ⛔ THE DEFECT THESE PIN, in one sentence: every question the subbie had to
   * answer was filed under "Still being checked" — copy describing OUR
   * processing — collapsed behind rows with no hover, cursor, focus ring or
   * chevron. Observed live 10 Sep 2026 on a case with 19 proposals: eleven such
   * cards, a £0.00 total, and the person who built the pipeline concluded it
   * had failed. It had completed perfectly.
   */
  describe("the subbie's own questions", () => {
    it("reveals the required controls after opening their cost group", () => {
      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={form()}
        />,
      );

      // The van is `needs_answer`. Its field must be reachable WITHOUT first
      // discovering that a row of text is a button.
      const van = screen.getByText("Van costs").closest("[data-card-id]");
      if (!(van instanceof HTMLElement)) throw new Error("no van card");
      expect(
        within(van).getByLabelText("What percentage was for work?"),
      ).toBeTruthy();
    });

    it("counts them on each category, so a collapsed one still says it holds work", async () => {
      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={form()}
        />,
      );

      // A count is what makes it a task list rather than a status. "Some
      // things" moves nobody.
      //
      // ⚠️ THE COUNT MOVED, IT DID NOT GO. Cards bucket by category now, so
      // there is no single section holding exactly the outstanding cards to
      // head with "3 things to check" — a count over a category group is the
      // only one that stays true as a card inside it is answered. The
      // PAGE-level count still exists in the confirm message, asserted in its
      // own describe block below.
      // ⚠️ LITERAL ACCESSIBLE NAMES, not a regex tolerating the concatenation.
      // These used to have to read `/Boots & clothing\s*1 to answer/`, because
      // the title and count spans ran together into "Boots & clothing1 to
      // answer" — a real defect in what a screen reader announces, which the
      // test was accommodating instead of catching. The trigger now carries an
      // explicit `aria-label`, so the name is exactly this. The outstanding
      // badge itself is non-numeric (`FORM_COPY.needsAnswerBadge`), since a
      // per-card count reads against the merchant count on the same line:
      // see `CategoryCardGroup.test.tsx` for the wording's own coverage.
      // ⚠️ ONE STEP AT A TIME (22 Sep 2026). Categories are steps now, so an
      // inactive one is `hidden` and out of the accessibility tree. The
      // property under test is unchanged — each category's own row states
      // its count — it just cannot be read off one screen any more.
      for (const [step, name] of [
        [
          /Boots & clothing/,
          `Boots & clothing, 1 merchant, ${FORM_COPY.needsAnswerBadge}, £372.00`,
        ],
        [
          /Accountant/,
          `Accountant, 1 merchant, ${FORM_COPY.needsAnswerBadge}, £540.00`,
        ],
        [
          /Vehicle costs/,
          `Vehicle costs, 1 merchant, ${FORM_COPY.needsAnswerBadge}, £1,860.00`,
        ],
      ] as const) {
        await goToStep(step);
        expect(categoryTrigger(new RegExp(`^${name}$`))).toBeTruthy();
      }
    });

    it("says on the PANEL how much each step has left, so the work is findable without opening one", async () => {
      // ⛔ THE COUNT IS WHY THE PANEL EXISTS. Without it a subbie can see
      // which steps are unfinished but not which one holds the work, and the
      // page is back to being a hunt. Asserted on the accessible name, since
      // a bare "1" beside a heading says nothing to a screen reader.
      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={form()}
        />,
      );

      const nav = within(
        screen.getByRole("navigation", { name: "Your questions" }),
      );
      expect(
        nav.getByRole("button", { name: /Accountant.*1 left to answer/ }),
      ).toBeTruthy();
      // An all-answered step is marked done rather than given a zero.
      expect(
        nav.getByRole("button", { name: /Tools & materials.*done/ }),
      ).toBeTruthy();
    });

    it("jumps straight to a step, and keeps the one behind it answered", async () => {
      // ⛔ "PRESERVE SAVED ANSWERS WHILE NAVIGATING" IS THE REQUIREMENT, and
      // the way it is met is that an inactive step is hidden rather than
      // unmounted — `CategoryCardGroup` seeds its open state once per mount,
      // so a remount would silently collapse a card the subbie had opened.
      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={form()}
        />,
      );

      await openCategory(/Boots & clothing/);
      const opened = categoryTrigger(/Boots & clothing/);
      expect(opened.hasAttribute("data-panel-open")).toBe(true);

      await goToStep(/Accountant/);
      await goToStep(/Boots & clothing/);

      // Still open on return: the same element, never a fresh mount.
      expect(
        categoryTrigger(/Boots & clothing/).hasAttribute("data-panel-open"),
      ).toBe(true);
    });

    it("says what an ALL-ANSWERED category holds, so its row is not a bare total", async () => {
      // ⛔ THE ALL-ANSWERED SCREEN. Both the token review step and
      // `/dashboard/questions`' correction form render this component with
      // nothing outstanding, and every category then seeds closed. The old
      // trigger rendered its count prefix as an EMPTY STRING in that state, so
      // the whole page read as a column of static "Tools & materials £620.00"
      // summary lines with nothing to say they could be opened.
      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={form()}
        />,
      );

      // Materials is `ready_for_draft` in the specimen: nothing to answer.
      // ⚠️ A LOOSE NAME REGEX, not the full literal: this test is about
      // panel/chevron state surviving a non-empty trigger, not the exact
      // wording: that is pinned structurally, per branch, by
      // `CategoryCardGroup.test.tsx`, and duplicating it here just made this
      // test fail every time that wording changed for an unrelated reason.
      await goToStep(/Tools & materials/);
      const trigger = categoryTrigger(/Tools & materials/);
      // Not a bare total: the trigger still carries a merchant-count prefix.
      expect(trigger.getAttribute("aria-label")).toMatch(/merchant/);
      expect(trigger).toBeTruthy();
      // Closed, which is the state the wording has to survive.
      expect(trigger.hasAttribute("data-panel-open")).toBe(false);
    });

    it("keeps the regulated qualifier on screen with EVERY category collapsed", () => {
      // ⛔ REGULATED. `lib/expense-form/copy.ts` says an amount shown is
      // spending found, not an approved deduction, and `amountMeaning` is the
      // sentence that discharges it. Its only renderer used to be
      // `ExpenseCardView`'s description, which Base UI does not mount while a
      // panel is closed — so the ALL-ANSWERED screen (the default state of the
      // token review step and of the dashboard correction form) showed several
      // money figures, each beside the word "Answered", with the qualifier
      // nowhere on the page: an approved deduction, and a signed-off report.
      const allAnswered = buildExpenseForm({
        proposals: twoMaterialsProposals(),
        answers: [
          {
            questionId: "confirm_batch:travis-perkins",
            kind: "confirm_batch",
            accepted: true,
            category: "materials",
          },
          {
            questionId: "confirm_batch:screwfix",
            kind: "confirm_batch",
            accepted: true,
            category: "tools_and_equipment",
          },
        ],
        taxYear: "2025/26",
      });
      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={allAnswered}
        />,
      );

      // The premise: EVERY category group is collapsed, and each still shows
      // money. Without this the test says nothing about the state it is for.
      const groups = Array.from(
        document.querySelectorAll('[data-slot="category-group"]'),
      );
      expect(groups.length).toBeGreaterThan(0);
      for (const group of groups) {
        expect(group.querySelector('[data-slot="expense-card"]')).toBeNull();
        expect(group.textContent).toMatch(/£/);
      }

      // ⚠️ OUTSIDE ANY CARD, and that is the whole assertion. "Anything else?"
      // renders unconditionally in its own slot and IS an `ExpenseCardView`,
      // so it carries a copy of this sentence whatever else happens — a bare
      // `getByText` would pass with the page-level line deleted. What has to
      // be true is that the qualifier covers the CATEGORY TOTALS, not that it
      // appears somewhere under a £0.00 optional card.
      const outsideACard = screen
        .getAllByText(FORM_COPY.amountMeaning)
        .filter((el) => el.closest('[data-slot="expense-card"]') === null);
      expect(outsideACard.length).toBeGreaterThan(0);
    });

    it("gives every category row a chevron that turns with the panel", async () => {
      // ⛔ `collapsible-section.tsx` exists in this repo BECAUSE a disclosure
      // with no chevron reads as inert (Gabriel, staging, 16 Sep 2026), and
      // "no chevron" is one of the four affordances the 10 Sep defect was
      // made of. Three were fixed and this one was reintroduced.
      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={form()}
        />,
      );

      // ⚠️ A LOOSE NAME REGEX: this test is about the chevron rotating with
      // panel state, not about the trigger's exact wording: see the
      // matching comment on the earlier "not a bare total" test above.
      await goToStep(/Tools & materials/);
      const trigger = categoryTrigger(/Tools & materials/);
      const chevron = trigger.querySelector("svg");
      expect(chevron).toBeTruthy();
      // ⚠️ `group-data-`, NOT `data-`. Base UI stamps `data-panel-open` on the
      // TRIGGER, never on the icon, so a bare `data-[panel-open]:rotate-180`
      // matches nothing and the arrow stays frozen — which is the exact bug
      // the repo's own helper documents. The coupling needs BOTH halves.
      expect(chevron?.getAttribute("class")).toContain(
        "group-data-[panel-open]:rotate-180",
      );
      // `classList.contains`, not a substring of the class attribute: a
      // substring test starts passing the moment anyone adds `group/category`
      // or any other `*group*` utility, which would NOT establish the
      // coupling the line above depends on.
      expect(trigger.classList.contains("group")).toBe(true);

      // And the attribute the rotation keys off really does appear on open.
      await userEvent.click(trigger);
      expect(trigger.hasAttribute("data-panel-open")).toBe(true);
    });

    it("never files them under copy about our own processing", () => {
      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={form()}
        />,
      );

      expect(screen.queryByText("Still being checked")).toBeNull();
      expect(
        screen.queryByText(
          "We've found these but can't include them yet. They're not in the total above.",
        ),
      ).toBeNull();
    });

    /**
     * ⛔ THE STRANDING, END TO END. An UNANSWERED classifier `personal` call
     * used to be stamped `status: "excluded"` by `buildExpenseForm` from the
     * outcome kind alone, so it landed in the collapsed "Not counted as
     * expenses" list — no badge, no place in "N things to check" — while
     * `reachableQuestionIds` had already taken its `personal_spend` question
     * OUT of the runner below (the card's own field mints that id). The subbie
     * answered everything they could see and `questions.length > 0` stayed
     * true for ever, so the figure and the authorise control never appeared.
     *
     * Asserted through the RENDERED page rather than the card status alone,
     * because the status is only the first of four things that had to follow
     * from it: the section, the count, the badge and the control.
     */
    it("puts an unanswered personal call in the subbie's own section, badged and counted", () => {
      const personalForm = buildExpenseForm({
        proposals: [
          asProposal({
            group: {
              merchantKey: "tesco",
              exampleDescription: "Tesco",
              lines: [
                {
                  date: "2026-01-01",
                  description: "TESCO",
                  moneyOutPence: 4_000,
                },
              ],
              totalPence: 4_000,
            },
            outcome: {
              kind: "personal",
              confidence: "high",
              reason: "Looks like household spending.",
            },
          }),
        ],
        answers: [],
        taxYear: "2025/26",
      });
      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={personalForm}
        />,
      );

      // Counted, on its own category group, not silently in the collapsed
      // excluded list, which carries no count at all. The badge is
      // non-numeric (`FORM_COPY.needsAnswerBadge`), so this matches on the
      // copy constant rather than a hard-coded "1 to answer".
      expect(
        screen.getByRole("button", {
          name: new RegExp(`, ${FORM_COPY.needsAnswerBadge},`),
        }),
      ).toBeTruthy();
      expect(
        document.querySelector('[data-slot="excluded-expenses"]'),
      ).toBeNull();
      const card = document.querySelector('[data-card-id="tesco"]');
      if (!(card instanceof HTMLElement)) throw new Error("no tesco card");
      // Badged, and carrying the control that actually answers it.
      expect(within(card).getByText(FORM_COPY.needsAnswerBadge)).toBeTruthy();
      expect(
        within(card).getByLabelText("Was any of this for work?"),
      ).toBeTruthy();
    });

    it("keeps the held total on screen even though its old section is gone", () => {
      // The figure spans BOTH held statuses and used to live inside the
      // "Still being checked" section. `needs_review` is unreachable in
      // production, so leaving it there would have deleted the figure from
      // every real screen.
      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={form()}
        />,
      );

      expect(screen.getByText("Held so far:")).toBeTruthy();
    });

    /**
     * ⛔ ONE SCREEN, ONE STATE, TWO DESCRIPTIONS. On
     * /upload/[token]/questions the sticky `ClaimSummaryBanner` sits directly
     * above this form, and it already words a zero-but-unquantifiable hold as
     * "Depends on your answers". This form suppressed the held line entirely
     * in the same state, so the two rendered together and contradicted each
     * other: one said something was held pending answers, the other showed no
     * held line at all.
     *
     * Fixture built through the real `buildExpenseForm` — a van on record and
     * no motor spend on any statement gives a held card with a null
     * `possiblePence`, so the total really is zero while the hold is real.
     */
    it("words a zero-but-unquantifiable hold the way the banner does", () => {
      const heldButUnsized = buildExpenseForm({
        proposals: [],
        answers: [],
        knownVehicles: [SPECIMEN_VAN],
        taxYear: "2025/26",
      });
      // The premises. Without them this passes for the wrong reason: a
      // non-zero total would take the figure branch, and a false flag would
      // take the silent one.
      expect(heldButUnsized.heldTotalPence).toBe(0);
      expect(heldButUnsized.hasUnquantifiedHold).toBe(true);

      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={heldButUnsized}
        />,
      );

      expect(screen.getByText("Held so far:")).toBeTruthy();
      // The SAME copy key the banner reads, not a second hand-kept string.
      expect(screen.getByText(FORM_COPY.heldNotYetQuantified)).toBeTruthy();
      // ⛔ AND NO £0.00 ON THAT LINE. The whole point is that the digits read
      // as a decided nil, so printing them beside the words would undo it.
      const heldLine = screen.getByText("Held so far:").closest("p");
      expect(heldLine?.textContent).not.toContain("£");
    });

    it("still says nothing at all for a true nil", () => {
      // The other direction, and the one the suppression was right about:
      // "Anything else?" is always present, always outstanding and always
      // unquantifiable, so a form holding only that is a genuine nothing and
      // must not grow a held line saying otherwise.
      const trueNil = buildExpenseForm({
        proposals: [],
        answers: [],
        taxYear: "2025/26",
      });
      expect(trueNil.heldTotalPence).toBe(0);
      expect(trueNil.hasUnquantifiedHold).toBe(false);

      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={trueNil}
        />,
      );

      expect(screen.queryByText("Held so far:")).toBeNull();
      expect(screen.queryByText(FORM_COPY.heldNotYetQuantified)).toBeNull();
    });
  });

  /**
   * ⛔ THE COUNT USED TO NEED A BUTTON PRESS TO EXIST. Bucketing by category
   * deleted the section heading that carried it, leaving `stillOutstanding*`
   * below the confirm button as the only aggregate on the page — and that
   * renders only once the button has been pressed. `/dashboard/questions`
   * mounts no `ClaimSummaryBanner`, so until then that screen said nothing at
   * all about how much work was left.
   */
  describe("the always-visible outstanding count", () => {
    it("names how much is left before anything is pressed", () => {
      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={form()}
        />,
      );

      // The specimen now includes Food, so it holds four outstanding cards — the same four the
      // confirm message counts, which is the point of sharing one derivation.
      expect(screen.getByText("4 things to check")).toBeTruthy();
      // Not the post-press message, which must still wait for the press.
      expect(
        screen.queryByText(
          "4 questions still to answer. They’re in the list above.",
        ),
      ).toBeNull();
    });

    it("says nothing when nothing is outstanding", () => {
      // "0 things to check" over a page of answered categories adds nothing
      // the categories do not already say. Same all-answered fixture the
      // regulated-qualifier test uses: both merchants confirmed, so every
      // card but the always-open one is settled.
      const allAnswered = buildExpenseForm({
        proposals: twoMaterialsProposals(),
        answers: [
          {
            questionId: "confirm_batch:travis-perkins",
            kind: "confirm_batch",
            accepted: true,
            category: "materials",
          },
          {
            questionId: "confirm_batch:screwfix",
            kind: "confirm_batch",
            accepted: true,
            category: "tools_and_equipment",
          },
        ],
        taxYear: "2025/26",
      });
      // The premise: nothing outstanding except the always-open card, which
      // `outstandingCardsOf` excludes by id and which is never a task.
      expect(
        allAnswered.cards.filter(
          (card) =>
            card.id !== "additional_expenses" && card.status === "needs_answer",
        ),
      ).toHaveLength(0);

      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={allAnswered}
        />,
      );

      expect(screen.queryByText(/things? to check$/)).toBeNull();
    });
  });

  describe("confirming with work outstanding", () => {
    it("names what is left instead of silently re-fetching", async () => {
      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={form()}
        />,
      );

      await userEvent.click(
        screen.getByRole("button", { name: "Confirm answers" }),
      );

      // The refresh still happens — it is how a FINISHED form moves on — but a
      // press that changes nothing visible reads as a dead button, which is
      // exactly how it was reported.
      expect(refresh).toHaveBeenCalled();
      expect(
        screen.getByText(
          "4 questions still to answer. They’re in the list above.",
        ),
      ).toBeTruthy();
    });

    it("still promises no filing", async () => {
      // ⛔ FORM_COPY is regulated. Explaining what is outstanding must not turn
      // this into a button that files something.
      const { container } = render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={form()}
        />,
      );

      await userEvent.click(
        screen.getByRole("button", { name: "Confirm answers" }),
      );

      expect((container.textContent ?? "").toLowerCase()).not.toContain(
        "file your return",
      );
      expect((container.textContent ?? "").toLowerCase()).not.toContain(
        "submit to hmrc",
      );
    });
  });

  it("says confirming does not file anything", () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={form()}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Confirm answers" }),
    ).toBeTruthy();
    expect(
      screen.getByText("Only confirmed work costs will be included."),
    ).toBeTruthy();
  });
});

/**
 * ⛔ THE CUSTOMER'S BIGGEST COMPLAINT, VISIBLE HALF: "the 'Not counted as
 * expenses' section should look like the other sections, meaning they have
 * their own cards, with the payments associated, etc." — it used to be a bare
 * `<ul>` of title-and-amount with no way to revert a wrong exclusion.
 */
describe("ExpenseFormPage — excluded cards", () => {
  /** One deny-list-excluded group, built through the real `buildExpenseForm`. */
  function formWithExcluded() {
    return buildExpenseForm({
      proposals: [
        asProposal({
          group: {
            merchantKey: "travis perkins",
            exampleDescription: "Travis Perkins",
            lines: [
              {
                date: "2026-01-01",
                description: "TRAVIS PERKINS",
                moneyOutPence: 5_000,
              },
            ],
            totalPence: 5_000,
          },
          outcome: { kind: "never_allowable", matched: "payment on account" },
        }),
      ],
      answers: [],
      taxYear: "2025/26",
    });
  }

  function formWithTwoNeverAllowableMerchants() {
    return buildExpenseForm({
      proposals: ["payment on account", "owner drawings"].map(
        (matched, index) =>
          asProposal({
            group: {
              merchantKey: index === 0 ? "travis perkins" : "owner drawings",
              exampleDescription:
                index === 0 ? "Travis Perkins" : "Owner Drawings Ltd",
              lines: [
                {
                  date: `2026-01-0${index + 1}`,
                  description:
                    index === 0 ? "TRAVIS PERKINS" : "OWNER DRAWINGS LTD",
                  moneyOutPence: 5_000,
                },
              ],
              totalPence: 5_000,
            },
            outcome: { kind: "never_allowable", matched },
          }),
      ),
      answers: [],
      taxYear: "2025/26",
    });
  }

  it("uses a labeled chevron button to expand and collapse excluded costs in review mode", async () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formWithExcluded()}
        presentation="review"
      />,
    );

    const heading = screen.getByRole("heading", {
      name: "Not counted as expenses (1)",
    });
    const toggle = screen.getByRole("button", {
      name: "Toggle not counted as expenses",
    });
    expect(toggle.querySelector("svg.lucide-chevron-down")).not.toBeNull();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(heading);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    await userEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/If we left out a work payment/)).toBeTruthy();
    await userEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("shows excluded merchants inside category cards with a separate payment disclosure", async () => {
    const excludedForm = formWithExcluded();
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={excludedForm}
        ledgerRows={buildLedger(
          excludedForm.cards[0].groups,
          new Map(),
          new Map(),
        )}
        presentation="review"
      />,
    );

    const outerToggle = screen.getByRole("button", {
      name: "Toggle not counted as expenses",
    });
    await userEvent.click(outerToggle);
    const excluded = outerToggle.closest('[data-slot="collapsible"]');
    if (!excluded) throw new Error("expected excluded-cost section");
    const categories = excluded.querySelectorAll(
      '[data-slot="category-group"]',
    );
    expect(categories).toHaveLength(1);
    const category = categories[0] as HTMLElement;
    expect(within(category).getByText("Other work costs")).toBeTruthy();
    expect(
      category.querySelector('[data-slot="category-description"]')?.textContent,
    ).toMatch(/fines, tax payments or money you drew out/);
    expect(within(category).getByText("Travis Perkins")).toBeTruthy();

    fireEvent.click(
      within(category).getByRole("button", { name: /^Other work costs/ }),
    );
    const paymentToggle = within(excluded as HTMLElement).getByRole("button", {
      name: "View 1 payment from Travis Perkins",
    });
    expect(paymentToggle.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(paymentToggle);
    expect(paymentToggle.getAttribute("aria-expanded")).toBe("true");
    const table = within(excluded as HTMLElement).getByRole("table");
    expect(within(table).getByText("1 Jan 26")).toBeTruthy();
  });

  it("shows one shared deny-list alert above its merchants", async () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formWithTwoNeverAllowableMerchants()}
        presentation="review"
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Toggle not counted as expenses" }),
    );
    const category = screen
      .getByText("Other work costs")
      .closest('[data-slot="category-group"]') as HTMLElement | null;
    if (!category) throw new Error("expected Other work costs category");
    fireEvent.click(
      within(category).getByRole("button", { name: /^Other work costs/ }),
    );
    const alert = within(category).getByRole("note");
    expect(alert.textContent).toBe(
      "Payments that are fines, tax payments or money you drew out cannot go on a tax return. If we classified a merchant incorrectly, correct its category below.",
    );
    expect(within(category).getAllByRole("note")).toHaveLength(1);

    const firstMerchant = within(category).getByText("Travis Perkins");
    expect(
      Boolean(
        alert.compareDocumentPosition(firstMerchant) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(within(category).getAllByLabelText("Category")).toHaveLength(2);
  });

  it("renders excluded groups as cards with their payments, not as a bare list", async () => {
    const { container } = render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formWithExcluded()}
      />,
    );

    // Collapsed by default (Base UI's Collapsible.Panel does not even mount
    // its content until opened) — this is the one section with nothing
    // outstanding, so the trigger has to be opened first, exactly as a real
    // subbie would.
    await userEvent.click(screen.getByText(/Not counted as expenses/));

    const section = container.querySelector('[data-slot="excluded-expenses"]');
    if (!section) throw new Error("expected the excluded-expenses section");
    expect(
      section.querySelectorAll('[data-slot="expense-card"]').length,
    ).toBeGreaterThan(0);
    // The payment behind the card, not just its total — Aaron's condition
    // that a subbie can inspect the individual payments.
    expect(within(section as HTMLElement).getByText(/1 payment/i)).toBeTruthy();
  });

  it("lets a customer correct a deny-list card from inside the excluded section", async () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formWithExcluded()}
      />,
    );

    await userEvent.click(screen.getByText(/Not counted as expenses/));

    expect(screen.getByText(/payment on account/)).toBeTruthy();
    chooseSelectOption(screen.getByLabelText("Category"), "Materials");

    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    const call = vi.mocked(fetch).mock.calls[0];
    const body = JSON.parse((call[1] as RequestInit).body as string) as {
      answer: { questionId: string; kind: string; category: string };
    };
    expect(body.answer).toEqual({
      questionId: "deny_list_correction:travis perkins",
      kind: "deny_list_correction",
      category: "materials",
    });
  });

  /** A customer's own All personal answer must remain reversible in context. */
  it("keeps an All personal merchant in its category with zero counted", () => {
    const declinedForm = buildExpenseForm({
      proposals: [
        asProposal({
          group: {
            merchantKey: "screwfix",
            exampleDescription: "Screwfix",
            lines: [
              {
                date: "2026-01-01",
                description: "SCREWFIX",
                moneyOutPence: 2_000,
              },
            ],
            totalPence: 2_000,
          },
          outcome: {
            kind: "proposed",
            category: "materials",
            confidence: "high",
            reason: "Builders' merchant.",
          },
        }),
      ],
      answers: [
        {
          questionId: "confirm_batch:screwfix",
          kind: "confirm_batch",
          accepted: false,
          category: "materials",
        },
      ],
      taxYear: "2025/26",
    });

    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={declinedForm}
        presentation="review"
      />,
    );

    expect(screen.queryByText(/Not counted as expenses/)).toBeNull();
    const category = document.querySelector('[data-slot="category-group"]');
    if (!(category instanceof HTMLElement))
      throw new Error("expected Materials category");
    expect(
      within(category).getByRole("button", { name: /Materials, 1 merchant/ }),
    ).toBeTruthy();
    expect(within(category).getByText("Screwfix")).toBeTruthy();
    expect(
      within(category).queryByText("All personal · not counted"),
    ).toBeNull();
    const merchantHeading = category.querySelector("[data-merchant-focus]");
    expect(merchantHeading?.textContent).toContain("£0.00 counted");
    const noneForWork = within(category).getByRole("radio", {
      name: "All personal",
    });
    expect(noneForWork.getAttribute("aria-checked")).toBe("true");
  });
});

/**
 * ⛔ THE REPORTED BUG. "Selecting 'Some work' opens an extra input, but
 * clicking away closes it and the choice resets to 'All work', so the
 * amount can never be set."
 *
 * Clicking away was never the trigger — a radio group cannot even be
 * dismissed. Selecting "some" USED TO post `confirm{accepted:true}` on the
 * spot, and `priorAnswersForGroup` (lib/expense-form/build.ts) can only tell
 * SOME from ALL by whether a `group_work_amount` answer exists — which at that
 * moment it does not. So the `router.refresh()` that followed handed this
 * component a form reading "All work", the `when` gate closed, and the box
 * vanished a beat after the click.
 */

/**
 * ⚠️ THE "ANYTHING ELSE?" CARD LOST ITEMS ACROSS TWO ORDINARY VISITS. Its three
 * fields were hardcoded `answer: null`, and `commit` posts the WHOLE list
 * rebuilt from local rows while `listAnswers` is latest-wins — so a subbie who
 * saved "Site radio £45", came back and added "Ladder £120" posted
 * `items: [Ladder]` and the radio was gone, with no error and nothing on
 * screen to notice. The same null re-hid the hours field on every render, so a
 * recorded home-working figure was invisible and could only be overwritten
 * blind — and that one DOES reach the return.
 */
describe("ExpenseFormPage — the Anything else? card remembers what was said", () => {
  /** Just the always-present optional card, with answers already stored. */
  function formWith(answers: readonly Answer[]) {
    return buildExpenseForm({ proposals: [], answers, taxYear: "2025/26" });
  }

  const SAVED_ITEM: Answer = {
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
  };

  it("prefills a saved item and CARRIES IT into the next save", async () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formWith([SAVED_ITEM])}
      />,
    );

    // Visible again, rather than an empty row where the earlier answer was.
    const items = screen.getAllByLabelText("Item") as HTMLInputElement[];
    expect(items[0].value).toBe("Site radio");
    const amounts = screen.getAllByLabelText("Work cost") as HTMLInputElement[];
    expect(amounts[0].value).toBe("45");

    // A second item typed into the trailing empty row, then blurred.
    await userEvent.type(items[1], "Ladder");
    await userEvent.type(amounts[1], "120");
    await userEvent.click(screen.getByRole("heading", { level: 1 }));

    const lastCall = vi.mocked(fetch).mock.calls.at(-1);
    if (!lastCall) throw new Error("expected a POST to /api/dashboard/answers");
    const body = JSON.parse((lastCall[1] as RequestInit).body as string) as {
      answer: { items: { label: string; workPence: number }[] };
    };
    // BOTH items — the radio survives the ladder.
    expect(body.answer.items).toMatchObject([
      {
        label: "Site radio",
        group: "tools_and_equipment",
        month: "2025-09",
        workPence: 4500,
      },
      { label: "Ladder", group: "other", month: "2026-03", workPence: 12_000 },
    ]);
  });
});
describe('ExpenseFormPage — "Some work" holds its amount box open', () => {
  /**
   * ONE tools card, carrying whatever answers the case has — `[]` is the state
   * a subbie meets a new group in.
   *
   * ⚠️ NOT the specimen, deliberately. Its materials group is already
   * confirmed in full, so `priorAnswersForGroup` reads `business_use` back as
   * "All work" and the server seed legitimately OWNS that key — the one
   * case the reseed merge must let the server win. The reported bug happens on
   * an unanswered group.
   */
  function toolsForm(answers: readonly Answer[] = []) {
    return buildExpenseForm({
      proposals: [
        asProposal({
          group: {
            merchantKey: "materials",
            exampleDescription: "Travis Perkins",
            lines: [],
            totalPence: 20_000,
          },
          outcome: {
            kind: "proposed",
            category: "materials",
            confidence: "high",
            reason: "Builders' merchant.",
          },
        }),
      ],
      answers,
      taxYear: "2025/26",
    });
  }

  /**
   * The form the SERVER would hand back on the `router.refresh()` — rebuilt
   * from the answers this render actually POSTED.
   *
   * ⚠️ THE TEST IS ONLY A REGRESSION TEST BECAUSE OF THIS. A rerender with a
   * hand-fixed "identical content" form passes whether or not a POST fired, so
   * it guards the reseed merge alone and is blind to the save suppression —
   * the half the bug report is actually about. Deriving the refreshed form from
   * the fetch calls reproduces the real coupling: save a bare confirmation and
   * `priorAnswersForGroup` reads the group back as ALL, exactly as production
   * did. With nothing posted the content is identical and only the object
   * identity is new, which is the case the merge has to survive.
   */
  function formAfterPostedAnswers(alreadyStored: readonly Answer[] = []) {
    const posted = vi.mocked(fetch).mock.calls.flatMap((call) => {
      const body = JSON.parse((call[1] as RequestInit).body as string) as {
        answer?: Answer;
        answers?: readonly Answer[];
      };
      return body.answers ?? (body.answer ? [body.answer] : []);
    });
    return toolsForm([...alreadyStored, ...posted]);
  }

  /**
   * Scoped to this field's own radio group. `CHOICE_OPTIONS.toolsBusinessUse`
   * is shared with the "other" category's `business_use`, so a page-wide role
   * query is genuinely ambiguous on a fuller fixture.
   */
  function businessUse(optionName: string): HTMLElement {
    return within(
      screen.getByLabelText("Were these purchases for work?"),
    ).getByRole("radio", { name: optionName });
  }

  it("saves nothing when 'some' is chosen, and keeps the amount box open", async () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={toolsForm()}
      />,
    );

    await userEvent.click(businessUse("Some work"));

    // NOT A REFINEMENT — the whole fix. A bare "some" is not a storable state:
    // stored alone it reads back as ALL and claims the group's full total.
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.getByLabelText("How much was for work?")).toBeTruthy();
  });

  it("posts the confirmation and the amount together once an amount is entered", async () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={toolsForm()}
      />,
    );

    await userEvent.click(businessUse("Some work"));
    await userEvent.type(screen.getByLabelText("How much was for work?"), "50");
    await userEvent.tab();

    // ONE request, both members. Two requests over-claim in one order and are
    // refused in the other — see the route's `parseAnswerPair`.
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    const call = vi.mocked(fetch).mock.calls[0];
    const body = JSON.parse((call[1] as RequestInit).body as string) as {
      ownership: { kind: string; leadId: string };
      answers: { kind: string; accepted?: boolean; workPence?: number }[];
    };
    expect(body.ownership).toEqual({ kind: "session", leadId: "lead-1" });
    expect(body.answers).toHaveLength(2);
    // The confirmation FIRST, under whichever confirm kind this proposal's
    // confidence is asked under (`confirm_batch` here — it is high).
    expect(body.answers[0].kind).toMatch(/^confirm_/);
    expect(body.answers[0].accepted).toBe(true);
    expect(body.answers[1].kind).toBe("group_work_amount");
    expect(body.answers[1].workPence).toBe(5000);
  });

  // The regression this whole task exists for.
  it("keeps 'some' selected and the box open across a refresh", async () => {
    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={toolsForm()}
      />,
    );

    await userEvent.click(businessUse("Some work"));
    // A fresh server prop, as `router.refresh()` produces — rebuilt from
    // whatever was POSTED, so this fails if the bare "some" starts saving
    // again as well as if the reseed goes back to replacing the draft map.
    rerender(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formAfterPostedAnswers()}
      />,
    );

    // `aria-checked`, never `.checked`: Base UI puts the role and the state on
    // a `<span>`, not on the hidden native input, so `.checked` has no runtime
    // backing there and produces an assertion that cannot fail.
    expect(businessUse("Some work").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByLabelText("How much was for work?")).toBeTruthy();
  });

  /**
   * ⛔ THE SYMPTOM SURVIVED THE FIRST FIX, and the rule meant to be safe was
   * why. "The server wins on every key it has an answer for" reads a draft made
   * ONE INTERACTION AGO as stale, so on a group already stored as ALL —
   * a confirmation with no amount — the reported reset came straight back:
   * pick "Some work" (saves nothing, by design), let ANY other card's save
   * fire `router.refresh()`, and the seed still says "all" because that is what
   * is stored. On a page of eleven cards that is not a corner, it is the
   * ordinary way through.
   *
   * "Stale" now means "not touched since the last successful save".
   */
  it("keeps a fresh 'some' on a group already stored as ALL, across another card's save", async () => {
    const storedAll: Answer = {
      questionId: "confirm_batch:materials",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    };
    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={toolsForm([storedAll])}
      />,
    );
    // `ready_for_draft` from the stored confirmation, so its category starts
    // collapsed and the panel is not mounted until it is opened.
    await openCategory(/Tools & materials/);
    // The premise: a confirmation with no amount reads back as ALL, so this is
    // a group whose key the server genuinely has an answer for.
    expect(businessUse("All work").getAttribute("aria-checked")).toBe("true");

    await userEvent.click(businessUse("Some work"));
    expect(screen.getByLabelText("How much was for work?")).toBeTruthy();

    // AN UNRELATED SAVE, on the "Anything else?" card — the refresh the
    // customer never asked for and cannot avoid. Nothing about the materials
    // group is posted here.
    const items = screen.getAllByLabelText("Item") as HTMLInputElement[];
    await userEvent.type(items[0], "Ladder");
    await userEvent.click(screen.getByRole("heading", { level: 1 }));
    await waitFor(() => {
      expect(refresh).toHaveBeenCalled();
    });

    rerender(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formAfterPostedAnswers([storedAll])}
      />,
    );

    expect(businessUse("Some work").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByLabelText("How much was for work?")).toBeTruthy();
  });

  it("lets the server win over a draft nobody has touched since it was saved", async () => {
    // The property the merge must NOT lose. This draft is seeded from stored
    // answers and untouched in this render — genuinely stale — so whatever the
    // server's next rebuild says for that key wins, and takes the revealed
    // amount box with it.
    const confirm: Answer = {
      questionId: "confirm_batch:materials",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    };
    const amount: Answer = {
      questionId: "group_work_amount:materials",
      kind: "group_work_amount",
      merchantKey: "materials",
      workPence: 5_000,
    };
    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={toolsForm([confirm, amount])}
      />,
    );
    // `ready_for_draft` from the stored pair, so open its category first. The
    // group stays open across the rerender below — `CategoryCardGroup` seeds
    // its open state once per mount and never re-derives it from `cards`,
    // which is what keeps an answered card from collapsing under the subbie.
    await openCategory(/Tools & materials/);
    // Confirmation PLUS an amount is what `priorAnswersForGroup` reads back as
    // SOME — the seeded draft this test then leaves alone.
    expect(businessUse("Some work").getAttribute("aria-checked")).toBe("true");

    rerender(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={toolsForm([confirm])}
      />,
    );

    expect(businessUse("All work").getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByLabelText("How much was for work?")).toBeNull();
  });

  /**
   * ⚠️ THE DEMOTED-ANSWER CASE, which the first merge got wrong in the other
   * direction. When a group's lines change, `splitByScope` demotes its answers
   * to `field.suggestion` and `field.answer` becomes null — so the key leaves
   * the seed. Preserving an untouched draft through that showed "you previously
   * said X — this group has changed, please check it again" above a control
   * already showing X, with the old figure sitting in the money box for a blur
   * to re-post against the new scope. The form's own rule is that a suggestion
   * is never preselected as a fact.
   */
  it("drops a demoted answer's draft rather than showing it as a value again", async () => {
    const line = {
      date: "2026-01-01",
      description: "TRAVIS PERKINS",
      moneyOutPence: 10_000,
    };
    // Partial-work selection requires at least two transactions.
    const lines = [line, { ...line, date: "2026-01-02" }];
    const proposal = asProposal({
      group: {
        merchantKey: "materials",
        exampleDescription: "TRAVIS PERKINS",
        lines,
        totalPence: 20_000,
      },
      outcome: {
        kind: "proposed",
        category: "materials",
        confidence: "high",
        reason: "Builders' merchant.",
      },
    });
    const stored: readonly Answer[] = [
      {
        questionId: "confirm_batch:materials",
        kind: "confirm_batch",
        accepted: true,
        category: "materials",
      },
      {
        questionId: "group_work_amount:materials",
        kind: "group_work_amount",
        merchantKey: "materials",
        workPence: 5_000,
      },
    ];
    /**
     * The page's own composition: `splitByScope` first, then
     * `buildExpenseForm` over the in-scope half with the stale half passed
     * through as each field's suggestion — so `digest` decides whether these
     * answers apply or are merely offered.
     */
    function formScopedTo(digest: string) {
      const { inScope, stale } = splitByScope(
        stored,
        [proposal],
        new Map(stored.map((a) => [a.questionId, digest])),
      );
      return buildExpenseForm({
        proposals: [proposal],
        answers: inScope,
        staleAnswers: stale,
        taxYear: "2025/26",
      });
    }

    const applied = formScopedTo(scopeDigest(lineKeys(lines)));
    const demoted = formScopedTo(scopeDigest(["an-earlier-transaction"]));
    // Both premises checked, or this test proves nothing: the first form really
    // applies the answers, the second really demotes them.
    const appliedField = applied.cards
      .find((c) => c.id === "materials")
      ?.fields.find((f) => f.id === "business_use");
    const demotedField = demoted.cards
      .find((c) => c.id === "materials")
      ?.fields.find((f) => f.id === "business_use");
    expect(appliedField?.answer).not.toBeNull();
    expect(demotedField?.answer).toBeNull();
    expect(demotedField?.suggestion).not.toBeNull();

    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={applied}
      />,
    );
    // `ready_for_draft` from the applied answers, so its category is collapsed
    // on mount; it stays open across the rerender below.
    await openCategory(/Tools & materials/);
    expect(businessUse("Some work").getAttribute("aria-checked")).toBe("true");

    rerender(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={demoted}
      />,
    );

    // NOTHING preselected, and no money box carrying the old figure.
    for (const option of ["All work", "Some work", "All personal"]) {
      expect(businessUse(option).getAttribute("aria-checked")).toBe("false");
    }
    expect(screen.queryByLabelText("How much was for work?")).toBeNull();
  });
});

/**
 * Task 14: Rich's spec §6.1 order — open → your questions → held →
 * "Anything else?" → excluded. It used to render first, inside `openCards`.
 */
describe("ExpenseFormPage — section order", () => {
  it("puts 'Anything else?' last, immediately before the excluded section", () => {
    // The specimen's own open + held cards, PLUS an excluded one, so every
    // bucket this order spans is actually present — a fixture missing a
    // bucket would prove nothing about where the boundary falls.
    const fullForm = buildExpenseForm({
      proposals: [
        ...specimenProposals(),
        asProposal({
          group: {
            merchantKey: "travis perkins",
            exampleDescription: "Travis Perkins",
            lines: [
              {
                date: "2026-01-01",
                description: "TRAVIS PERKINS",
                moneyOutPence: 5_000,
              },
            ],
            totalPence: 5_000,
          },
          outcome: { kind: "never_allowable", matched: "payment on account" },
        }),
      ],
      answers: specimenAnswers(),
      knownVehicles: [SPECIMEN_VAN],
      taxYear: "2025/26",
      isSpecimen: true,
    });

    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={fullForm}
      />,
    );

    // `data-card-id` marks a mounted card; `data-slot="excluded-expenses"`
    // marks the excluded section's OWN wrapper, which renders (collapsed)
    // whether or not it has been opened — unlike its cards, which Base UI's
    // Collapsible does not mount until then.
    const order = Array.from(
      document.querySelectorAll(
        '[data-card-id], [data-slot="excluded-expenses"]',
      ),
    ).map((el) => el.getAttribute("data-card-id") ?? "excluded");
    expect(order.indexOf("additional_expenses")).toBe(
      order.indexOf("excluded") - 1,
    );
  });
});

/**
 * Task 16: "Confirm answers" said nothing was outstanding for one beat and
 * then the message vanished on the button's OWN refresh — indistinguishable
 * from a dead button — and pressing it gave no route to the actual
 * questions.
 */
describe("ExpenseFormPage — the outstanding message persists, and focus moves", () => {
  /**
   * `count` merchant groups, none yet confirmed — each a `needs_answer` card.
   *
   * ⚠️ CARRIES A REAL TRANSACTION LINE, deliberately — `lines: []` used to
   * make `GroupLines` return `null` (its own documented invariant: "production
   * groups always have at least one line"), which hid the "See the N
   * payments" disclosure button that renders BEFORE every card's field
   * controls. A focus-move test built on an empty-lines fixture passes by
   * ACCIDENT of that omission, not because the focus target is correct — see
   * the round-1 review finding. One real line reproduces the actual DOM order.
   */
  function formWithOutstanding(count: number) {
    const proposals = Array.from({ length: count }, (_, i) =>
      asProposal({
        group: {
          merchantKey: `merchant-${i}`,
          exampleDescription: `MERCHANT ${i}`,
          lines: [
            {
              date: "2026-01-01",
              description: `MERCHANT ${i} PAYMENT`,
              moneyOutPence: 1_000,
            },
          ],
          totalPence: 1_000,
        },
        outcome: {
          kind: "proposed",
          category: "materials",
          confidence: "high",
          reason: "Test merchant.",
        },
      }),
    );
    return buildExpenseForm({ proposals, answers: [], taxYear: "2025/26" });
  }

  /** The same `count` groups, each confirmed "all for work" — ready_for_draft. */
  function formAllAnswered(count: number) {
    const proposals = Array.from({ length: count }, (_, i) =>
      asProposal({
        group: {
          merchantKey: `merchant-${i}`,
          exampleDescription: `MERCHANT ${i}`,
          lines: [
            {
              date: "2026-01-01",
              description: `MERCHANT ${i} PAYMENT`,
              moneyOutPence: 1_000,
            },
          ],
          totalPence: 1_000,
        },
        outcome: {
          kind: "proposed",
          category: "materials",
          confidence: "high",
          reason: "Test merchant.",
        },
      }),
    );
    const answers: Answer[] = proposals.map((_, i) => ({
      questionId: `confirm_batch:merchant-${i}`,
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    }));
    return buildExpenseForm({ proposals, answers, taxYear: "2025/26" });
  }

  it("keeps the outstanding-questions message visible across a refresh", async () => {
    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formWithOutstanding(6)}
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: FORM_COPY.confirm }),
    );
    expect(
      screen.getByText(FORM_COPY.stillOutstandingOther.replace("{count}", "6")),
    ).toBeTruthy();

    // A FRESH server prop, exactly what `router.refresh()` produces — same
    // content, new object identity. This is the regression: the old code
    // cleared the flag in the reseed branch, so the message vanished here.
    rerender(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formWithOutstanding(6)}
      />,
    );
    expect(
      screen.getByText(FORM_COPY.stillOutstandingOther.replace("{count}", "6")),
    ).toBeTruthy();
  });

  it("clears the message once nothing is outstanding", async () => {
    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formWithOutstanding(6)}
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: FORM_COPY.confirm }),
    );
    expect(screen.getByRole("status")).toBeTruthy();

    // The genuine "answers landed" case — a fresh form with nothing left in
    // `yourCards`. `showOutstanding` is DERIVED from this, not a second flag
    // to clear by hand.
    rerender(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formAllAnswered(6)}
      />,
    );
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("moves focus to the first card's own control, past its payment-list disclosure", async () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formWithOutstanding(6)}
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: FORM_COPY.confirm }),
    );

    // BY ID, not "the first card in the outstanding section" — there is no
    // such section now that cards bucket by category, and the button names
    // its target card instead of taking a positional one.
    const first = document.querySelector('[data-card-id="merchant-0"]');
    if (!first) throw new Error("expected the first outstanding card");
    expect(first.contains(document.activeElement)).toBe(true);
    // ⚠️ THE ASSERTION THAT DISTINGUISHES THIS FROM THE ROUND-1 BUG. With a
    // real transaction line on the group (see `formWithOutstanding`'s own
    // doc), `GroupLines` renders its "See the N payments" disclosure
    // `<button>` BEFORE the field controls — an unscoped "first focusable
    // element" query lands there, which is not a control the customer can
    // answer. The materials card's three-option `business_use` field renders
    // as a `RadioGroup`, so the real target carries `role="radio"`.
    expect(document.activeElement?.getAttribute("role")).toBe("radio");
    // And explicitly NOT the disclosure button, named for the merchant.
    expect(document.activeElement?.textContent).not.toMatch(/See the/);
  });

  /**
   * ⛔ THE FIXTURE ABOVE CANNOT TELL THE RIGHT IMPLEMENTATION FROM THE WRONG
   * ONE. `formWithOutstanding(6)` makes all six cards `needs_answer`, so "the
   * first card still owed" and "the first card on the page" are the SAME
   * element and a positional `querySelector('[data-card-id]')` — the exact
   * mistake the button's own comment exists to rule out — passes it. This one
   * puts an ANSWERED card first, opens it the way a subbie reviewing their own
   * work would, and so separates the two.
   */
  it("skips an answered card above it and focuses the first one still owed", async () => {
    const proposals = [0, 1].map((i) =>
      asProposal({
        group: {
          merchantKey: `merchant-${i}`,
          exampleDescription: `MERCHANT ${i}`,
          lines: [
            {
              date: "2026-01-01",
              description: `MERCHANT ${i} PAYMENT`,
              moneyOutPence: 1_000,
            },
          ],
          totalPence: 1_000,
        },
        outcome: {
          kind: "proposed",
          category: "materials",
          confidence: "high",
          reason: "Test merchant.",
        },
      }),
    );
    // Only merchant-0 confirmed, so it is `ready_for_draft` and merchant-1 is
    // still `needs_answer` — both in the one `tools_materials` category, in
    // that order.
    const mixed = buildExpenseForm({
      proposals,
      answers: [
        {
          questionId: "confirm_batch:merchant-0",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
      ],
      taxYear: "2025/26",
    });
    expect(mixed.cards.find((c) => c.id === "merchant-0")?.status).toBe(
      "ready_for_draft",
    );
    expect(mixed.cards.find((c) => c.id === "merchant-1")?.status).toBe(
      "needs_answer",
    );

    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={mixed}
      />,
    );

    // The answered merchant's own section seeds CLOSED (its card needs
    // nothing), so open it first — otherwise Base UI never mounts its card and
    // the positional implementation would reach merchant-1 by accident,
    // leaving the test just as blind as the one above.
    const answeredRow = screen.getByRole("button", {
      name: /^MERCHANT 0/,
    });
    await userEvent.click(answeredRow);
    const answeredCard = document.querySelector('[data-card-id="merchant-0"]');
    const owedCard = document.querySelector('[data-card-id="merchant-1"]');
    if (!answeredCard || !owedCard) throw new Error("expected both cards");
    // The premise the whole test rests on: the answered card really is FIRST
    // in the document, so "first card on the page" is the wrong answer.
    expect(
      answeredCard.compareDocumentPosition(owedCard) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await userEvent.click(
      screen.getByRole("button", { name: FORM_COPY.confirm }),
    );

    expect(owedCard.contains(document.activeElement)).toBe(true);
    expect(answeredCard.contains(document.activeElement)).toBe(false);
    // Still the real control, not the payment disclosure.
    expect(document.activeElement?.getAttribute("role")).toBe("radio");
  });

  it("falls back to the category row when the outstanding card is collapsed away", async () => {
    // ⚠️ A SUBBIE CAN COLLAPSE THE CATEGORY, and Base UI then unmounts the
    // card, so there is nothing inside it to focus. The press would do
    // visibly nothing, which is the dead-button report this focus move exists
    // to answer.
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formWithOutstanding(6)}
      />,
    );

    const categoryRow = screen.getByRole("button", {
      name: /^Tools & materials/,
    });
    expect(categoryRow.hasAttribute("data-panel-open")).toBe(true);
    await userEvent.click(categoryRow);
    expect(categoryRow.hasAttribute("data-panel-open")).toBe(false);
    // The premise: no card is mounted INSIDE ANY GROUP now. Scoped, because
    // "Anything else?" renders in its own slot and is always on the page.
    expect(
      document.querySelector('[data-slot="category-group"] [data-card-id]'),
    ).toBeNull();

    await userEvent.click(
      screen.getByRole("button", { name: FORM_COPY.confirm }),
    );

    // One keystroke from the work, and it scrolls there — rather than focus
    // staying on a button that appears to have done nothing.
    expect(document.activeElement).toBe(categoryRow);
  });

  it("keeps the button enabled with work still outstanding", async () => {
    // Rich's customer asked whether the button should be disabled instead.
    // It must stay enabled — see the button's own comment for why — so a
    // press still reaches the refresh and the focus move above.
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formWithOutstanding(6)}
      />,
    );

    const button = screen.getByRole("button", { name: FORM_COPY.confirm });
    expect(button.hasAttribute("disabled")).toBe(false);
  });
});

/**
 * ⛔ THE JUMP. Cards used to bucket by `card.status`, so saving an answer moved
 * the card between two rendered sections: `router.refresh()` handed down a
 * form where the card was `ready_for_draft` instead of `needs_answer`, it left
 * the "things to check" section, reappeared in the open list further up the
 * page, and the control the subbie had just used was somewhere else entirely.
 * Bucketing by `presentationCategory` fixes it at the cause: the classifier
 * decides a card's category and no answer can change it.
 */
describe("ExpenseFormPage — answering a card does not move it", () => {
  function materialsForm(answers: readonly Answer[]) {
    return buildExpenseForm({
      proposals: twoMaterialsProposals(),
      answers,
      taxYear: "2025/26",
    });
  }

  /**
   * The two tools merchants with a CLOTHING one BETWEEN them, which is what
   * `build.ts` does in real life: it emits cards in proposal order, so
   * categories interleave. Ordering the groups by their first surviving card
   * is only detectable on a fixture shaped like this.
   */
  function interleavedForm(answers: readonly Answer[]) {
    const [travis, screwfix] = twoMaterialsProposals();
    return buildExpenseForm({
      proposals: [
        screwfix,
        asProposal({
          group: {
            merchantKey: "arco",
            exampleDescription: "ARCO",
            lines: [
              {
                date: "2026-01-08",
                description: "ARCO",
                moneyOutPence: 9_000,
              },
            ],
            totalPence: 9_000,
          },
          outcome: {
            kind: "proposed",
            category: "protective_clothing",
            confidence: "high",
            reason: "Safety workwear.",
          },
        }),
        travis,
      ],
      answers,
      taxYear: "2025/26",
    });
  }

  /**
   * Screwfix confirmed. Neither category needs customer apportionment, so the
   * confirmation alone mints a claim and takes the card to `ready_for_draft` —
   * the exact status flip a save produces in production.
   */
  const SCREWFIX_CONFIRMED: Answer = {
    questionId: "confirm_batch:screwfix",
    kind: "confirm_batch",
    accepted: true,
    category: "tools_and_equipment",
  };

  function statusOf(form: ReturnType<typeof materialsForm>, id: string) {
    return form.cards.find((card) => card.id === id)?.status;
  }

  it("keeps an answered card under the SAME category group node across the refresh", () => {
    const before = materialsForm([]);
    const after = materialsForm([SCREWFIX_CONFIRMED]);
    // Both premises checked, or this test proves nothing: the save really does
    // flip the status, and it really does leave the category alone.
    expect(statusOf(before, "screwfix")).toBe("needs_answer");
    expect(statusOf(after, "screwfix")).toBe("ready_for_draft");
    expect(
      after.cards.find((card) => card.id === "screwfix")?.presentationCategory,
    ).toBe(
      before.cards.find((card) => card.id === "screwfix")?.presentationCategory,
    );

    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={before}
      />,
    );

    const groupBefore = document
      .querySelector('[data-card-id="screwfix"]')
      ?.closest('[data-slot="category-group"]');
    expect(groupBefore).toBeTruthy();

    // The fresh server prop `router.refresh()` produces.
    rerender(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={after}
      />,
    );

    const groupAfter = document
      .querySelector('[data-card-id="screwfix"]')
      ?.closest('[data-slot="category-group"]');

    // `toBe`, because the requirement IS node identity: the card must not
    // change DOM parent. ⚠️ Do not read more into the matcher than that. Both
    // mutations tried (bucket by `card.status`; re-derive the group's open
    // state every render) leave `groupAfter` UNDEFINED rather than an
    // equivalent node, so `toEqual` would have failed those too — `toBe` is
    // the honest statement of the rule here, not a mutation-proven upgrade
    // over `toEqual`.
    expect(groupAfter).toBe(groupBefore);
  });

  /**
   * ⛔ THE BYSTANDER. Answering "not a business cost" pushes that group to
   * `excluded` (lib/live-questions/apply.ts), which this page renders in a
   * separate slot — correct, and the answered card moving there is the
   * feedback the answer earns. What is NOT correct is what that did to the
   * merchant BESIDE it: the category dropped from two cards to one, the
   * group's children flipped from a keyed `MerchantSection` array to a bare
   * card, React unmounted the subtree, and a card nobody touched was destroyed
   * and rebuilt.
   */
  it("does not remount the sibling when the other merchant in its category is excluded", () => {
    const before = materialsForm([]);
    // ⚠️ THE FIRST CARD IS THE ONE DECLINED, deliberately. `applyAnswers`
    // pushes travis-perkins to `excluded`, so the SURVIVOR shifts from index 1
    // to index 0 — which is what also makes this test kill a `key={i}`
    // implementation. Declining the second card leaves the survivor at index 0
    // either way, and index keys would sail through.
    const after = materialsForm([
      {
        questionId: "confirm_batch:travis-perkins",
        kind: "confirm_batch",
        accepted: false,
        category: "materials",
      },
    ]);
    // Premises: the decline really excludes travis-perkins, and screwfix is
    // genuinely untouched by it.
    expect(statusOf(before, "travis-perkins")).toBe("needs_answer");
    expect(statusOf(after, "travis-perkins")).toBe("excluded");
    expect(statusOf(after, "screwfix")).toBe(statusOf(before, "screwfix"));

    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={before}
      />,
    );
    const siblingBefore = document.querySelector('[data-card-id="screwfix"]');
    const groupBefore = siblingBefore?.closest('[data-slot="category-group"]');
    expect(siblingBefore).toBeTruthy();
    // Or the identity assertions below could both pass on `undefined`.
    expect(groupBefore).toBeTruthy();

    rerender(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={after}
      />,
    );

    const siblingAfter = document.querySelector('[data-card-id="screwfix"]');

    // ⚠️ THE CARD'S OWN NODE, and this is the assertion that bites. Its
    // `closest('[data-slot="category-group"]')` is asserted below too, because
    // that is the stated requirement — but on its own it is VACUOUS here:
    // measured against the ternary, the group root survives its child's
    // remount unchanged, so that line passes under the broken implementation.
    // Only the card node distinguishes them.
    // (`toEqual` also fails against that mutation — the rebuilt card is not
    // deeply equal either — so this is not a toBe-over-toEqual claim.)
    expect(siblingAfter).toBe(siblingBefore);
    expect(siblingAfter?.closest('[data-slot="category-group"]')).toBe(
      groupBefore,
    );
  });

  /**
   * ⛔ AND THE SAME THING IN THE OTHER DIRECTION, which is reachable and was
   * left live for a round. `applyAnswers` is last-write-wins, so re-answering
   * the same `confirm_batch` with `accepted: true` un-excludes the group and
   * returns it to its category. A one-card category then GAINS a second, and
   * any implementation where the wrapper's element type depends on the count
   * rebuilds the card that was already there.
   */
  it("does not remount the existing card when its category gains a merchant", () => {
    const declined = {
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: false,
      category: "tools_and_equipment",
    } as const;
    // ONE card in the category (screwfix sits in the excluded slot)...
    const before = materialsForm([declined]);
    // ...then the customer puts that decline right, and it comes back.
    const after = materialsForm([{ ...declined, accepted: true }]);
    expect(statusOf(before, "screwfix")).toBe("excluded");
    expect(statusOf(after, "screwfix")).not.toBe("excluded");

    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={before}
      />,
    );
    // The premise that makes this the GAIN case: exactly one card in the
    // group beforehand, so it is the flattened shape.
    const existingBefore = document.querySelector(
      '[data-card-id="travis-perkins"]',
    );
    expect(existingBefore).toBeTruthy();
    const group = existingBefore?.closest('[data-slot="category-group"]');
    expect(group).toBeTruthy();
    expect(group?.querySelectorAll('[data-slot="expense-card"]')).toHaveLength(
      1,
    );

    rerender(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={after}
      />,
    );

    // Two merchants now, so the category really did gain one and the row is
    // no longer the flattened shape. ⚠️ Counted as SECTIONS, not as cards:
    // the returning merchant is `ready_for_draft`, so its own section seeds
    // closed and Base UI does not mount its card — which is correct, and
    // would make a card count read 1 against a working implementation.
    expect(
      group?.querySelectorAll('[data-slot="merchant-section"]'),
    ).toHaveLength(2);
    expect(document.querySelector('[data-card-id="travis-perkins"]')).toBe(
      existingBefore,
    );
  });

  /** A decline changes the amount, not the merchant's category or row. */
  it("keeps both merchant rows in their category when one becomes All personal", async () => {
    const confirmed = {
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: true,
      category: "tools_and_equipment",
    } as const;
    const before = materialsForm([confirmed]);
    const after = materialsForm([
      confirmed,
      {
        questionId: "confirm_batch:travis-perkins",
        kind: "confirm_batch",
        accepted: false,
        category: "materials",
      },
    ]);
    expect(statusOf(before, "screwfix")).toBe("ready_for_draft");
    expect(statusOf(after, "travis-perkins")).toBe("excluded");

    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={before}
      />,
    );
    // The answered Screwfix panel starts closed, while both merchant rows exist.
    expect(document.querySelector('[data-card-id="screwfix"]')).toBeNull();
    expect(
      document.querySelectorAll('[data-slot="merchant-section"]'),
    ).toHaveLength(2);

    rerender(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={after}
      />,
    );

    expect(
      document.querySelectorAll('[data-slot="merchant-section"]'),
    ).toHaveLength(2);
    expect(document.querySelector('[data-card-id="screwfix"]')).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: /Screwfix, answered/i }),
    );
    expect(document.querySelector('[data-card-id="screwfix"]')).not.toBeNull();
  });

  it("keeps an answered merchant mounted when a neighbor's All personal answer is reversed", async () => {
    const declined = {
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: false,
      category: "tools_and_equipment",
    } as const;
    const confirmedTravis = {
      questionId: "confirm_batch:travis-perkins",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    } as const;
    const before = materialsForm([declined, confirmedTravis]);
    const after = materialsForm([
      { ...declined, accepted: true },
      confirmedTravis,
    ]);
    expect(statusOf(before, "travis-perkins")).toBe("ready_for_draft");
    expect(statusOf(before, "screwfix")).toBe("excluded");
    expect(statusOf(after, "screwfix")).not.toBe("excluded");

    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={before}
      />,
    );
    // The category and merchant panels start closed because both answers are
    // settled. Opening Travis proves the same row survives Screwfix's change.
    await openCategory(/Tools & materials/);
    await userEvent.click(
      screen.getByRole("button", { name: /TRAVIS PERKINS, answered/i }),
    );
    const existing = document.querySelector('[data-card-id="travis-perkins"]');
    expect(existing).not.toBeNull();

    rerender(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={after}
      />,
    );

    // The category retains both rows, and the card the subbie opened stays put.
    expect(document.querySelector('[data-card-id="travis-perkins"]')).toBe(
      existing,
    );
  });

  /**
   * ⛔ ONE LEVEL UP FROM THE CARD JUMP, AND THE REMOUNT TESTS CANNOT SEE IT.
   * React reorders keyed children by MOVING nodes, so every `toBe` above
   * survives while the page visibly re-sorts. `build.ts` interleaves
   * categories, so ordering the groups by their first SURVIVING card let a
   * decline lift a category the subbie never touched above one they did.
   */
  it("does not re-order the categories when a card is declined", () => {
    const declined = {
      questionId: "confirm_batch:screwfix",
      kind: "confirm_batch",
      accepted: false,
      category: "tools_and_equipment",
    } as const;
    const before = interleavedForm([]);
    const after = interleavedForm([declined]);
    // The premise: the declined card is the FIRST of its category and the
    // FIRST card overall, so its category leads the page until it goes.
    expect(before.cards[0]?.id).toBe("screwfix");
    expect(statusOf(after, "screwfix")).toBe("excluded");
    // And its category survives, through the later Travis Perkins card — or
    // the group would legitimately disappear and prove nothing.
    expect(statusOf(after, "travis-perkins")).not.toBe("excluded");

    const { rerender } = render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={before}
      />,
    );
    const namesBefore = Array.from(
      document.querySelectorAll('[data-slot="category-group"]'),
    ).map((el) => el.querySelector("span")?.textContent);
    // ⚠️ THE NAMES MUST BE REAL AND DISTINCT, or the comparison below is
    // vacuous: `[undefined, undefined]` equals `[undefined, undefined]`, and
    // so does `["Tools & materials", "Tools & materials"]` in either order.
    expect(namesBefore.length).toBeGreaterThan(1);
    expect(new Set(namesBefore).size).toBe(namesBefore.length);
    for (const name of namesBefore) {
      expect(typeof name).toBe("string");
      expect(name).not.toBe("");
    }

    rerender(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={after}
      />,
    );

    const namesAfter = Array.from(
      document.querySelectorAll('[data-slot="category-group"]'),
    ).map((el) => el.querySelector("span")?.textContent);
    // ⚠️ THE SEQUENCE, read off the rendered headings. Node identity is blind
    // here: React moves the same nodes into a new order.
    expect(namesAfter).toEqual(namesBefore);
  });

  it("renders at most one group per category, and never one for the cross-category slots", () => {
    const f = form();
    render(
      <ExpenseFormPage ownership={{ kind: "token", token: "tok" }} form={f} />,
    );

    const groups = document.querySelectorAll('[data-slot="category-group"]');
    const categories = new Set(
      f.cards
        .filter(
          (card) =>
            card.status !== "excluded" && card.id !== "additional_expenses",
        )
        .map((card) => card.presentationCategory),
    );
    expect(groups.length).toBe(categories.size);
    expect(groups.length).toBeGreaterThan(0);

    // "Anything else?" keeps its own slot OUTSIDE every group: it is any cost
    // the statements missed, so filing it under one category would say
    // something untrue about it.
    const anythingElse = document.querySelector(
      '[data-card-id="additional_expenses"]',
    );
    expect(anythingElse).toBeTruthy();
    expect(anythingElse?.closest('[data-slot="category-group"]')).toBeNull();
  });

  /**
   * ⛔ REGRESSION GUARDS FOR THE TWO BRANCHES THIS WORK MUST NOT TOUCH. Both
   * return before the `cards` render, and neither has the jump: the sweep is a
   * one-card wizard and the interview is the single "Anything else?" card, so
   * grouping either would wrap one card in a collapsible for nothing.
   */
  it("leaves the sweep presentation ungrouped", () => {
    // MEDIUM confidence, or `statementSweepCards` returns nothing and this
    // asserts the absence of a group on an empty render.
    const swept = buildExpenseForm({
      proposals: [
        asProposal({
          group: {
            merchantKey: "small",
            exampleDescription: "SMALL SHOP",
            lines: [
              {
                date: "2026-01-01",
                description: "SMALL SHOP",
                moneyOutPence: 1_000,
              },
            ],
            totalPence: 1_000,
          },
          outcome: {
            kind: "proposed",
            category: "materials",
            confidence: "medium",
            reason: "Shop.",
          },
        }),
      ],
      answers: [],
      taxYear: "2025/26",
    });
    expect(statementSweepCards(swept)).toHaveLength(1);

    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={swept}
        presentation="sweep"
      />,
    );

    // The branch really rendered its card...
    expect(document.querySelector("[data-card-id]")).toBeTruthy();
    // ...and wrapped it in nothing.
    expect(document.querySelector('[data-slot="category-group"]')).toBeNull();
  });

  it("leaves the interview presentation ungrouped", () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={form()}
        presentation="interview"
      />,
    );

    // The one card this branch exists to show, and no wrapper around it.
    expect(
      document.querySelector('[data-card-id="additional_expenses"]'),
    ).toBeTruthy();
    expect(document.querySelector('[data-slot="category-group"]')).toBeNull();
  });
});

it("hides settled van setup when Not sorted has no van merchants", async () => {
  const complete = buildExpenseForm({
    proposals: [],
    answers: [
      { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles: [] },
    ],
    taxYear: "2025/26",
  });
  render(
    <ExpenseFormPage
      ownership={{ kind: "token", token: "tok" }}
      form={complete}
      presentation="review"
      vanSetup={{
        van: null,
        decided: true,
        privateUsePercent: null,
        details: null,
        taxYear: "2025/26",
      }}
    />,
  );
  expect(document.getElementById("review-van")?.hidden).toBe(false);
  await userEvent.click(screen.getByRole("button", { name: "Not sorted (0)" }));
  expect(document.getElementById("review-van")?.hidden).toBe(true);
});

it("uses the same confirmation action and styling from the summary and footer", async () => {
  const complete = buildExpenseForm({
    proposals: [],
    answers: [
      { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles: [] },
    ],
    taxYear: "2025/26",
  });
  render(
    <QuestionsFormNavigation>
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={complete}
        presentation="review"
        nextStepHref="/upload/tok/return"
      />
      <div data-testid="confirm-footer">
        <ConfirmAnswersButton />
      </div>
    </QuestionsFormNavigation>,
  );
  const buttons = screen.getAllByRole("button", { name: "Confirm answers" });
  expect(buttons).toHaveLength(2);
  expect(buttons[0].className).toBe(buttons[1].className);
  expect(buttons[0].getAttribute("data-size")).toBe(
    buttons[1].getAttribute("data-size"),
  );
  await userEvent.click(buttons[0]);
  await userEvent.click(buttons[1]);
  expect(push.mock.calls).toEqual([
    ["/upload/tok/return"],
    ["/upload/tok/return"],
  ]);
});

it("keeps footer confirmation on Questions when answers are unfinished", async () => {
  render(
    <QuestionsFormNavigation>
      <ExpenseFormPage
        ownership={{ kind: "token", token: "tok" }}
        form={form()}
        presentation="review"
      />
      <div data-testid="confirm-footer">
        <ConfirmAnswersButton />
      </div>
    </QuestionsFormNavigation>,
  );
  await userEvent.click(
    within(screen.getByTestId("confirm-footer")).getByRole("button", {
      name: "Confirm answers",
    }),
  );
  expect(push).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toContain("Form");
});

it("keeps unfinished van details visible under Not sorted", async () => {
  const complete = buildExpenseForm({
    proposals: [],
    answers: [
      { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles: [] },
    ],
    taxYear: "2025/26",
  });
  render(
    <ExpenseFormPage
      ownership={{ kind: "token", token: "tok" }}
      form={complete}
      presentation="review"
      vanSetup={{
        van: SPECIMEN_VAN,
        decided: true,
        privateUsePercent: 0,
        details: null,
        taxYear: "2025/26",
      }}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Not sorted (0)" }));
  expect(document.getElementById("review-van")?.hidden).toBe(false);
});

it("keeps paid review search and payment disclosures usable while inputs stay locked", async () => {
  const proposals = twoMaterialsProposals();
  render(
    <RevisionProvider
      revisionId={null}
      editable={false}
      disableControls={false}
    >
      <ExpenseFormPage
        presentation="review"
        ledgerRows={buildLedger(
          proposals.map((p) => p.group),
          new Map(proposals.map((p) => [p.group.merchantKey, p])),
          new Map(),
        )}
        form={buildExpenseForm({ proposals, answers: [], taxYear: "2025/26" })}
        ownership={{ kind: "token", token: "private" }}
      />
    </RevisionProvider>,
  );
  const search = screen.getByLabelText("Search merchants");
  expect((search as HTMLInputElement).disabled).toBe(false);
  const reveal = screen.getAllByRole("button", { name: /View .* payment/ })[0];
  expect(reveal.matches(":disabled")).toBe(false);
  await userEvent.click(reveal);
  for (const checkbox of screen.getAllByRole("checkbox"))
    expect(checkbox.getAttribute("aria-disabled")).toBe("true");
  expect(vi.mocked(fetch)).not.toHaveBeenCalled();
});

// A pending network response must not hold the already-loaded van merchants.
describe("immediate van payments", () => {
  it.each(["unanswered", "no"] as const)(
    "reveals prepared payments before saving a previously %s roster",
    async (previous) => {
      const proposals = [
        asProposal({
          group: {
            merchantKey: "shell",
            exampleDescription: "SHELL FILLING STATION",
            totalPence: 7350,
            lines: [
              {
                date: "2025-04-12",
                description: "SHELL FILLING STATION",
                moneyOutPence: 7350,
              },
            ],
          },
          outcome: {
            kind: "proposed",
            category: "motor_and_fuel",
            confidence: "high",
            reason: "Fuel",
          },
        }),
      ];
      const saved = buildExpenseForm({
        proposals,
        answers:
          previous === "no"
            ? [
                {
                  questionId: "vehicle_roster",
                  kind: "vehicle_roster",
                  vehicles: [],
                },
              ]
            : [],
        knownVehicles: [],
        taxYear: "2025/26",
      });
      vi.mocked(fetch).mockImplementation(() => new Promise(() => {}));
      render(
        <ExpenseFormPage
          ownership={{ kind: "token", token: "tok" }}
          form={saved}
          presentation="review"
          vanSetup={{
            van: null,
            decided: previous === "no",
            privateUsePercent: null,
            details: null,
            taxYear: "2025/26",
          }}
        />,
      );
      const van = document.getElementById("review-van") as HTMLElement;
      const trigger = van.querySelector(
        "[data-category-trigger]",
      ) as HTMLElement;
      if (!trigger.hasAttribute("data-panel-open")) fireEvent.click(trigger);
      const prepared = van.querySelector(
        '[data-slot="vehicle-merchant-section"]',
      );
      if (previous === "unanswered") expect(prepared).not.toBeNull();
      expect(
        within(van).queryByRole("region", {
          name: "SHELL FILLING STATION vehicle costs",
        }),
      ).toBeNull();
      fireEvent.click(within(van).getByRole("radio", { name: "Yes" }));
      if (previous === "unanswered")
        expect(
          van.querySelector('[data-slot="vehicle-merchant-section"]'),
        ).toBe(prepared);
      expect(
        within(van).getByRole("region", {
          name: "SHELL FILLING STATION vehicle costs",
        }),
      ).toBeTruthy();
      expect(refresh).not.toHaveBeenCalled();
    },
  );
});
