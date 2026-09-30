import { describe, expect, it } from "vitest";
import {
  categoryForReviewGroup,
  MAX_MANUAL_ITEM_PENCE,
  MAX_MANUAL_ITEMS,
  manualCostsFromAnswers,
  manualCostTotal,
  manualVanEligible,
  REVIEW_COST_GROUPS,
  validateManualCostAnswer,
} from "./manual-costs";

const ID = "8144c76d-b41b-4494-8142-61891d95ef3f";
const VAN = { id: "van-1", kind: "van", label: "Work van" } as const;

function answerWith(changes: Record<string, unknown> = {}) {
  return {
    questionId: "additional_expenses",
    kind: "additional_expenses",
    items: [
      {
        id: ID,
        label: "Site radio",
        group: "tools_and_equipment",
        category: "tools_and_equipment",
        month: "2025-09",
        workPence: 4_500,
        ...changes,
      },
    ],
  };
}

describe("manual costs", () => {
  it("offers exactly the nine reference groups without changing claim categories", () => {
    expect(REVIEW_COST_GROUPS).toHaveLength(9);
    expect(categoryForReviewGroup("food")).toBe("travel_and_subsistence");
    expect(categoryForReviewGroup("travel_and_accommodation")).toBe(
      "travel_and_subsistence",
    );
    expect(categoryForReviewGroup("van")).toBe("motor_and_fuel");
  });

  it("validates every saved item and the complete list", () => {
    expect(validateManualCostAnswer(answerWith(), "2025/26", [], [])).toBe(
      true,
    );
    for (const changes of [
      { month: "2026-04" },
      { month: "2025-13" },
      { workPence: 0 },
      { workPence: 1.5 },
      { workPence: MAX_MANUAL_ITEM_PENCE + 1 },
      { group: "food", category: "materials" },
      { label: "  " },
      { label: " untrimmed " },
      { id: "not-a-uuid" },
    ]) {
      expect(
        validateManualCostAnswer(answerWith(changes), "2025/26", [], []),
      ).toBe(false);
    }
    const duplicate = answerWith();
    expect(
      validateManualCostAnswer(
        { ...duplicate, items: [duplicate.items[0], duplicate.items[0]] },
        "2025/26",
        [],
        [],
      ),
    ).toBe(false);
    expect(
      validateManualCostAnswer(
        {
          ...duplicate,
          items: Array.from({ length: MAX_MANUAL_ITEMS + 1 }, (_, i) => ({
            ...duplicate.items[0],
            id: crypto.randomUUID(),
            label: `Item ${i}`,
          })),
        },
        "2025/26",
        [],
        [],
      ),
    ).toBe(false);
  });

  it("allows a van item only for one known van on actuals in this year", () => {
    const vanAnswer = answerWith({ group: "van", category: "motor_and_fuel" });
    expect(
      manualVanEligible([VAN], [{ vehicleId: VAN.id, method: "actuals" }]),
    ).toBe(true);
    expect(
      validateManualCostAnswer(
        vanAnswer,
        "2025/26",
        [VAN],
        [{ vehicleId: VAN.id, method: "actuals" }],
      ),
    ).toBe(true);
    expect(
      validateManualCostAnswer(
        vanAnswer,
        "2025/26",
        [VAN],
        [{ vehicleId: VAN.id, method: "mileage" }],
      ),
    ).toBe(false);
    expect(
      validateManualCostAnswer(
        vanAnswer,
        "2025/26",
        [VAN, { id: "car-2", kind: "car", label: "Car" }],
        [{ vehicleId: VAN.id, method: "actuals" }],
      ),
    ).toBe(false);
  });

  it("extracts the latest saved answer and counts each work amount once", () => {
    const first = answerWith();
    const latest = {
      ...answerWith({ label: "Replacement", workPence: 12_000 }),
    };
    const items = manualCostsFromAnswers([first, latest] as never);
    expect(items).toHaveLength(1);
    expect(items[0].label).toBe("Replacement");
    expect(manualCostTotal(items)).toBe(12_000);
  });
});
