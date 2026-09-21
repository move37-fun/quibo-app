// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FORM_COPY } from "@/lib/expense-form/copy";
import { ClaimSummaryBanner } from "./ClaimSummaryBanner";

afterEach(cleanup);

describe("ClaimSummaryBanner", () => {
  it("shows the held total as money when it is genuinely quantified", () => {
    render(
      <ClaimSummaryBanner
        draftTotalPence={630700}
        heldTotalPence={89000}
        questionsLeft={13}
      />,
    );
    expect(screen.getByText("£890.00")).toBeTruthy();
    expect(screen.queryByText(FORM_COPY.heldNotYetQuantified)).toBeNull();
  });

  // THE DEFECT this task exists to fix: £0.00 while 13 questions are still
  // open reads as "we worked it out and it's nothing", when the true state
  // is "nothing quantifiable has been held yet".
  it("explains a zero hold instead of showing a bare £0.00", () => {
    render(
      <ClaimSummaryBanner
        draftTotalPence={630700}
        heldTotalPence={0}
        questionsLeft={6}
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
      />,
    );
    expect(screen.getByText("13")).toBeTruthy();
  });
});
