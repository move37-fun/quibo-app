// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { buildExpenseForm } from "@/lib/expense-form/build";
import { FORM_COPY } from "@/lib/expense-form/copy";
import { SPECIMEN_VAN } from "@/lib/expense-form/specimen-fixture";
import { ALWAYS_OPEN_CARD_ID } from "@/lib/expense-form/types";
import { ClaimSummaryBanner } from "./ClaimSummaryBanner";

afterEach(cleanup);

describe("ClaimSummaryBanner", () => {
  it("shows the held total as money when it is genuinely quantified", () => {
    render(
      <ClaimSummaryBanner
        draftTotalPence={630700}
        heldTotalPence={89000}
        questionsLeft={13}
        hasUnquantifiedHold={false}
      />,
    );
    expect(screen.getByText("£890.00")).toBeTruthy();
    expect(screen.queryByText(FORM_COPY.heldNotYetQuantified)).toBeNull();
  });

  // THE DEFECT this task exists to fix: £0.00 while something is held but not
  // yet quantifiable reads as "we worked it out and it's nothing", when the
  // true state is "nothing quantifiable has been held yet".
  it("explains a zero hold instead of showing a bare £0.00", () => {
    render(
      <ClaimSummaryBanner
        draftTotalPence={630700}
        heldTotalPence={0}
        questionsLeft={6}
        hasUnquantifiedHold
      />,
    );
    expect(screen.getByText(FORM_COPY.heldNotYetQuantified)).toBeTruthy();
    expect(screen.queryByText("£0.00")).toBeNull();
  });

  // With no questions left, £0.00 is the true nil and would be a lie to
  // replace it with the "not yet quantified" copy.
  it("shows £0.00 when nothing is outstanding", () => {
    render(
      <ClaimSummaryBanner
        draftTotalPence={630700}
        heldTotalPence={0}
        questionsLeft={0}
        hasUnquantifiedHold={false}
      />,
    );
    expect(screen.getByText("£0.00")).toBeTruthy();
    expect(screen.queryByText(FORM_COPY.heldNotYetQuantified)).toBeNull();
  });

  /**
   * ⛔ THE BRANCH WAS GATED ON THE WRONG FACT, and the two come apart on real
   * cases. `questionsLeft` is `surface.questions.length`, the RUNNER
   * remainder: questions with no field on any card. A card held on a question
   * the card ITSELF carries (Arco's clothing-type choice) contributes nothing
   * to that count, so a case whose runner is empty and whose only hold is
   * unquantifiable showed a bare "£0.00" — read as "we worked it out and it
   * is nothing", which is the misreading this branch exists to prevent.
   */
  it("explains a zero hold that the runner remainder cannot see", () => {
    render(
      <ClaimSummaryBanner
        draftTotalPence={630700}
        heldTotalPence={0}
        // Nothing left in the runner...
        questionsLeft={0}
        // ...but a card is held on its own question and cannot be sized yet.
        hasUnquantifiedHold
      />,
    );
    expect(screen.getByText(FORM_COPY.heldNotYetQuantified)).toBeTruthy();
    expect(screen.queryByText("£0.00")).toBeNull();
  });

  /**
   * ⛔ THE FLAG MUST NOT BE RE-DERIVED BY AMOUNT, and this is the card that
   * proves it. An earlier version of the derivation excluded "Anything else?"
   * with `statementTotalPence > 0` — but that is not the fact it meant, and
   * one other card shape shares it: `hasVehicleEvidence` returns true on a
   * KNOWN VEHICLE ALONE, so a subbie with a van on record and no motor
   * spending yet gets a vehicle card with a zero statement total, a null
   * `possiblePence` and a real question outstanding. Filtering on the amount
   * dropped exactly that card and printed a bare "£0.00" over it.
   *
   * Built through the real `buildExpenseForm`, so it pins the derivation
   * rather than a hand-set boolean.
   */
  it("flags a vehicle held with nothing found on any statement", () => {
    const form = buildExpenseForm({
      proposals: [],
      answers: [],
      knownVehicles: [SPECIMEN_VAN],
      taxYear: "2025/26",
    });
    const vehicle = form.cards.find(
      (card) => card.presentationCategory === "vehicle",
    );
    // The premises, each of which the wrong filter relied on: the card
    // exists, it is held, it cannot be sized, and it found nothing.
    expect(vehicle).toBeDefined();
    expect(vehicle?.status).toBe("needs_answer");
    expect(vehicle?.possiblePence).toBeNull();
    expect(vehicle?.statementTotalPence).toBe(0);
    expect(form.heldTotalPence).toBe(0);
    // ...so the form must say so, and the banner must use the words.
    expect(form.hasUnquantifiedHold).toBe(true);

    const { container } = render(
      <ClaimSummaryBanner
        draftTotalPence={form.draftTotalPence}
        heldTotalPence={form.heldTotalPence}
        questionsLeft={0}
        hasUnquantifiedHold={form.hasUnquantifiedHold}
      />,
    );
    // ⚠️ THE MIDDLE CELL, not a page-wide `queryByText`. This fixture has no
    // proposals, so "Ready to claim" is legitimately £0.00 and a page-wide
    // absence check would fail against a CORRECT implementation.
    const cells = container.querySelectorAll("strong");
    expect(cells[1]?.textContent).toBe(FORM_COPY.heldNotYetQuantified);
  });

  it("does not flag a hold on the always-open card alone", () => {
    // The other half of the same rule: "Anything else?" is ALWAYS present,
    // always `needs_answer` and always unquantifiable, so a form with nothing
    // else on it must still read as a true nil. Excluded by id, which is what
    // lets the vehicle card above through.
    const bare = buildExpenseForm({
      proposals: [],
      answers: [],
      taxYear: "2025/26",
    });
    expect(bare.cards.some((card) => card.id === ALWAYS_OPEN_CARD_ID)).toBe(
      true,
    );
    expect(bare.hasUnquantifiedHold).toBe(false);
  });

  it("still shows £0.00 for a true nil, whatever the runner says", () => {
    render(
      <ClaimSummaryBanner
        draftTotalPence={630700}
        heldTotalPence={0}
        // ⚠️ THE OTHER DIRECTION, which the old gate got wrong too: runner
        // questions outstanding but NOTHING held. Inferring the branch from
        // the count printed "Depends on your answers" over a genuine nil.
        questionsLeft={6}
        hasUnquantifiedHold={false}
      />,
    );
    expect(screen.getByText("£0.00")).toBeTruthy();
    expect(screen.queryByText(FORM_COPY.heldNotYetQuantified)).toBeNull();
  });

  // Pins ExpenseForm.heldTotalPence's invariant: the two figures sit side by
  // side, never summed — a combined total is the number someone would put on
  // a return, and it would be wrong while anything is still held.
  //
  // ⚠️ Two assertions, deliberately, and each covers a gap the other
  // leaves open. The structural one (exactly three `<strong>` cells, this
  // content, this order) catches a combined total added as a fourth
  // `<strong>` cell, or substituted into/appended onto one of the three
  // existing ones. It does NOT catch a combined total rendered through any
  // OTHER element — a `<span>`, a `<b>`, a bare text node, a new `<p>` —
  // since `querySelectorAll("strong")` would still return the same three
  // untouched nodes while the invariant is broken. The `container.textContent`
  // assertion closes that gap: it checks the combined figure's formatted
  // value does not appear ANYWHERE in the rendered output, in any element.
  // Verified against a real span-rendered combined total (not just a
  // fourth `<strong>`) before landing; see the fix-round entry in
  // task-2-report.md for the mutation result.
  it("renders exactly three figure cells, never a combined fourth", () => {
    const { container } = render(
      <ClaimSummaryBanner
        draftTotalPence={630700}
        heldTotalPence={89000}
        questionsLeft={13}
        hasUnquantifiedHold={false}
      />,
    );
    const cells = container.querySelectorAll("strong");
    expect(Array.from(cells, (cell) => cell.textContent)).toEqual([
      "£6,307.00",
      "£890.00",
      "13",
    ]);
    // 630700 + 89000 = 719700 → "£7,197.00". Checked against the WHOLE
    // rendered output, not just the `<strong>` cells above, so a combined
    // total rendered through a non-`<strong>` element still fails this.
    expect(container.textContent).not.toContain("£7,197.00");
  });

  it("counts questions left", () => {
    render(
      <ClaimSummaryBanner
        draftTotalPence={0}
        heldTotalPence={0}
        questionsLeft={13}
        hasUnquantifiedHold={false}
      />,
    );
    expect(screen.getByText("13")).toBeTruthy();
  });
});
