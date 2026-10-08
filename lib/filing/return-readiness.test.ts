import { describe, expect, it } from "vitest";
import type { RecomputeResult } from "@/lib/recompute/types";
import { incompleteReturnReason } from "./return-readiness";

const ready = {
  expenses: { withheld: [] },
  capitalAllowances: [],
} as unknown as RecomputeResult;

describe("incompleteReturnReason", () => {
  it("accepts a fully accounted figure", () => {
    expect(incompleteReturnReason(ready)).toBeNull();
  });

  it("stops omitted car allowances", () => {
    expect(
      incompleteReturnReason({
        ...ready,
        capitalAllowances: [
          {
            vehicleId: "v1",
            kind: "withheld",
            reason: "capital_allowance_finance_type_for_review",
          },
        ],
      }),
    ).toBe("capital_allowance_finance_type_for_review");
  });

  it("stops unpriced mileage before payment", () => {
    expect(
      incompleteReturnReason({
        ...ready,
        expenses: {
          ...ready.expenses,
          withheld: ["mileage_motorcycle_not_supported"],
        },
      }),
    ).toBe("mileage_motorcycle_not_supported");
  });
});
