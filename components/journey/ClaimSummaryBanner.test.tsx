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

  // Pins ExpenseForm.heldTotalPence's invariant: the two figures sit side by
  // side, never summed — a combined total is the number someone would put on
  // a return, and it would be wrong while anything is still held.
  //
  // ⚠️ Structural, not a banned-string check: an earlier version of this
  // test only asserted `queryByText("£7,197.00")` was absent, which a
  // reworded, reformatted, or split-across-elements combined total (a
  // fourth cell reading "719700", say) would sail past while still
  // violating the invariant. Asserting the exact cell count AND content
  // closes that gap — proven by inserting a real fourth cell into the
  // component and confirming this test fails before reverting.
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
