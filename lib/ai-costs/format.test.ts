import { expect, it } from "vitest";
import { formatAiCost } from "./format";

it.each([
  ["0", "US$0.00"],
  ["7500000", "< US$0.01"],
  ["14000000", "US$0.01"],
  ["10025000000000000000", "US$10,025,000,000.00"],
])("formats %s without floating-point money", (value, expected) => {
  expect(formatAiCost(value)).toBe(expected);
});
it("shows precise details and a lower bound for positive sub-microdollar costs", () => {
  expect(formatAiCost("7500000", true)).toBe("US$0.0075");
  expect(formatAiCost("1", true)).toBe("< US$0.000001");
});
