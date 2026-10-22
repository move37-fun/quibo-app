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
    result: "£1,015",
    destination: "SA103S box 20",
    inputs: ["Confirmed statement costs £1,014.50"],
    formula: "£1,014.50 rounded up to £1,015",
    reason: "Box 20 holds actual allowable costs.",
    expenseBreakdown: [
      { label: "Confirmed statement costs", amount: "£1,014.50" },
    ],
    expenseDetails: [
      {
        id: "screwfix",
        source: "SCREWFIX DIRECT LTD",
        working: "£1,829.00 × 50% business use",
        claimedPence: 91_450,
        category: "tools_and_equipment",
        reason: null,
      },
      {
        id: "travis",
        source: "TRAVIS PERKINS",
        working: "£100.00",
        claimedPence: 10_000,
        category: "materials",
        reason: null,
      },
      {
        id: "premier-inn",
        source: "PREMIER INN BIRMINGHAM",
        working: "£82.00",
        claimedPence: 0,
        category: "not_claimed",
        reason: "You told us this was personal spending.",
      },
    ],
    expenseTotalPence: 101_450,
  },
];

afterEach(cleanup);

it("uses shadcn accordion buttons, starts with every calculation closed, and opens cards independently", () => {
  render(<ReturnCalculationExplanation rows={rows} />);
  expect(
    screen.getByRole("button", { name: "How your figures were calculated" }),
  ).toBeTruthy();
  const overview = screen.getByRole("button", {
    name: "How your figures were calculated",
  });
  expect(overview.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(overview);
  const turnover = screen.getByRole("button", { name: /Turnover.*£42,000/ });
  const expenses = screen.getByRole("button", {
    name: /Allowable expenses.*£1,015/,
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
  expect(screen.getAllByText("£1,014.50").length).toBeGreaterThan(0);
  const details = screen.getByRole("table", {
    name: "Supporting expense calculations",
  });
  expect(details).toBeTruthy();
  expect(
    screen.getByRole("columnheader", { name: "Calculation and decision" }),
  ).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Claimed" })).toBeTruthy();
  expect(screen.getByText("SCREWFIX DIRECT LTD")).toBeTruthy();
  expect(screen.getByText("£1,829.00 × 50% business use")).toBeTruthy();
  expect(screen.getAllByText("£914.50").length).toBeGreaterThan(0);
  expect(screen.getAllByText("£0.00").length).toBeGreaterThan(0);
  expect(screen.getByText("Tools & equipment")).toBeTruthy();
  expect(screen.getByText("Not claimed")).toBeTruthy();
  expect(
    screen.getByText(/Why £0\.00: You told us this was personal spending/),
  ).toBeTruthy();
  expect(screen.getByText("Tools & equipment subtotal")).toBeTruthy();
  expect(screen.getByText("Materials subtotal")).toBeTruthy();
  expect(screen.getByText("Overall claimed total")).toBeTruthy();
  expect(
    screen.getByText("Tools & equipment subtotal").closest("tr")?.textContent,
  ).toContain("£914.50");
  expect(
    screen.getByText("Materials subtotal").closest("tr")?.textContent,
  ).toContain("£100.00");
  expect(
    screen.getByText("Overall claimed total").closest("tr")?.textContent,
  ).toContain("£1,014.50");

  fireEvent.click(turnover);
  expect(turnover.getAttribute("aria-expanded")).toBe("true");
  expect(expenses.getAttribute("aria-expanded")).toBe("true");
  const reason = screen.getByText("Box 9 holds business takings.");
  const callout = reason.closest('[data-slot="alert"]');
  if (!callout) throw new Error("Filing guide explanation callout is missing");
  expect(callout.getAttribute("role")).toBe("note");
  expect(callout.textContent).toContain("Why this figure appears in the guide");
  const calculation = screen.getByText("Gross receipts rounded down");
  expect(calculation.compareDocumentPosition(callout)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
});
