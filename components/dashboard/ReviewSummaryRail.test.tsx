// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReviewTotals } from "@/lib/expense-form/review-totals";
import { ReviewSummaryRail } from "./ReviewSummaryRail";

afterEach(cleanup);

describe("ReviewSummaryRail", () => {
  it("shows matching segmented bands and an operable detailed breakdown", async () => {
    const totals = {
      foundPence: 10_000,
      countedPence: 4_000,
      waitingPence: 3_000,
      leftOutPence: 3_000,
      sortedCount: 1,
      totalCount: 2,
      unquantifiedHoldCount: 0,
      bands: [
        {
          id: "counted",
          label: "Counted for work",
          pence: 4_000,
          rows: [
            {
              groupId: "materials",
              merchantId: "merchant",
              label: "Builders merchant",
              pence: 4_000,
            },
          ],
        },
        {
          id: "waiting",
          label: "Waiting on you",
          pence: 3_000,
          rows: [
            {
              groupId: "materials",
              merchantId: "pending",
              label: "Pending merchant",
              pence: 3_000,
            },
          ],
        },
        {
          id: "left_out",
          label: "Personal or left out",
          pence: 3_000,
          rows: [
            {
              groupId: "materials",
              merchantId: "other",
              label: "Other merchant",
              pence: 3_000,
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
        onConfirm={vi.fn()}
        onJumpToGroup={vi.fn()}
      />,
    );
    expect(screen.getAllByText("£40.00")).toHaveLength(2);
    expect(
      screen.getAllByRole("button", { name: /Counted for work/ }),
    ).toHaveLength(2);
    await userEvent.tab();
    expect(await screen.findByText("Builders merchant")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByText("Builders merchant")).toBeNull();
    await userEvent.click(
      screen.getAllByRole("button", { name: /Counted for work/ })[1],
    );
    expect(await screen.findByText("Builders merchant")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByText("Builders merchant")).toBeNull();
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
        onConfirm={vi.fn()}
        onJumpToGroup={onJumpToGroup}
        showOutstanding
        runnerQuestionCount={2}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain(
      "2 more questions are below the cost groups",
    );
    expect(screen.getByRole("status").textContent).not.toContain("0 merchants");
    const link = screen.getByRole("link", { name: /Materials/ });
    expect(link.getAttribute("href")).toBe("#review-materials");
    await userEvent.click(link);
    expect(onJumpToGroup).toHaveBeenCalledWith("materials");
  });
});
