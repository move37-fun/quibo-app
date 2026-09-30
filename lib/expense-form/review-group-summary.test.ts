import { describe, expect, it } from "vitest";
import { reviewGroupSummaries } from "./review-group-summary";
import type { ExpenseCard, ExpenseForm } from "./types";

function card(
  id: string,
  category: ExpenseCard["claimCategory"],
  foundPence: number,
  countedPence: number,
  status: ExpenseCard["status"] = "ready_for_draft",
): ExpenseCard {
  return {
    id,
    claimCategory: category,
    presentationCategory: "tools_materials",
    statementTotalPence: foundPence,
    claimablePence: status === "ready_for_draft" ? countedPence : null,
    possiblePence: null,
    status,
    exclusionReason: null,
  } as ExpenseCard;
}

function form(
  cards: readonly ExpenseCard[],
  manualCosts: ExpenseForm["manualCosts"] = [],
): ExpenseForm {
  return { cards, manualCosts } as ExpenseForm;
}

describe("reviewGroupSummaries", () => {
  it("moves only rescued AI payment value into its confirmed destination", () => {
    const rescued = {
      ...card("rescued", "professional_fees", 30_000, 5_000),
      groups: [
        {
          merchantKey: "shop",
          exampleDescription: "Shop",
          lines: [],
          totalPence: 30_000,
        },
      ],
      aiExclusionOrigin: { kind: "personal" },
    } as ExpenseCard;
    const summaries = reviewGroupSummaries(form([rescued]), 0, {
      leftOutPence: 20_000,
      rescuedFoundPence: 10_000,
      rescuedPaymentCount: 1,
      rows: [
        {
          merchantKey: "shop",
          reasonId: "personal",
          leftOutPence: 20_000,
          rescuedFoundPence: 10_000,
          rescuedCountedPence: 5_000,
          rescuedPaymentCount: 1,
          destinationGroupIds: ["professional_fees"],
        },
      ],
      destinations: [
        {
          groupId: "professional_fees",
          foundPence: 10_000,
          countedPence: 5_000,
        },
      ],
    });
    expect(
      summaries.find((item) => item.id === "professional_fees"),
    ).toMatchObject({ foundPence: 10_000, countedPence: 5_000 });
  });
  it("counts partial and moved merchants, manual costs, and outright van purchase once", () => {
    const summaries = reviewGroupSummaries(
      form(
        [
          card("materials", "materials", 20_000, 10_000),
          card("moved", "professional_fees", 12_000, 12_000),
          card("waiting", "materials", 5_000, 0, "needs_answer"),
        ],
        [
          {
            id: "manual",
            label: "Extra",
            group: "materials",
            category: "materials",
            month: "2025-09",
            workPence: 2_000,
          },
        ],
      ),
      30_000,
    );
    expect(summaries.find((item) => item.id === "materials")).toMatchObject({
      foundPence: 27_000,
      countedPence: 12_000,
      waitingPence: 5_000,
      countedPercentLabel: "44%",
    });
    expect(
      summaries.find((item) => item.id === "professional_fees"),
    ).toMatchObject({
      foundPence: 12_000,
      countedPence: 12_000,
      countedPercentLabel: "100%",
    });
    expect(summaries.find((item) => item.id === "van")).toMatchObject({
      foundPence: 30_000,
      countedPence: 30_000,
      countedPercentLabel: "100%",
    });
  });

  it("uses conservative whole-percent labels at the edges", () => {
    const under = reviewGroupSummaries(
      form([card("low", "materials", 100_000, 1)]),
      0,
    );
    expect(under[0].countedPercentLabel).toBe("under 1%");
    for (const counted of [50, 75, 99]) {
      const fraction = reviewGroupSummaries(
        form([card(`fraction-${counted}`, "materials", 10_000, counted)]),
        0,
      );
      expect(fraction[0].countedPercentLabel).toBe("under 1%");
    }
    const near = reviewGroupSummaries(
      form([card("near", "materials", 1_000, 999)]),
      0,
    );
    expect(near[0].countedPercentLabel).toBe("99%");
    const none = reviewGroupSummaries(
      form([card("none", "materials", 1_000, 0)]),
      0,
    );
    expect(none[0].countedPercentLabel).toBe("0%");
    const zeroFound = reviewGroupSummaries(
      form([card("zero", "materials", 0, 0)]),
      0,
    );
    expect(zeroFound[0].countedPercentLabel).toBeNull();
    const inapplicable = reviewGroupSummaries(
      form([card("allowance", "materials", 1_000, 1_100)]),
      0,
    );
    expect(inapplicable[0].countedPercentLabel).toBeNull();
  });
});
