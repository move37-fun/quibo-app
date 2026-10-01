import { expect, it } from "vitest";
import { calculationReportLines } from "./calculation-report";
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
