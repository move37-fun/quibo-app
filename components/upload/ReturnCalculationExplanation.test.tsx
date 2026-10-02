// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import "../../test/dom-stubs";
import type { FormCalculationRow } from "@/lib/filing/form-calculation-explanation";
import { ReturnCalculationExplanation } from "./ReturnCalculationExplanation";

const rows: FormCalculationRow[] = [
  {
    id: "turnover",
    label: "Turnover",
    result: "£42,000",
    destination: "SA103S box 9",
    inputs: ["Customer answer £42,000"],
    formula: "Gross receipts rounded down",
    reason: "Box 9 holds business takings.",
  },
  {
    id: "expenses",
    label: "Allowable expenses",
    result: "£5,000",
    destination: "SA103S box 20",
    inputs: ["Confirmed statement costs £4,000", "Manual costs £1,000"],
    formula: "£4,000 + £1,000 = £5,000",
    reason: "Box 20 holds actual allowable costs.",
    expenseBreakdown: [
      { label: "Confirmed statement costs", amount: "£4,000" },
      { label: "Manual costs", amount: "£1,000" },
    ],
  },
];

afterEach(cleanup);

it("uses shadcn accordion buttons, starts with every calculation closed, and opens cards independently", () => {
  render(<ReturnCalculationExplanation rows={rows} />);
  expect(
    screen.getByRole("button", { name: "How your figures were calculated" }),
  ).toBeTruthy();
  const turnover = screen.getByRole("button", { name: /Turnover.*£42,000/ });
  const expenses = screen.getByRole("button", {
    name: /Allowable expenses.*£5,000/,
  });
  expect(turnover.getAttribute("aria-expanded")).toBe("false");
  expect(expenses.getAttribute("aria-expanded")).toBe("false");

  fireEvent.click(expenses);
  expect(expenses.getAttribute("aria-expanded")).toBe("true");
  expect(turnover.getAttribute("aria-expanded")).toBe("false");
  expect(
    screen.getByRole("table", { name: "Allowable expense inputs" }),
  ).toBeTruthy();
  expect(screen.getByText("Confirmed statement costs")).toBeTruthy();
  expect(screen.getByText("£4,000")).toBeTruthy();

  fireEvent.click(turnover);
  expect(turnover.getAttribute("aria-expanded")).toBe("true");
  expect(expenses.getAttribute("aria-expanded")).toBe("true");
});
