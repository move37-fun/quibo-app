import { expect, it } from "vitest";
import {
  EXPENSE_CATEGORIES,
  NEVER_ALLOWABLE,
} from "@/config/expense-categories";
import { rulesDescriptor } from "./rules-descriptor";

it("derives displayed taxonomy and exclusion counts from code-owned rules", () => {
  const rules = rulesDescriptor();
  expect(rules.find((rule) => rule.id === "taxonomy")?.detail).toContain(
    `${EXPENSE_CATEGORIES.length} configured categories`,
  );
  expect(rules.find((rule) => rule.id === "exclusions")?.detail).toContain(
    `${NEVER_ALLOWABLE.length} narrow deny-list phrases`,
  );
  expect(rules.map((rule) => rule.authority)).toContain("Downstream review");
});
