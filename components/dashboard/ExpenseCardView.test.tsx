// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { asProposal } from "@/lib/expense-categorise/types";
import { splitByScope } from "@/lib/expense-form/answer-scope";
import { buildExpenseForm } from "@/lib/expense-form/build";
import { lineKeys, scopeDigest } from "@/lib/expense-form/scope";
import {
  SPECIMEN_VAN,
  specimenAnswers,
  specimenProposals,
} from "@/lib/expense-form/specimen-fixture";
import { ExpenseCardView } from "./ExpenseCardView";

// This repo has no `@testing-library/jest-dom` (see ExpenseFormPage.test.tsx's
// own note) — plain `.toBeTruthy()` / `.toBeNull()` throughout.
afterEach(cleanup);

const noop = () => {};

describe("ExpenseCardView", () => {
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
      />,
    );

    // Offered, with its scope clear — never silently applied. Matched on the
    // suggestion banner's own text rather than a bare `getByText("Some for
    // work")`, which also matches the (unselected) option of that name in the
    // select below it.
    const banner = screen.getByText(/you previously said/i);
    expect(banner.textContent).toContain("Some for work");

    // NEVER prefilled: the choice control still reads as unanswered.
    const select = screen.getByLabelText(
      "Were these purchases for work?",
    ) as HTMLSelectElement;
    expect(select.value).toBe("");

    // And because nothing has actually been chosen yet, the amount reveal
    // stays hidden — the suggestion does not silently open it either.
    expect(screen.queryByLabelText("How much was for work?")).toBeNull();
  });
});
