// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildExpenseForm } from "@/lib/expense-form/build";
import {
  SPECIMEN_VAN,
  specimenAnswers,
  specimenProposals,
} from "@/lib/expense-form/specimen-fixture";
import type { Answer } from "@/lib/live-questions/types";
import { ExpenseFormPage } from "./ExpenseFormPage";

// LiveQuestionsFlow's own pattern: there is no router in jsdom, so a spy
// stands in for the App Router's re-derivation.
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

// This repo's vitest config does not enable `globals`, so testing-library's
// auto-cleanup never registers on its own — matches QuestionRunner.test.tsx.
afterEach(() => {
  cleanup();
  refresh.mockClear();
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

// NB: this repo has no `@testing-library/jest-dom`, so assertions use plain
// `.toBeTruthy()` (getBy* throws otherwise, so this just documents intent)
// and `.toBeNull()` for a queryBy* that must find nothing — see
// NextStepsPanel.test.tsx / OnlineHandover.test.tsx for the same convention.
describe("ExpenseFormPage", () => {
  it("shows Rich's title and the amount found on every card", () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={form()}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Check your main work costs" }),
    ).toBeTruthy();
    expect(screen.getByText("£10,200.00")).toBeTruthy();
  });

  it("reveals the work-amount box only after Some is chosen", async () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={form()}
      />,
    );
    expect(screen.queryByLabelText("How much was for work?")).toBeNull();
    // Scoped to this field's own radio group — CHOICE_OPTIONS.toolsBusinessUse
    // (and its "Some for work" option) is shared with the "other" category's
    // business_use field, so a bare page-wide `getByRole` would be ambiguous.
    await userEvent.click(
      within(screen.getByLabelText("Were these purchases for work?")).getByRole(
        "radio",
        { name: "Some for work" },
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
    // collapsed inside "Still being checked"; it is `needs_answer`, so it now
    // renders OPEN under the subbie's own heading. Both fields are on screen,
    // so this picks the phone card's by its card rather than by page-wide
    // uniqueness — which was only ever true because the other one was hidden.
    const phoneCard = screen.getByText("Phone").closest("[data-card-id]");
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
    // homework, so the heading now counts what they have to do.
    expect(screen.getByText("3 things to check")).toBeTruthy();
    expect(screen.queryByText("Still being checked")).toBeNull();
    // BOTH totals are on screen now — the held one was computed by
    // `buildExpenseForm` and rendered nowhere, so the spec's "two totals
    // displayed separately" was half met.
    expect(screen.getByText("£10,519.20")).toBeTruthy();
    expect(screen.getByText("Held so far:")).toBeTruthy();
    // ONCE now, where it used to be twice. The van is the only quantifiable
    // held card in this fixture, and its figure used to appear both on its
    // COLLAPSED SUMMARY ROW and in the held total. That summary row existed
    // only because the card was collapsed; `needs_answer` cards now render open,
    // so the figure is the held total alone. Fewer duplicates of the same number
    // on screen is an improvement, not a loss of coverage — the held total is
    // still asserted directly above.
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
    it("renders them open, not collapsed behind a click nobody sees", () => {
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

    it("counts them in the heading", () => {
      render(
        <ExpenseFormPage
          ownership={{ kind: "session", leadId: "lead-1" }}
          form={form()}
        />,
      );

      // A count is what makes it a task list rather than a status. "Some
      // things" moves nobody.
      expect(screen.getByText("3 things to check")).toBeTruthy();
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
          "3 questions still to answer — they’re in the list above.",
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
    items: [{ label: "Site radio", workPence: 4500 }],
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
    expect(body.answer.items).toEqual([
      { label: "Site radio", workPence: 4500 },
      { label: "Ladder", workPence: 12_000 },
    ]);
  });

  it("shows a stored home-working figure rather than a blank box", () => {
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formWith([
          {
            questionId: "use_of_home_hours",
            kind: "use_of_home_hours",
            hoursPerMonth: 50,
          },
        ])}
      />,
    );

    // The toggle reads "yes" (derived from the answer's existence), which is
    // what keeps its `when`-gated hours field visible at all...
    const toggle = screen.getByLabelText("Do you do paperwork at home?");
    expect(
      within(toggle)
        .getByRole("radio", { name: "Yes" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    // ...and the hours carry the recorded figure, so 50 cannot be
    // overwritten by someone who thinks they are answering it for the first
    // time.
    const hours = screen.getByLabelText(
      "Roughly how many hours a month?",
    ) as HTMLInputElement;
    expect(hours.value).toBe("50");
  });

  it("says the item will be reviewed, never that it is already included", () => {
    // Controller ruling 25: `additional_expenses` is RECORD-ONLY in this
    // release (nothing in lib/recompute reads it), so the copy must not imply
    // the amount reaches the total.
    render(
      <ExpenseFormPage
        ownership={{ kind: "session", leadId: "lead-1" }}
        form={formWith([])}
      />,
    );
    expect(screen.getByText(/we'll review it with you/i)).toBeTruthy();
    expect(screen.getByText(/isn't included in the total yet/i)).toBeTruthy();
  });
});
