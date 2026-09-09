// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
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
    render(<ExpenseFormPage leadId="lead-1" form={form()} />);
    expect(
      screen.getByRole("heading", { name: "Check your main work costs" }),
    ).toBeTruthy();
    expect(screen.getByText("£10,200.00")).toBeTruthy();
  });

  it("reveals the work-amount box only after Some is chosen", async () => {
    render(<ExpenseFormPage leadId="lead-1" form={form()} />);
    expect(screen.queryByLabelText("How much was for work?")).toBeNull();
    await userEvent.selectOptions(
      screen.getByLabelText("Were these purchases for work?"),
      "some",
    );
    expect(screen.getByLabelText("How much was for work?")).toBeTruthy();
  });

  it("shows the private remainder live as the work share is typed", async () => {
    render(<ExpenseFormPage leadId="lead-1" form={form()} />);
    // The van's identical "What percentage was for work?" field is HELD and
    // collapsed by default (see ExpenseFormPage's held-bucket doc), so this
    // uniquely resolves to the phone card's — the only one open by default.
    const percent = screen.getByLabelText("What percentage was for work?");
    await userEvent.clear(percent);
    await userEvent.type(percent, "80");
    expect(screen.getByText("20% private")).toBeTruthy();
  });

  it("keeps the two totals apart and never shows a combined figure", () => {
    render(<ExpenseFormPage leadId="lead-1" form={form()} />);
    expect(screen.getByText("Still being checked")).toBeTruthy();
    // BOTH totals are on screen now — the held one was computed by
    // `buildExpenseForm` and rendered nowhere, so the spec's "two totals
    // displayed separately" was half met.
    expect(screen.getByText("£10,519.20")).toBeTruthy();
    expect(screen.getByText("Held so far:")).toBeTruthy();
    // TWICE, and that is right rather than a duplicate: the van is the only
    // quantifiable held card in this fixture, so its own row and the held
    // total legitimately carry the same figure.
    expect(screen.getAllByText("£1,488.00")).toHaveLength(2);
    // ⚠️ £10,519.20 + £1,488 must appear NOWHERE. A combined total is the number
    // someone would put on a return, and it would be wrong.
    expect(screen.queryByText("£12,007.20")).toBeNull();
  });

  it("says confirming does not file anything", () => {
    render(<ExpenseFormPage leadId="lead-1" form={form()} />);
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
    render(<ExpenseFormPage leadId="lead-1" form={formWith([SAVED_ITEM])} />);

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
        leadId="lead-1"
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
    const toggle = screen.getByLabelText(
      "Do you do paperwork at home?",
    ) as HTMLSelectElement;
    expect(toggle.value).toBe("yes");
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
    render(<ExpenseFormPage leadId="lead-1" form={formWith([])} />);
    expect(screen.getByText(/we'll review it with you/i)).toBeTruthy();
    expect(screen.getByText(/isn't included in the total yet/i)).toBeTruthy();
  });
});
