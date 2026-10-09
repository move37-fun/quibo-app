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
  it("keeps travel and food merchants in Not counted when staying away is No", () => {
    const hotel = {
      ...card("hotel", "travel_and_subsistence", "accommodation"),
      stayAwayExcluded: true,
      status: "excluded",
    } as ExpenseCard;
    const form = { cards: [hotel], manualCosts: [] } as unknown as ExpenseForm;
    expect(reviewGroups(form)).toEqual([]);
    expect(
      excludedReviewGroups(form).map((group) =>
        group.cards.map((item) => item.id),
      ),
    ).toEqual([["hotel"]]);
  });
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

  it("keeps customer-declined merchants in their category and reserves the excluded list for AI calls", () => {
    const excluded = (item: ExpenseCard): ExpenseCard => ({
      ...item,
      status: "excluded",
      claimablePence: 0,
    });
    const form = {
      cards: [
        {
          ...excluded(
            card("customer-personal", "materials", "tools_materials"),
          ),
          exclusionReason: "declined",
        },
        {
          ...excluded(card("already-claimed", "motor_and_fuel", "vehicle")),
          exclusionReason: "claimed_elsewhere",
        },
        {
          ...excluded(card("tax", "other", "other")),
          exclusionReason: "never_allowable",
          aiExclusionOrigin: { kind: "never_allowable" },
        },
        {
          ...excluded(
            card("shopping", "travel_and_subsistence", "subsistence"),
          ),
          exclusionReason: "personal",
          aiExclusionOrigin: {
            kind: "personal",
            personalReason: "food_shopping",
          },
        },
        card("included", "materials", "tools_materials"),
      ],
      manualCosts: [],
    } as unknown as ExpenseForm;

    expect(
      reviewGroups(form).map((group) => ({
        id: group.id,
        cards: group.cards.map((item) => item.id),
      })),
    ).toEqual([
      { id: "materials", cards: ["customer-personal", "included"] },
      { id: "van", cards: ["already-claimed"] },
    ]);
    expect(
      excludedReviewGroups(form).map((group) => ({
        id: group.id,
        cards: group.cards.map((item) => item.id),
      })),
    ).toEqual([
      { id: "travel_and_accommodation", cards: ["shopping"] },
      { id: "other", cards: ["tax"] },
    ]);
  });

  it("keeps an AI-excluded clothing merchant in its standard workwear category after rescue", () => {
    const clothing = {
      ...card("clothing", "protective_clothing", "clothing"),
      aiExclusionOrigin: {
        kind: "personal",
        personalReason: "ordinary_clothing",
      },
    } as ExpenseCard;
    const form = {
      cards: [clothing],
      manualCosts: [],
    } as unknown as ExpenseForm;
    expect(excludedReviewGroups(form)).toMatchObject([
      {
        id: "protective_clothing",
        title: "Workwear & boots",
        cards: [{ id: "clothing" }],
      },
    ]);
    expect(excludedReviewGroups(form)[0].description).toContain("Safety boots");
    expect(
      reviewGroups(form).find((group) => group.id === "protective_clothing")
        ?.cards,
    ).toContain(clothing);
  });
});

it("uses one standard travel category for excluded food and accommodation", () => {
  const food = {
    ...card("food", "travel_and_subsistence", "subsistence"),
    status: "excluded",
    aiExclusionOrigin: { kind: "personal", personalReason: "food_shopping" },
  } as ExpenseCard;
  const hotel = {
    ...card("hotel", "travel_and_subsistence", "accommodation"),
    status: "excluded",
    stayAwayExcluded: true,
  } as ExpenseCard;
  const form = {
    cards: [food, hotel],
    manualCosts: [],
  } as unknown as ExpenseForm;
  expect(excludedReviewGroups(form)).toMatchObject([
    {
      id: "travel_and_accommodation",
      title: "Travel, accommodation & food",
      cards: [{ id: "food" }, { id: "hotel" }],
    },
  ]);
  expect(excludedReviewGroups(form)).toHaveLength(1);
});
