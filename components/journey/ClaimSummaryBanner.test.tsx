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
  it("never renders a combined total", () => {
    render(
      <ClaimSummaryBanner
        draftTotalPence={630700}
        heldTotalPence={89000}
        questionsLeft={13}
      />,
    );
    // 630700 + 89000 = 719700
    expect(screen.queryByText("£7,197.00")).toBeNull();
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
