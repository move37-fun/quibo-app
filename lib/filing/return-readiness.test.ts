import { describe, expect, it } from "vitest";
import type { RecomputeResult } from "@/lib/recompute/types";
import { incompleteReturnReason } from "./return-readiness";

const ready = {
  expenses: { withheld: [] },
  withheldDisposalPence: null,
  withheldDisposalReason: null,
  capitalAllowances: [],
} as unknown as RecomputeResult;

describe("incompleteReturnReason", () => {
  it("accepts a fully accounted figure", () => {
    expect(incompleteReturnReason(ready)).toBeNull();
  });

  it("treats below-minimum home hours as a decided nil claim", () => {
    expect(
      incompleteReturnReason({
        ...ready,
        expenses: {
          ...ready.expenses,
          withheld: ["use_of_home_below_minimum"],
        },
      }),
    ).toBeNull();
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

  it("stops omitted disposal proceeds and car allowances", () => {
    expect(
      incompleteReturnReason({
        ...ready,
        withheldDisposalPence: 75000,
        withheldDisposalReason:
          "disposal_car_for_review" as RecomputeResult["withheldDisposalReason"],
      }),
    ).not.toBeNull();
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
});
