// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReviewTotals } from "@/lib/expense-form/review-totals";
import { ReviewSummaryRail } from "./ReviewSummaryRail";

afterEach(cleanup);

describe("ReviewSummaryRail", () => {
  it("presents the work-cost breakdown accessibly and keeps the detailed rows operable", async () => {
    const totals = {
      foundPence: 1_638_600,
      countedPence: 1_063_920,
      waitingPence: 561_000,
      leftOutPence: 13_680,
      sortedCount: 1,
      totalCount: 2,
      unquantifiedHoldCount: 0,
      bands: [
        {
          id: "counted",
          label: "Counted for work",
          pence: 1_063_920,
          rows: [
            {
              groupId: "materials",
              merchantId: "merchant",
              label: "Builders merchant",
              pence: 1_063_920,
            },
          ],
        },
        {
          id: "waiting",
          label: "Waiting on you",
          pence: 561_000,
          rows: [
            {
              groupId: "materials",
              merchantId: "pending",
              label: "Pending merchant",
              pence: 561_000,
            },
          ],
        },
        {
          id: "left_out",
          label: "Personal or left out",
          pence: 13_680,
          rows: [
            {
              groupId: "materials",
              merchantId: "other",
              label: "Other merchant",
              pence: 13_680,
            },
          ],
        },
      ],
    } as ReviewTotals;
    render(
      <ReviewSummaryRail
        totals={totals}
        groups={[
          { id: "materials", title: "Materials", cards: [], manualCosts: [] },
        ]}
        groupSummaries={[
          {
            id: "materials",
            foundPence: 1_638_600,
            countedPence: 1_063_920,
            waitingPence: 561_000,
            countedPercentLabel: "65%",
          },
        ]}
        onConfirm={vi.fn()}
        onJumpToGroup={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole("img", { name: /Work cost breakdown/ }),
    ).toBeNull();
    expect(screen.getAllByText("£10,639.20")).toHaveLength(2);
    expect(screen.getByText("£5,610.00")).toBeTruthy();
    expect(screen.getByText("£136.80")).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: /Counted for work/ }),
    ).toHaveLength(1);
    await userEvent.tab();
    expect(await screen.findByText("Builders merchant")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByText("Builders merchant")).toBeNull();
    await waitFor(() =>
      expect(document.querySelector("[data-base-ui-inert]")).toBeNull(),
    );
    await userEvent.click(
      screen.getByRole("button", { name: /Waiting on you/ }),
    );
    expect(await screen.findByText("Pending merchant")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByText("Pending merchant")).toBeNull();
  });

  it("points to remaining runner questions and lets the group index navigate", async () => {
    const onJumpToGroup = vi.fn();
    const totals = {
      foundPence: 0,
      countedPence: 0,
      waitingPence: 0,
      leftOutPence: 0,
      sortedCount: 0,
      totalCount: 0,
      unquantifiedHoldCount: 0,
      bands: [
        { id: "counted", label: "Counted for work", pence: 0, rows: [] },
        { id: "waiting", label: "Waiting on you", pence: 0, rows: [] },
        { id: "left_out", label: "Personal or left out", pence: 0, rows: [] },
      ],
    } as ReviewTotals;
    render(
      <ReviewSummaryRail
        totals={totals}
        groups={[
          { id: "materials", title: "Materials", cards: [], manualCosts: [] },
        ]}
        groupSummaries={[
          {
            id: "materials",
            foundPence: 0,
            countedPence: 0,
            waitingPence: 0,
            countedPercentLabel: null,
          },
        ]}
        onConfirm={vi.fn()}
        onJumpToGroup={onJumpToGroup}
        runnerQuestionCount={2}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Confirm answers" }),
    ).toHaveProperty("disabled", true);
    expect(screen.getByRole("status").textContent).toContain(
      "2 more questions are below the cost groups",
    );
    expect(screen.getByRole("status").textContent).not.toContain("0 merchants");
    const link = screen.getByRole("link", { name: /Materials/ });
    expect(link.getAttribute("href")).toBe("#review-materials");
    await userEvent.click(link);
    expect(onJumpToGroup).toHaveBeenCalledWith("materials");
  });

  it("enables confirmation only after cost groups and other questions are complete", async () => {
    const onConfirm = vi.fn();
    const props = {
      totals: {
        foundPence: 0,
        countedPence: 0,
        waitingPence: 0,
        leftOutPence: 0,
        sortedCount: 0,
        totalCount: 0,
        unquantifiedHoldCount: 0,
        bands: [],
      } as ReviewTotals,
      groups: [],
      groupSummaries: [],
      onConfirm,
      onJumpToGroup: vi.fn(),
    };
    const { rerender } = render(
      <ReviewSummaryRail {...props} outstandingCount={1} />,
    );
    const button = screen.getByRole("button", { name: "Confirm answers" });
    expect(button).toHaveProperty("disabled", true);
    expect(screen.getByRole("status").textContent).toContain(
      "1 merchant still needs an answer",
    );
    await userEvent.click(button);
    expect(onConfirm).not.toHaveBeenCalled();

    rerender(<ReviewSummaryRail {...props} runnerQuestionCount={1} />);
    expect(button).toHaveProperty("disabled", true);
    expect(screen.getByRole("status").textContent).toContain(
      "1 more question is below the cost groups",
    );

    rerender(<ReviewSummaryRail {...props} />);
    expect(button).toHaveProperty("disabled", false);
    expect(screen.queryByRole("status")).toBeNull();
    await userEvent.click(button);
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});
