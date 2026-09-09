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
