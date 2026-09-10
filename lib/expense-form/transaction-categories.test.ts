import { describe, expect, it } from "vitest";
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
} from "@/config/expense-categories";
import {
  NOT_BUSINESS,
  TRANSACTION_CATEGORIES,
  transactionCategoriesFrom,
} from "./transaction-categories";

describe("TRANSACTION_CATEGORIES", () => {
  it("omits use_of_home, whose claim is an hours-banded flat rate and not a share of a transaction", () => {
    expect(TRANSACTION_CATEGORIES.map((c) => c.id)).not.toContain(
      "use_of_home",
    );
  });

  it("keeps the sentinel distinct from every real category id", () => {
    expect(EXPENSE_CATEGORIES.map((c) => c.id)).not.toContain(NOT_BUSINESS);
  });
});

describe("transactionCategoriesFrom", () => {
  // Over the real EXPENSE_CATEGORIES only ONE id carries needsCustomerHours,
  // so `!needsCustomerHours` and a hardcoded `id !== "use_of_home"` agree on
  // every real input and no test over the real list can tell them apart. A
  // synthetic list with TWO flagged entries can: a hardcoded exclusion would
  // only catch the one id it names, while the real predicate catches both —
  // which is what "a tenth hours-based category inherits the exclusion by
  // construction" actually promises.
  const ordinary: ExpenseCategory = {
    id: "tools_and_equipment",
    label: "Tools & equipment",
    rule: "Fully allowable. Usually no adjustment.",
    hint: "Hand tools, power tools, equipment hire.",
    needsCustomerApportionment: false,
    needsCustomerHours: false,
    weCalculate: true,
  };
  const firstHoursBased: ExpenseCategory = {
    id: "use_of_home",
    label: "Use of home",
    rule: "Allowable on HMRC's hours-banded simplified-expenses flat rate.",
    hint: "A share of household costs.",
    needsCustomerApportionment: false,
    needsCustomerHours: true,
    weCalculate: true,
  };
  // A stand-in "tenth" hours-based category — a real id repurposed for this
  // synthetic list, since ExpenseCategoryId is a fixed union and a made-up id
  // would not type-check. Its needsCustomerHours flag, not its id, is what
  // this test exercises.
  const secondHoursBased: ExpenseCategory = {
    id: "professional_fees",
    label: "Hours-based stand-in",
    rule: "Synthetic — stands in for a second hours-derived category.",
    hint: "Synthetic — stands in for a second hours-derived category.",
    needsCustomerApportionment: false,
    needsCustomerHours: true,
    weCalculate: true,
  };
  const synthetic: readonly ExpenseCategory[] = [
    ordinary,
    firstHoursBased,
    secondHoursBased,
  ];

  it("omits every hours-based category, not just the first one named", () => {
    const result = transactionCategoriesFrom(synthetic);
    expect(result.map((c) => c.id)).not.toContain(firstHoursBased.id);
    expect(result.map((c) => c.id)).not.toContain(secondHoursBased.id);
  });

  it("keeps every ordinary category", () => {
    const result = transactionCategoriesFrom(synthetic);
    expect(result).toContain(ordinary);
  });
});
