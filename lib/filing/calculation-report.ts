import { SA100_TR2_QUESTIONS } from "@/config/hmrc-pdf-layout";
import type { PreparedReturn } from "./sa103s-return";

const pounds = (value: number) =>
  `£${value.toLocaleString("en-GB", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

/** Customer copy of the same box values passed to the official form filler. */
export function calculationReportLines(
  prepared: PreparedReturn,
  answers: readonly string[] = [],
  tax?: { taxDuePence?: number; overpaidPence?: number },
): string[] {
  const boxes = new Map(
    prepared.sa103s.map((entry) => [entry.box, entry.value]),
  );
  const value = (box: string) => boxes.get(box) ?? 0;
  const lines = [
    `Tax year: ${prepared.sa100.taxYear}`,
    `Business: ${prepared.sa100.businessDescription}`,
    "Sources: supplied CIS and bank documents, and the customer's confirmed answers.",
    `SA103S box 9 turnover: ${pounds(value("9"))}`,
    `SA103S box 10 other business income: ${pounds(value("10"))}`,
    `SA103S box 20 allowable expenses: ${pounds(value("20"))}`,
    `SA103S box 21 profit: ${pounds(value("9"))} + ${pounds(value("10"))} - ${pounds(value("20"))} = ${pounds(value("21"))}`,
    `SA103S box 24.1 zero-emission car allowance: ${pounds(value("24.1"))}`,
    `SA103S box 25 car capital allowances: ${pounds(value("25"))}`,
    `SA103S box 28 taxable profit: ${pounds(value("28"))}`,
    `SA103S box 31 total taxable profit: ${pounds(value("31"))}`,
    `SA103S box 38 CIS tax deducted: ${pounds(value("38"))}`,
  ];
  if (tax?.taxDuePence !== undefined && tax?.overpaidPence !== undefined) {
    const balance =
      tax.overpaidPence >= 0
        ? `Indicative CIS overpayment: ${pounds(tax.overpaidPence / 100)}`
        : `Indicative balance due: ${pounds(-tax.overpaidPence / 100)}`;
    lines.push(
      `Indicative income tax and Class 4 NI on supplied self-employment: ${pounds(tax.taxDuePence / 100)}`,
      `${balance}. HMRC determines the final overall liability.`,
    );
  }
  if (prepared.sa100.identifiers === "printed") {
    const p = prepared.sa100;
    lines.push(
      `Business started in the year: ${p.trading.startedInYear ? `Yes, ${p.trading.startDate}` : "No"}`,
      `Business ceased in the year: ${p.trading.ceasedInYear ? `Yes, ${p.trading.ceaseDate}` : "No"}`,
      `Accounting date used on SA103S: ${p.accountingDate}`,
      ...SA100_TR2_QUESTIONS.map(
        ({ key }) =>
          `SA100 TR2 ${key.replace(/([A-Z])/g, " $1").toLowerCase()}: ${p.supplementaryPages[key] ? "Yes" : "No"}`,
      ),
    );
  }
  lines.push("Completed calculator questions and confirmed answers:");
  lines.push(
    ...(answers.length ? answers : ["No additional answers were recorded."]),
  );
  return lines;
}
