import { describe, expect, it } from "vitest";
import { EXPENSE_CATEGORIES } from "@/config/expense-categories";
import { NOT_BUSINESS, TRANSACTION_CATEGORIES } from "./transaction-categories";

describe("TRANSACTION_CATEGORIES", () => {
  it("omits use_of_home, whose claim is an hours-banded flat rate and not a share of a transaction", () => {
    expect(TRANSACTION_CATEGORIES.map((c) => c.id)).not.toContain(
      "use_of_home",
    );
  });

  // The exclusion must be DERIVED, so a tenth hours-based category inherits it.
  it("omits exactly the hours-based categories, by predicate rather than by id", () => {
    const omitted = EXPENSE_CATEGORIES.filter(
      (c) => !TRANSACTION_CATEGORIES.some((t) => t.id === c.id),
    );
    expect(omitted.length).toBeGreaterThan(0);
    expect(omitted.every((c) => c.needsCustomerHours)).toBe(true);
  });

  it("keeps the sentinel distinct from every real category id", () => {
    expect(EXPENSE_CATEGORIES.map((c) => c.id)).not.toContain(NOT_BUSINESS);
  });
});
