import { PDF, rgb } from "@libpdf/core";
import type { ParsedBankStatement } from "../../lib/statement-parse/types";

export const SYNTHETIC_BANK_WARNING =
  "SYNTHETIC TEST DOCUMENT / NOT A REAL BANK STATEMENT";

export function sourceStatement(): ParsedBankStatement {
  return {
    statementCurrency: "GBP",
    accountLabel: "Fable current account",
    accountNumberLast4: "0099",
    periodStart: "2026-05-01",
    periodEnd: "2026-05-31",
    openingBalancePence: null,
    closingBalancePence: null,
    unreadable: [],
    transactions: [
      {
        date: "2026-05-02",
        description: "FABLE BUILDERS invoice 42",
        moneyInPence: 100000,
        moneyOutPence: null,
        runningBalancePence: 120000,
      },
      {
        date: "2026-05-03",
        description: "CARD TOOL STORE reference 17",
        moneyInPence: null,
        moneyOutPence: 2500,
        runningBalancePence: 117500,
      },
      {
        date: "2026-05-04",
        description: "FABLE FAMILY GROCERIES",
        moneyInPence: null,
        moneyOutPence: 3500,
        runningBalancePence: 114000,
      },
      {
        date: "2026-05-05",
        description: "FABLE SAVINGS TRANSFER",
        moneyInPence: null,
        moneyOutPence: 4000,
        runningBalancePence: 110000,
      },
      {
        date: "2026-05-06",
        description: "FABLE SAVINGS RETURN",
        moneyInPence: 4000,
        moneyOutPence: null,
        runningBalancePence: 114000,
      },
    ],
  };
}

/** Real PDF bytes with independently drawn cells, for verifier and corpus fixtures. */
export async function bankSourcePdf(
  statement = sourceStatement(),
  options: {
    signed?: boolean;
    rowsPerPage?: number;
    headerlessContinuation?: boolean;
    pageNumbers?: number[];
    informationPage?: boolean;
    blankPage?: boolean;
    currency?: string;
    extraMoney?: boolean;
    omitPeriod?: boolean;
  } = {},
): Promise<Uint8Array> {
  const pdf = PDF.create();
  const perPage = options.rowsPerPage ?? 20;
  const count = Math.ceil(statement.transactions.length / perPage);
  const total =
    count + Number(!!options.informationPage) + Number(!!options.blankPage);
  const money = (value: number) => (value / 100).toFixed(2);
  for (let n = 0; n < total; n++) {
    const page = pdf.addPage({ size: "a4" });
    const text = (value: string, x: number, y: number, size = 10) =>
      page.drawText(value, { x, y, size });
    page.drawText(SYNTHETIC_BANK_WARNING, {
      x: 25,
      y: 810,
      size: 12,
      color: rgb(0.75, 0, 0),
    });
    page.drawText(SYNTHETIC_BANK_WARNING, {
      x: 25,
      y: 28,
      size: 12,
      color: rgb(0.75, 0, 0),
    });
    text(`Page ${options.pageNumbers?.[n] ?? n + 1} of ${total}`, 250, 50);
    if (options.blankPage && n === total - 1) continue;
    if (n >= count) {
      text("Important information", 40, 750);
      text("Keep this statement for your records.", 40, 720);
      continue;
    }
    text("Fable Example Bank - fictional account", 40, 775, 14);
    text("Robin Example - 10 Imaginary Lane", 40, 750);
    text(
      `Account number: 0000${statement.accountNumberLast4 ?? "0099"}`,
      40,
      730,
    );
    text(`Currency: ${options.currency ?? "GBP"}`, 40, 710);
    if (!options.omitPeriod)
      text(
        `Statement period: ${statement.periodStart} to ${statement.periodEnd}`,
        40,
        690,
      );
    let y = 645;
    if (!(options.headerlessContinuation && n > 0)) {
      text("Date", 40, y);
      text("Type", 110, y);
      text("Narrative", 150, y);
      if (options.signed) text("Amount GBP", 375, y);
      else {
        text("IN", 375, y);
        text("OUT", 440, y);
      }
      text("Balance", 510, y);
    }
    y -= 30;
    for (const row of statement.transactions.slice(
      n * perPage,
      (n + 1) * perPage,
    )) {
      text(row.date, 40, y);
      text(row.moneyInPence !== null ? "BGC" : "CARD", 110, y);
      const words = row.description.split(" ");
      text(words.slice(0, 3).join(" "), 150, y);
      text(words.slice(3).join(" "), 150, y - 12);
      if (options.signed)
        text(money((row.moneyInPence ?? 0) - (row.moneyOutPence ?? 0)), 375, y);
      else {
        if (row.moneyInPence !== null) text(money(row.moneyInPence), 375, y);
        if (row.moneyOutPence !== null) text(money(row.moneyOutPence), 440, y);
      }
      text(money(row.runningBalancePence ?? 0), 510, y);
      y -= 36;
    }
    if (options.extraMoney) text("Unclassified charges 5.00", 40, y - 20);
  }
  return pdf.save();
}
