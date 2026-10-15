import { expect, it } from "vitest";
import {
  demoAnswers,
  demoApplied,
  demoResult,
  demoSnapshot,
} from "@/app/dev/return-preview/fixture";
import { buildCalculationBreakdown } from "./calculation-breakdown";
import {
  calculationReportBlocks,
  calculationReportLines,
} from "./calculation-report";
import { prepareSa103sReturn } from "./sa103s-return";
import { SAMPLE_RETURN_INPUT } from "./sample-return";

it("explains box arithmetic and includes every confirmed answer", () => {
  const prepared = prepareSa103sReturn(SAMPLE_RETURN_INPUT);
  const answers = [
    "turnover declared: Paid £30,000",
    "disposal proceeds: Sold for £750",
  ];
  const lines = calculationReportLines(prepared, answers, {
    taxDuePence: 100_000,
    overpaidPence: 500_000,
  });
  expect(lines.find((line) => line.includes("box 21 profit"))).toContain(" + ");
  expect(lines).toContain(answers[0]);
  expect(lines).toContain(answers[1]);
  expect(lines.some((line) => line.includes("SA100 TR2"))).toBe(true);
  expect(
    lines.some((line) => line.includes("Indicative CIS overpayment")),
  ).toBe(true);
});

it("prints saved sources, category totals and every zero-claim reason", () => {
  const breakdown = buildCalculationBreakdown(
    demoResult,
    "rest_of_uk",
    "2025/26",
    demoAnswers,
    demoApplied,
  );
  const expense = breakdown.rows.find((row) => row.box === "20");
  if (!expense) throw new Error("Missing expenses");
  expense.expenseDetails = [
    ...(expense.expenseDetails ?? []),
    {
      id: "excluded",
      source: "Personal shopping",
      category: "not_claimed",
      claimedPence: 0,
      working: "£20 spent; £0 claimed",
      reason: "You confirmed this was personal spending.",
    },
  ];
  const prepared = prepareSa103sReturn(SAMPLE_RETURN_INPUT);
  const text = calculationReportBlocks(prepared, ["Confirmed insurance"], {
    ...demoSnapshot,
    calculationBreakdown: breakdown,
  })
    .map((block) => block.text)
    .join("\n");
  expect(text).toContain("£5,000.00");
  expect(text).toContain("Personal shopping");
  expect(text).toContain("You confirmed this was personal spending.");
  expect(text).toContain("£0.00 claimed");
  expect(text.match(/Confirmed insurance/g)).toHaveLength(1);
  expect(text).toContain("20%");
  expect(text.match(/DEMO MOBILE BILL/g)).toHaveLength(1);
});

it("prints the customer's excluded source from the applied preview fixture", () => {
  const text = calculationReportBlocks(
    prepareSa103sReturn(SAMPLE_RETURN_INPUT),
    [],
    demoSnapshot,
  )
    .map((block) => block.text)
    .join("\n");
  expect(text).toContain("DEMO PERSONAL SHOPPING");
  expect(text).toContain("£0.00 claimed");
});

it("labels a historical pack's missing detail without inventing live working", () => {
  const blocks = calculationReportBlocks(
    prepareSa103sReturn(SAMPLE_RETURN_INPUT),
    [],
    { ...demoSnapshot, calculationBreakdown: undefined },
  );
  expect(blocks.map((block) => block.text).join("\n")).toContain(
    "An item-level breakdown was not saved for this purchase.",
  );
});

it("labels a negative CIS balance as tax due instead of an overpayment", () => {
  const prepared = prepareSa103sReturn(SAMPLE_RETURN_INPUT);
  const lines = calculationReportLines(prepared, [], {
    taxDuePence: 700_000,
    overpaidPence: -100_000,
  });
  expect(lines.some((line) => line.includes("Indicative balance due"))).toBe(
    true,
  );
  expect(
    lines.some((line) => line.includes("Indicative CIS overpayment")),
  ).toBe(false);
});

it("groups mixed manual and statement sources under their actual category subtotal", () => {
  const breakdown = buildCalculationBreakdown(
    demoResult,
    "rest_of_uk",
    "2025/26",
    demoAnswers,
    demoApplied,
  );
  const expense = breakdown.rows.find((row) => row.box === "20");
  if (!expense) throw new Error("Missing expenses");
  expense.expenseDetails = [
    {
      id: "statement",
      source: "Statement phone bill",
      category: "phone_and_internet",
      claimedPence: 8000,
      working: "£100 x 80% = £80",
      reason: null,
    },
    {
      id: "manual",
      source: "Confirmed phone top-up",
      category: "phone_and_internet",
      claimedPence: 2000,
      working: "£20 confirmed",
      reason: null,
    },
    {
      id: "home",
      source: "Home allowance",
      category: "use_of_home",
      claimedPence: 1000,
      working: "£10 confirmed",
      reason: null,
    },
    {
      id: "personal",
      source: "Personal shop",
      category: "not_claimed",
      claimedPence: 0,
      working: "£0 claimed",
      reason: "Personal spending",
    },
  ];
  const text = calculationReportBlocks(
    prepareSa103sReturn(SAMPLE_RETURN_INPUT),
    [],
    { ...demoSnapshot, calculationBreakdown: breakdown },
  )
    .map((block) => block.text)
    .join("\n");
  expect(text).toContain("Phone & internet subtotal: £100.00");
  expect(text).toContain("Working from home subtotal: £10.00");
  expect(text).toContain("Not claimed subtotal: £0.00");
  expect(text.indexOf("Phone & internet subtotal")).toBeLessThan(
    text.indexOf("Statement phone bill"),
  );
  expect(text.indexOf("Confirmed phone top-up")).toBeLessThan(
    text.indexOf("Working from home subtotal"),
  );
  expect(text).toContain("Expense components");
  expect(text).not.toContain("Expense categories (these components");
});

it.each(["filed", "not_filed"] as const)(
  "prints revision instructions for %s",
  (status) => {
    const text = calculationReportBlocks(
      prepareSa103sReturn(SAMPLE_RETURN_INPUT),
      [],
      demoSnapshot,
      { version: 2, filingStatus: status },
    )
      .map((b) => b.text)
      .join("\n");
    expect(text).toContain(
      status === "filed"
        ? "Amendment, revision 2"
        : "Revised return 2, prepared before filing",
    );
    expect(text).toContain(
      status === "filed"
        ? "does not amend your return with HMRC"
        : "Use this revised version",
    );
  },
);
