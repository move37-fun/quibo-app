import { describe, expect, it } from "vitest";
import {
  excludedReviewGroups,
  reviewGroupForCard,
  reviewGroups,
} from "./review-groups";
import type { ExpenseCard, ExpenseForm } from "./types";

function card(
  id: string,
  claimCategory: ExpenseCard["claimCategory"],
  presentationCategory: ExpenseCard["presentationCategory"],
): ExpenseCard {
  return {
    id,
    claimCategory,
    presentationCategory,
    status: "ready_for_draft",
    statementTotalPence: 10_000,
    claimablePence: 8_000,
    merchants: [id],
  } as unknown as ExpenseCard;
}

describe("review groups", () => {
  it("splits tools from materials and food from travel without changing tax categories", () => {
    expect(
      reviewGroupForCard(
        card("tools", "tools_and_equipment", "tools_materials"),
      ),
    ).toBe("tools_and_equipment");
    expect(
      reviewGroupForCard(card("materials", "materials", "tools_materials")),
    ).toBe("materials");
    expect(
      reviewGroupForCard(card("food", "travel_and_subsistence", "subsistence")),
    ).toBe("food");
    expect(
      reviewGroupForCard(card("travel", "travel_and_subsistence", "travel")),
    ).toBe("travel_and_accommodation");
  });

  it("places manually added costs beside their chosen group in reference order", () => {
    const insurance = {
      id: "8144c76d-b41b-4494-8142-61891d95ef3f",
      label: "Insurance",
      group: "professional_fees",
      category: "professional_fees",
      month: "2025-09",
      workPence: 12_000,
    } as const;
    const form = {
      cards: [
        card("fees", "professional_fees", "accountancy"),
        card("tools", "tools_and_equipment", "tools_materials"),
      ],
      manualCosts: [insurance],
    } as unknown as ExpenseForm;
    expect(reviewGroups(form).map((group) => group.id)).toEqual([
      "tools_and_equipment",
      "professional_fees",
    ]);
    expect(reviewGroups(form)[1]).toMatchObject({
      cards: [{ id: "fees" }],
      manualCosts: [insurance],
    });
  });

  it("groups excluded merchants by cost category in reference order", () => {
    const excluded = (item: ExpenseCard): ExpenseCard => ({
      ...item,
      status: "excluded",
      claimablePence: 0,
    });
    const form = {
      cards: [
        excluded(card("other", "other", "other")),
        excluded(card("materials-a", "materials", "tools_materials")),
        card("included", "materials", "tools_materials"),
        excluded(card("materials-b", "materials", "tools_materials")),
        excluded(card("food", "travel_and_subsistence", "subsistence")),
      ],
      manualCosts: [],
    } as unknown as ExpenseForm;

    expect(
      excludedReviewGroups(form).map((group) => ({
        id: group.id,
        cards: group.cards.map((item) => item.id),
      })),
    ).toEqual([
      { id: "materials", cards: ["materials-a", "materials-b"] },
      { id: "other", cards: ["other"] },
    ]);
  });
});
