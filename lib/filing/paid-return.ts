import { SA103S_SHORT_FORM_TURNOVER_LIMIT } from "@/config/hmrc-boxes";
import { SA_PDF_TEMPLATE_VERSION } from "@/config/hmrc-pdf-layout";
import { canonicalTaxYear } from "@/config/live-questions";
import { RETAINED_RETURN_TEMPLATES } from "@/config/return-template-archive";
import {
  isSupportedTaxRegion,
  isTaxRegion,
  PERSONAL_ALLOWANCE,
} from "@/config/tax-rates";
import { class4NicOn, incomeTaxOn } from "@/lib/engine/calculator";
import { formatPence } from "@/lib/expense-form/copy";
import { parseCalculationBreakdown } from "@/lib/filing/calculation-breakdown";
import type { FormCalculationRow } from "@/lib/filing/form-calculation-explanation";
import {
  type PreparedReturn,
  prepareSa103sReturn,
} from "@/lib/filing/sa103s-return";
import type { AuthorizedFigures } from "@/lib/recompute/authorization-store";

/** Build a financial pack from a verified snapshot, never from filing-draft identity. */
export function preparePaidReturn(
  snapshot: AuthorizedFigures,
  options: { retained?: boolean } = {},
): PreparedReturn {
  const year = canonicalTaxYear(snapshot.taxYear);
  const retained =
    options.retained &&
    year !== null &&
    RETAINED_RETURN_TEMPLATES[year] !== undefined;
  if (
    !retained &&
    canonicalTaxYear(snapshot.taxYear) !==
      canonicalTaxYear(SA_PDF_TEMPLATE_VERSION)
  ) {
    throw new Error("unsupported_form_year");
  }
  if (
    !isTaxRegion(snapshot.taxRegion) ||
    !isSupportedTaxRegion(snapshot.taxRegion)
  ) {
    throw new Error("unsupported_region");
  }
  const values = [
    snapshot.box9,
    snapshot.box10,
    snapshot.box20,
    snapshot.box38,
    snapshot.box25 ?? 0,
    snapshot.box24_1 ?? 0,
  ];
  if (values.some((value) => !Number.isSafeInteger(value) || value < 0)) {
    throw new Error("invalid_figures");
  }
  if (snapshot.box9 >= SA103S_SHORT_FORM_TURNOVER_LIMIT) {
    throw new Error("turnover_above_short_form_limit");
  }
  if (
    snapshot.box20 + (snapshot.box25 ?? 0) + (snapshot.box24_1 ?? 0) >
    snapshot.box9 + snapshot.box10
  ) {
    throw new Error("net_loss");
  }
  return prepareSa103sReturn({
    personal: {
      identifiers: "handwritten",
      fullName: "",
      businessDescription: "Construction subcontractor",
      taxYear: snapshot.taxYear,
      region: snapshot.taxRegion,
    },
    figures: {
      turnover: snapshot.box9,
      otherBusinessIncome: snapshot.box10,
      totalAllowableExpenses: snapshot.box20,
      cisDeducted: snapshot.box38,
      capitalAllowances: snapshot.box25 ?? 0,
      zeroEmissionCarAllowance: snapshot.box24_1 ?? 0,
    },
  });
}

/** The purchased refund comes from the authorization, including old snapshots. */
export function authorizedRefundPence(snapshot: AuthorizedFigures): number {
  if (snapshot.overpaidPence !== undefined) return snapshot.overpaidPence;
  const profit = Math.max(
    0,
    snapshot.box9 +
      snapshot.box10 -
      snapshot.box20 -
      (snapshot.box25 ?? 0) -
      (snapshot.box24_1 ?? 0),
  );
  const tax =
    snapshot.taxDuePence ??
    Math.round(
      (incomeTaxOn(profit - PERSONAL_ALLOWANCE, snapshot.taxRegion) +
        class4NicOn(profit)) *
        100,
    );
  return snapshot.box38 * 100 - tax;
}

/** Explain the saved box arithmetic without inventing a live expense breakdown. */
export function authorizedCalculationRows(
  snapshot: AuthorizedFigures,
): FormCalculationRow[] {
  if (snapshot.calculationBreakdown !== undefined) {
    const breakdown = parseCalculationBreakdown(snapshot.calculationBreakdown);
    if (!breakdown) throw new Error("invalid_calculation_breakdown");
    return [...breakdown.rows];
  }
  const prepared = preparePaidReturn(snapshot, { retained: true });
  const rows = prepared.sa103s.map((entry) => ({
    id: `saved-box-${entry.box}`,
    box: entry.box,
    label: entry.label,
    inputs: snapshot.answerSummary ?? [
      "Figures saved when you confirmed your return.",
    ],
    formula:
      entry.box === "21"
        ? "Turnover + other business income − allowable expenses"
        : entry.box === "28" || entry.box === "31"
          ? "Profit − capital allowances"
          : "Copied from your confirmed return figures.",
    result: formatPence(entry.value * 100),
    destination: `SA103S box ${entry.box}`,
    reason:
      "This is the saved amount used in your purchased filing table. Later changes to your documents do not change it.",
  }));
  const refund = authorizedRefundPence(snapshot);
  const tax = snapshot.taxDuePence ?? snapshot.box38 * 100 - refund;
  rows.push({
    id: "saved-tax",
    box: "",
    label: "Income tax and Class 4 NI",
    inputs: ["Your saved taxable profit and tax region."],
    formula: "Income tax + Class 4 NI, as confirmed at purchase",
    result: formatPence(tax),
    destination: "Calculation appendix",
    reason: "The tax calculation saved with your authorized return.",
  });
  rows.push({
    id: "saved-refund",
    box: "",
    label: "Calculated refund",
    inputs: [
      `CIS deducted: ${formatPence(snapshot.box38 * 100)}`,
      `Income tax and Class 4 NI: ${formatPence(tax)}`,
    ],
    formula: "CIS deducted − income tax and Class 4 NI",
    result: formatPence(refund),
    destination: "Calculation appendix",
    reason:
      "HMRC decides the final repayment. These are the figures saved with your purchase.",
  });
  return rows;
}
