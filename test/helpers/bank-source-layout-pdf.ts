import { PDF, rgb } from "@libpdf/core";
import { SYNTHETIC_BANK_WARNING, sourceStatement } from "./bank-source-pdf";

export const REGULATORY_FOOTER = [
  "Fable Bank Limited is a company registered in England No. 0000000. Registered Office:",
  "10 Imaginary Lane. Fable Bank Ltd is authorised by the Prudential Regulation Authority and regulated",
  "by the Financial Conduct Authority and the Prudential Regulation Authority. Our Financial Services Register number is 000000.",
];
export const COMPENSATION_INFORMATION =
  "Important information about compensation arrangements The account(s) listed in this statement are eligible for cover under the Financial Services Compensation Scheme (FSCS). We're covered by the FSCS. The FSCS compensate depositors if a bank can't meet its financial obligations. Most depositors – including most individuals and businesses – are covered by the scheme. We'll give you the FSCS information sheet and exclusions list once a year. This tells you what is and isn't covered by the FSCS in lots of detail. The FSCS protects eligible deposits up to £85,000 per person. The FSCS apply this limit to each person, and to the total combined amount of any money you have with the provider. For joint accounts, each account holder has a claim to their share separately. That means that in a joint account held by two eligible depositors, the maximum amount each person could claim is £85,000 each (for a total of £170,000). For more information about FSCS compensation, head to the FSCS website at www.FSCS.org.uk";

export async function bankSourceLayoutPdf(
  options: {
    reverse?: boolean;
    omitPot?: boolean;
    centered?: boolean;
    potAmount?: number;
    potPeriod?: string;
    extraInformation?: string;
    omitRow?: boolean;
    wrongTotal?: boolean;
    extraPotAmount?: boolean;
  } = {},
) {
  const statement = sourceStatement();
  if (options.reverse) statement.transactions.reverse();
  const pdf = PDF.create();
  const money = (n: number) => (n / 100).toFixed(2);
  for (let i = 0; i < 3; i++) {
    if (i === 1 && options.omitPot) continue;
    const page = pdf.addPage({ size: "a4" });
    const text = (value: string, x: number, y: number, size = 10) =>
      page.drawText(value, { x, y, size });
    for (const y of [810, 25])
      page.drawText(SYNTHETIC_BANK_WARNING, {
        x: 25,
        y,
        size: 12,
        color: rgb(0.75, 0, 0),
      });
    REGULATORY_FOOTER.forEach((line, n) => {
      text(line, 40, 90 - n * 12, 8);
    });
    if (i === 2) {
      let y = 750,
        line = "";
      for (const word of `${COMPENSATION_INFORMATION} ${options.extraInformation ?? ""}`.split(
        " ",
      )) {
        if ((line + word).length > 90) {
          text(line.trim(), 40, y);
          y -= 15;
          line = "";
        }
        line += `${word} `;
      }
      text(line.trim(), 40, y);
      continue;
    }
    text(i ? "Pot statement" : "Personal Account statement", 300, 760);
    text(
      options.potPeriod && i ? options.potPeriod : "01/05/2026 - 31/05/2026",
      300,
      740,
    );
    text("Robin Example", 40, 725);
    text("10 Imaginary Lane", 40, 680);
    const summary = i
      ? [
          [money(options.potAmount ?? 0), "Pot balance"],
          ["0.00", "Total outgoings"],
          ["+0.00", "Total deposits"],
        ]
      : [
          ["1140.00", "Personal Account balance"],
          ["0.00", "Balance in Pots"],
          [options.wrongTotal ? "-99.00" : "-100.00", "Total outgoings"],
          ["+1040.00", "Total deposits"],
        ];
    summary.forEach(([amount, label], n) => {
      text(amount.replace(/^(\+|-)?/, "$1£"), 480, 710 - n * 38);
      text(label, 420, 696 - n * 38);
    });
    if (i) {
      text("Pot type", 40, 550);
      text("Regular", 40, 535);
      text("Pot name", 40, 510);
      text("Fictional savings", 40, 495);
      text("There were no transactions during this period.", 40, 460);
      if (options.extraPotAmount) text("Unexplained amount £5.00", 40, 430);
      continue;
    }
    text("Account number: 00000099", 40, 575);
    text("Date", 40, 520);
    text("Description", 120, 520);
    text("(GBP) Amount", 380, 520);
    text("(GBP) Balance", 480, 520);
    statement.transactions.forEach((row, n) => {
      if (options.omitRow && n === 2) return;
      const y = 490 - n * 50;
      text(row.date.split("-").reverse().join("/"), 40, y);
      const words = row.description.split(" ");
      text(words.slice(0, 2).join(" "), 120, y + (options.centered ? 7 : 0));
      text(words.slice(2).join(" "), 120, y - (options.centered ? 7 : 13));
      text(money((row.moneyInPence ?? 0) - (row.moneyOutPence ?? 0)), 395, y);
      text(money(row.runningBalancePence ?? 0), 505, y);
    });
  }
  return pdf.save();
}
