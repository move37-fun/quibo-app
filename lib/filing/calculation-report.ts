import { SA100_TR2_QUESTIONS } from "@/config/hmrc-pdf-layout";
import type { AuthorizedFigures } from "@/lib/recompute/authorization-store";
import {
  AMENDMENT_GUIDANCE,
  AMENDMENT_GUIDANCE_URL,
  REVISED_BEFORE_FILING_GUIDANCE,
  type RevisionPdfContext,
  revisionTitle,
} from "@/lib/return-revisions/filing-guidance";
import { parseCalculationBreakdown } from "./calculation-breakdown";
import { expenseCalculationGroups } from "./expense-calculation-groups";
import type { PreparedReturn } from "./sa103s-return";

export interface CalculationReportBlock {
  kind: "heading" | "paragraph";
  text: string;
}

const exactMoney = (pence: number) =>
  (pence / 100).toLocaleString("en-GB", { style: "currency", currency: "GBP" });

/** Print only saved working; legacy totals cannot reconstruct source-level evidence. */
export function calculationReportBlocks(
  prepared: PreparedReturn,
  answers: readonly string[],
  snapshot: AuthorizedFigures,
  revision?: RevisionPdfContext,
): CalculationReportBlock[] {
  const blocks: CalculationReportBlock[] = [
    {
      kind: "paragraph",
      text: "Keep this section for your records. It explains the figures on your return. HMRC determines the final repayment.",
    },
    {
      kind: "paragraph",
      text: `Tax year: ${snapshot.taxYear}. Business: ${prepared.sa100.businessDescription}.`,
    },
  ];
  const paragraph = (text: string) => {
    blocks.push({ kind: "paragraph", text });
  };
  if (revision) {
    blocks.unshift(
      { kind: "heading", text: revisionTitle(revision) },
      {
        kind: "paragraph",
        text:
          revision.filingStatus === "filed"
            ? AMENDMENT_GUIDANCE
            : REVISED_BEFORE_FILING_GUIDANCE,
      },
      ...(revision.filingStatus === "filed"
        ? [{ kind: "paragraph" as const, text: AMENDMENT_GUIDANCE_URL }]
        : []),
    );
  }
  if (snapshot.calculationBreakdown === undefined) {
    paragraph("An item-level breakdown was not saved for this purchase.");
    // Avoid implying that documents independently established declared amounts.
    for (const line of calculationReportLines(prepared, answers, snapshot)) {
      if (!line.startsWith("Sources:")) paragraph(line);
    }
    return blocks;
  }
  const breakdown = parseCalculationBreakdown(snapshot.calculationBreakdown);
  if (!breakdown) throw new Error("invalid_calculation_breakdown");
  for (const row of breakdown.rows) {
    blocks.push({ kind: "heading", text: row.label });
    // The richer source rows and category recap already carry these inputs once.
    for (const input of row.inputs) {
      const repeatedSource = row.expenseDetails?.some((detail) =>
        input.startsWith(`${detail.source}:`),
      );
      const repeatedCategory = row.expenseBreakdown?.some(
        (component) => input === `${component.label} ${component.amount}`,
      );
      if (!repeatedSource && !repeatedCategory) paragraph(input);
    }
    if (row.expenseBreakdown?.length) {
      paragraph("Expense components (these amounts make up the total):");
      for (const component of row.expenseBreakdown)
        paragraph(`${component.label}: ${component.amount}`);
    }
    if (row.expenseTotalPence !== undefined)
      paragraph(
        `Exact expense total before whole-pound rounding: ${exactMoney(row.expenseTotalPence)}`,
      );
    if (row.expenseDetails?.length) {
      paragraph(
        "Expense categories and source working (explain the components above; do not add them again):",
      );
      for (const group of expenseCalculationGroups(row.expenseDetails)) {
        paragraph(`${group.label} subtotal: ${exactMoney(group.subtotal)}`);
        for (const detail of group.items) {
          paragraph(
            `${detail.source}: ${detail.working}. ${exactMoney(detail.claimedPence)} claimed${detail.reason ? `. ${detail.reason}` : ""}`,
          );
        }
      }
    }
    paragraph(`Working: ${row.formula}`);
    paragraph(`Result: ${row.result}. Used in: ${row.destination}.`);
    if (row.reason) paragraph(row.reason);
  }
  blocks.push({ kind: "heading", text: "Your confirmed answers" });
  for (const answer of answers.length
    ? answers
    : ["No additional answers were recorded."])
    paragraph(answer);
  return blocks;
}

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
