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
    expenseDetails: [
      {
        id: "screwfix",
        source: "SCREWFIX DIRECT LTD",
        working: "£1,829.00 × 50% business use",
        claimed: "£914.50",
      },
      {
        id: "premier-inn",
        source: "PREMIER INN BIRMINGHAM",
        working: "£82.00",
        claimed: "£0.00",
      },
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
  const details = screen.getByRole("table", {
    name: "Supporting expense calculations",
  });
  expect(details).toBeTruthy();
  expect(
    screen.getByRole("columnheader", { name: "Calculation" }),
  ).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Claimed" })).toBeTruthy();
  expect(screen.getByText("SCREWFIX DIRECT LTD")).toBeTruthy();
  expect(screen.getByText("£1,829.00 × 50% business use")).toBeTruthy();
  expect(screen.getByText("£914.50")).toBeTruthy();
  expect(screen.getByText("£0.00")).toBeTruthy();

  fireEvent.click(turnover);
  expect(turnover.getAttribute("aria-expanded")).toBe("true");
  expect(expenses.getAttribute("aria-expanded")).toBe("true");
  const reason = screen.getByText("Box 9 holds business takings.");
  const callout = reason.closest('[data-slot="alert"]');
  if (!callout) throw new Error("PDF field explanation callout is missing");
  expect(callout.getAttribute("role")).toBe("note");
  expect(callout.textContent).toContain("Why this PDF field");
  const calculation = screen.getByText("Gross receipts rounded down");
  expect(calculation.compareDocumentPosition(callout)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
});
