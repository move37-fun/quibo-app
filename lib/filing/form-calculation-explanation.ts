import { CAPITAL_ALLOWANCE_RATES_BY_TAX_YEAR } from "@/config/capital-allowances";
import {
  type ExpenseCategoryId,
  USE_OF_HOME_FLAT_RATE_BANDS,
} from "@/config/expense-categories";
import { mileageRateTiersFor } from "@/config/live-questions";
import {
  CLASS4_NIC_BANDS,
  incomeTaxBandsFor,
  PERSONAL_ALLOWANCE,
  type TaxBand,
  type TaxRegion,
} from "@/config/tax-rates";
import { class4NicOn, incomeTaxOn } from "@/lib/engine/calculator";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { Answer } from "@/lib/live-questions/types";
import type { RecomputeResult } from "@/lib/recompute/types";

export interface ExpenseCalculationDetail {
  id: string;
  source: string;
  working: string;
  category: ExpenseCategoryId | "not_claimed";
  claimedPence: number;
  reason: string | null;
}

export interface FormCalculationRow {
  id: string;
  box?: string;
  label: string;
  inputs: readonly string[];
  formula: string;
  result: string;
  destination: string;
  reason: string;
  /** Populated on box 20: distinct components that sum to allowable expenses. */
  expenseBreakdown?: readonly { label: string; amount: string }[];
  /** Source-level working behind those components, without double counting them. */
  expenseDetails?: readonly ExpenseCalculationDetail[];
  /** Exact pre-rounding sum behind SA103S box 20. */
  expenseTotalPence?: number;
}

const money = (pounds: number, decimals = 0) =>
  pounds.toLocaleString("en-GB", {
    style: "currency",
    currency: "GBP",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
const fromPence = (pence: number) => money(pence / 100, 2);
const boxMoney = (value: number | null) =>
  value === null ? "Blank" : money(value);

/** Show the marginal slices fed to the shared tax engine. */
function taxBandInputs(
  amount: number,
  bands: readonly TaxBand[],
  label: string,
): string[] {
  return bands.flatMap((band) => {
    const slice = Math.max(
      0,
      Math.min(amount, band.to ?? Infinity) - band.from,
    );
    return slice > 0
      ? [
          `${label}: ${money(slice)} × ${band.rate * 100}% = ${money(slice * band.rate, 2)}`,
        ]
      : [];
  });
}

/** Explain the same recomputed figures passed to the preview's SA103S filler. */
export function formCalculationExplanation(
  result: RecomputeResult,
  region: TaxRegion,
  taxYear: string,
  answers: readonly Answer[] = [],
  applied?: AppliedAnswers,
): FormCalculationRow[] {
  const b = result.boxes;
  const e = result.expenses;
  const turnover = answers.find(
    (answer) => answer.kind === "turnover_declared",
  );
  const disposal = answers.find(
    (answer) => answer.kind === "disposal_proceeds",
  );
  // Recompute's total is authoritative. The difference is the separately
  // confirmed CIS materials component, which ExpenseComponents does not name.
  const cisMaterialsPence =
    e.totalPence -
    e.confirmedClaimsPence -
    e.manualCostsPence -
    e.missingVehiclePence -
    (e.vanPurchasePence ?? 0) -
    (e.mileagePence ?? 0) -
    (e.useOfHomePence ?? 0);
  const expenseComponents = [
    { label: "Confirmed statement costs", pence: e.confirmedClaimsPence },
    { label: "Extra costs you entered", pence: e.manualCostsPence },
    {
      label: "Additional vehicle costs after business-use adjustment",
      pence: e.missingVehiclePence,
    },
    {
      label: "Eligible van purchase after business-use adjustment",
      pence: e.vanPurchasePence ?? 0,
    },
    { label: "Business mileage", pence: e.mileagePence ?? 0 },
    { label: "Working from home flat rate", pence: e.useOfHomePence ?? 0 },
    { label: "Confirmed CIS materials cost", pence: cisMaterialsPence },
  ];
  const expenseInputs = expenseComponents
    .filter((component) => component.pence > 0)
    .map((component) => `${component.label} ${fromPence(component.pence)}`);
  const expenseDetails: ExpenseCalculationDetail[] = [];
  const addExpenseDetail = (
    id: string,
    source: string,
    working: string,
    category: ExpenseCalculationDetail["category"],
    claimedPence: number,
    reason: string | null = null,
    suffix = "",
  ) => {
    const explanation =
      claimedPence === 0
        ? (reason ??
          "No amount was confirmed as a business expense for this item.")
        : reason;
    expenseDetails.push({
      id,
      source,
      working,
      category,
      claimedPence,
      reason: explanation,
    });
    expenseInputs.push(
      `${source}: ${working} = ${fromPence(claimedPence)}${suffix}${explanation ? ` (${explanation})` : ""}`,
    );
  };
  const vehicleRoster = answers.find(
    (answer) => answer.kind === "vehicle_roster",
  );
  const vehicleLabel = (vehicleId: string) =>
    vehicleRoster?.kind === "vehicle_roster"
      ? (vehicleRoster.vehicles.find((vehicle) => vehicle.id === vehicleId)
          ?.label ?? "Your car")
      : "Your car";
  const motorcycleIds = new Set(
    vehicleRoster?.kind === "vehicle_roster"
      ? vehicleRoster.vehicles.flatMap((vehicle) =>
          vehicle.kind === "motorcycle" ? [vehicle.id] : [],
        )
      : [],
  );
  const businessMiles = answers.reduce(
    (sum, answer) =>
      answer.kind === "motor_method" &&
      answer.method === "mileage" &&
      !motorcycleIds.has(answer.vehicleId)
        ? sum + (answer.businessMiles ?? 0)
        : sum,
    0,
  );
  const mileageTiers = mileageRateTiersFor(taxYear);
  if (businessMiles > 0 && e.mileagePence !== null && mileageTiers) {
    const firstMiles = Math.min(
      businessMiles,
      mileageTiers[0]?.throughMiles ?? 0,
    );
    const laterMiles = businessMiles - firstMiles;
    addExpenseDetail(
      "mileage",
      "Mileage",
      `${firstMiles.toLocaleString("en-GB")} miles × ${mileageTiers[0]?.pencePerMile}p + ${laterMiles.toLocaleString("en-GB")} miles × ${mileageTiers[1]?.pencePerMile}p`,
      "motor_and_fuel",
      e.mileagePence,
    );
  }
  const homeHours = answers.find(
    (answer) => answer.kind === "use_of_home_hours",
  );
  const homeMonths = answers.find(
    (answer) => answer.kind === "use_of_home_months",
  );
  if (
    e.useOfHomePence !== null &&
    homeHours?.kind === "use_of_home_hours" &&
    homeMonths?.kind === "use_of_home_months"
  ) {
    const band = USE_OF_HOME_FLAT_RATE_BANDS.find(
      (candidate) =>
        homeHours.hoursPerMonth >= candidate.minHours &&
        (candidate.maxHours === null ||
          homeHours.hoursPerMonth <= candidate.maxHours),
    );
    if (band) {
      addExpenseDetail(
        "home",
        "Working from home",
        `${homeHours.hoursPerMonth} hours/month selects ${money(band.monthlyRate)}/month × ${homeMonths.monthsWorkedFromHome} months`,
        "use_of_home",
        e.useOfHomePence,
        e.useOfHomePence === 0
          ? "You entered no qualifying months worked from home."
          : null,
      );
    }
  }
  for (const answer of answers) {
    if (
      answer.kind !== "missing_vehicle_costs" ||
      answer.additionalPence === null ||
      answers.some(
        (candidate) =>
          candidate.kind === "motor_method" &&
          candidate.vehicleId === answer.vehicleId &&
          candidate.method === "mileage",
      )
    )
      continue;
    const privateUse = answers.find(
      (candidate) =>
        candidate.kind === "vehicle_private_use" &&
        candidate.vehicleId === answer.vehicleId,
    );
    if (privateUse?.kind === "vehicle_private_use") {
      addExpenseDetail(
        `additional-vehicle-${answer.vehicleId}`,
        "Additional vehicle cost",
        `${fromPence(answer.additionalPence)} × ${100 - privateUse.privateUsePercent}% business use`,
        "motor_and_fuel",
        Math.round(
          (answer.additionalPence * (100 - privateUse.privateUsePercent)) / 100,
        ),
        privateUse.privateUsePercent === 100
          ? "You marked this cost as 100% private use, so none is claimable."
          : null,
      );
    }
  }
  const vanDetails = answers.find((answer) => answer.kind === "van_details");
  if (e.vanPurchasePence && vanDetails?.kind === "van_details") {
    const privateUse = answers.find(
      (answer) =>
        answer.kind === "vehicle_private_use" &&
        answer.vehicleId === vanDetails.vehicleId,
    );
    if (privateUse?.kind === "vehicle_private_use") {
      addExpenseDetail(
        `van-purchase-${vanDetails.vehicleId}`,
        "Eligible van purchase",
        `${fromPence(vanDetails.purchasePence ?? 0)} × ${100 - privateUse.privateUsePercent}% business use`,
        "motor_and_fuel",
        e.vanPurchasePence,
      );
    }
  }
  const exclusionsByMerchant = new Map<
    string,
    { group: AppliedAnswers["excluded"][number]["group"]; reasons: Set<string> }
  >();
  for (const { group, reason } of applied?.excluded ?? []) {
    const existing = exclusionsByMerchant.get(group.merchantKey);
    if (existing) existing.reasons.add(reason);
    else
      exclusionsByMerchant.set(group.merchantKey, {
        group,
        reasons: new Set([reason]),
      });
  }
  const claimCountByMerchant = new Map<string, number>();
  for (const claim of applied?.confirmed ?? []) {
    const key = claim.proposal.group.merchantKey;
    claimCountByMerchant.set(key, (claimCountByMerchant.get(key) ?? 0) + 1);
  }
  for (const claim of applied?.confirmed ?? []) {
    const basis = claim.basis;
    const base =
      basis?.declaredSpentPence ??
      basis?.grossPence ??
      ((claimCountByMerchant.get(claim.proposal.group.merchantKey) ?? 0) > 1
        ? claim.claimablePence
        : claim.proposal.group.totalPence);
    const adjustment =
      basis?.privateUsePercent == null
        ? ""
        : ` × ${100 - basis.privateUsePercent}% business use`;
    const withdrawal =
      basis?.declaredSpentPence == null
        ? ""
        : `${fromPence(basis.grossPence)} withdrawn; ${fromPence(basis.declaredSpentPence)} declared for work`;
    let zeroReason: string | null = null;
    if (claim.claimablePence === 0) {
      if (basis?.privateUsePercent === 100) {
        zeroReason =
          "You marked this cost as 100% private use, so none is claimable.";
      } else if (basis?.declaredSpentPence === 0) {
        zeroReason = "You confirmed that none of this spending was for work.";
      } else {
        const exclusion = exclusionsByMerchant.get(
          claim.proposal.group.merchantKey,
        );
        zeroReason =
          (exclusion ? [...exclusion.reasons].join(" ") : null) ??
          (claim.proposal.group.totalPence === 0
            ? "The statements contain no outgoing amount for this merchant."
            : "No payments from this merchant were selected as work expenses.");
      }
    }
    addExpenseDetail(
      `merchant-${claim.proposal.group.merchantKey}-${expenseDetails.length}`,
      claim.proposal.group.exampleDescription,
      `${withdrawal || fromPence(base)}${adjustment}`,
      claim.category,
      claim.claimablePence,
      zeroReason,
      " claimed",
    );
  }
  const claimedMerchantKeys = new Set(
    (applied?.confirmed ?? []).map((claim) => claim.proposal.group.merchantKey),
  );
  for (const { group, reasons } of exclusionsByMerchant.values()) {
    if (claimedMerchantKeys.has(group.merchantKey)) continue;
    addExpenseDetail(
      `excluded-${group.merchantKey}`,
      group.exampleDescription,
      fromPence(group.totalPence),
      "not_claimed",
      0,
      [...reasons].join(" "),
    );
  }
  for (const cost of e.manualCosts ?? []) {
    addExpenseDetail(
      `manual-${cost.id}`,
      cost.label,
      "Work cost",
      cost.category,
      cost.workPence,
      cost.workPence === 0
        ? "You entered £0.00 as the work cost for this item."
        : null,
    );
  }
  if (cisMaterialsPence > 0) {
    addExpenseDetail(
      "cis-materials",
      "Materials deducted by CIS contractors",
      "Confirmed materials cost on CIS statements",
      "materials",
      cisMaterialsPence,
    );
  }
  // Older snapshots and incomplete explanation inputs may lack item-level
  // evidence. Keep the recap reconciled to recompute without assigning an
  // invented category or reason to money whose source is not available here.
  const itemizedPence = expenseDetails.reduce(
    (sum, detail) => sum + detail.claimedPence,
    0,
  );
  if (itemizedPence < e.totalPence) {
    addExpenseDetail(
      "other-confirmed-costs",
      "Other confirmed costs",
      "Included in the confirmed box 20 expense total",
      "other",
      e.totalPence - itemizedPence,
    );
  }

  const taxableProfit = b.box31 ?? 0;
  const taxableIncome = Math.max(0, taxableProfit - PERSONAL_ALLOWANCE);
  const incomeTax = incomeTaxOn(taxableIncome, region);
  const class4 = class4NicOn(taxableProfit);
  const taxDue = fromPence(result.taxDuePence);
  const overpayment = fromPence(result.overpaidPence);
  const balanceResult =
    result.overpaidPence >= 0
      ? overpayment
      : `${fromPence(-result.overpaidPence)} due`;
  const firstYearPence = (result.capitalAllowances ?? [])
    .filter(
      (allowance) =>
        allowance.kind === "allowed" &&
        allowance.treatment === "first_year_zero_emission",
    )
    .reduce(
      (sum, allowance) =>
        sum + (allowance.kind === "allowed" ? allowance.allowancePence : 0),
      0,
    );
  const writingDownPence = (result.capitalAllowances ?? [])
    .filter(
      (allowance) =>
        allowance.kind === "allowed" &&
        allowance.treatment !== "first_year_zero_emission",
    )
    .reduce(
      (sum, allowance) =>
        sum + (allowance.kind === "allowed" ? allowance.allowancePence : 0),
      0,
    );
  const allowanceInputs = (treatment: "first_year" | "writing_down") =>
    (result.capitalAllowances ?? [])
      .filter(
        (allowance) =>
          allowance.kind === "allowed" &&
          (allowance.treatment === "first_year_zero_emission") ===
            (treatment === "first_year"),
      )
      .map((allowance) => {
        if (allowance.kind !== "allowed") return "";
        const acquisition = answers.find(
          (answer) =>
            answer.kind === "vehicle_acquisition" &&
            answer.vehicleId === allowance.vehicleId,
        );
        const privateUse = answers.find(
          (answer) =>
            answer.kind === "vehicle_private_use" &&
            answer.vehicleId === allowance.vehicleId,
        );
        const rates = CAPITAL_ALLOWANCE_RATES_BY_TAX_YEAR[taxYear];
        const rate = rates
          ? allowance.treatment === "first_year_zero_emission"
            ? rates.zeroEmission
            : allowance.treatment === "main_pool"
              ? rates.mainRate
              : rates.highEmission
          : null;
        return acquisition?.kind === "vehicle_acquisition" &&
          privateUse?.kind === "vehicle_private_use" &&
          rate !== null
          ? `${vehicleLabel(allowance.vehicleId)}: ${fromPence(acquisition.costPence ?? 0)} cost × ${rate * 100}% allowance × ${100 - privateUse.privateUsePercent}% business use = ${fromPence(allowance.allowancePence)}`
          : `${vehicleLabel(allowance.vehicleId)}: ${fromPence(allowance.allowancePence)} allowance`;
      });

  return [
    {
      id: "turnover",
      box: "9",
      label: "Turnover",
      inputs: [
        `Your confirmed turnover before CIS: ${turnover?.kind === "turnover_declared" ? fromPence(turnover.turnoverPence) : money(b.box9)}`,
      ],
      formula: "Gross turnover, rounded down to whole pounds",
      result: money(b.box9),
      destination: "SA103S box 9",
      reason:
        "Box 9 is business takings before the contractor deducted CIS tax.",
    },
    {
      id: "other-income",
      box: "10",
      label: "Other business income",
      inputs: [
        `Eligible disposal proceeds: ${disposal?.kind === "disposal_proceeds" && b.box10 !== null ? fromPence(disposal.proceedsPence) : money(b.box10 ?? 0)}`,
      ],
      formula:
        "Eligible proceeds, rounded down to whole pounds; leave blank if none",
      result: boxMoney(b.box10),
      destination: "SA103S box 10",
      reason:
        "A sale of previously expensed business equipment is income outside CIS turnover. Unsupported disposals are excluded before this page.",
    },
    {
      id: "expenses",
      box: "20",
      label: "Allowable expenses",
      inputs: expenseInputs,
      expenseBreakdown: expenseComponents
        .filter((component) => component.pence > 0)
        .map((component) => ({
          label: component.label,
          amount: fromPence(component.pence),
        })),
      expenseDetails,
      expenseTotalPence: e.totalPence,
      formula: `${fromPence(e.totalPence)} in confirmed costs, rounded up to ${money(b.box20)}`,
      result: money(b.box20),
      destination: "SA103S box 20",
      reason:
        "The short self-employment form accepts one total for actual allowable work costs. The component amounts do not occupy separate PDF boxes.",
    },
    {
      id: "profit",
      box: "21",
      label: "Net profit",
      inputs: [
        `Box 9 ${money(b.box9)}`,
        `Box 10 ${money(b.box10 ?? 0)}`,
        `Box 20 ${money(b.box20)}`,
      ],
      formula: `${money(b.box9)} + ${money(b.box10 ?? 0)} − ${money(b.box20)} = ${money(b.box21)}`,
      result: money(b.box21),
      destination: "SA103S box 21",
      reason: "The form defines net profit as boxes 9 and 10 less box 20.",
    },
    {
      id: "zero-emission",
      box: "24.1",
      label: "New zero-emission car allowance",
      inputs: [
        `Qualifying first-year allowance total: ${fromPence(firstYearPence)}`,
        ...allowanceInputs("first_year"),
      ],
      formula:
        "Qualifying 100% allowance after business-use adjustment, rounded up; blank if none",
      result: boxMoney(b.box24_1),
      destination: "SA103S box 24.1",
      reason:
        "A qualifying new zero-emission car uses the first-year allowance box, not ordinary expenses in box 20.",
    },
    {
      id: "car-allowance",
      box: "25",
      label: "Other car capital allowances",
      inputs: [
        `Qualifying writing-down allowance total: ${fromPence(writingDownPence)}`,
        ...allowanceInputs("writing_down"),
      ],
      formula:
        "Writing-down allowance after business-use adjustment, rounded up; blank if none",
      result: boxMoney(b.box25),
      destination: "SA103S box 25",
      reason:
        "A car claimed on actual costs receives capital allowance relief here, rather than as a box 20 expense.",
    },
    {
      id: "taxable-profit",
      box: "28",
      label: "Taxable business profit",
      inputs: [
        `Box 21 ${money(b.box21)}`,
        `Box 24.1 ${money(b.box24_1 ?? 0)}`,
        `Box 25 ${money(b.box25 ?? 0)}`,
      ],
      formula: `${money(b.box21)} − ${money(b.box24_1 ?? 0)} − ${money(b.box25 ?? 0)} = ${money(b.box21 - (b.box24_1 ?? 0) - (b.box25 ?? 0))}`,
      result: boxMoney(b.box28),
      destination: "SA103S box 28",
      reason:
        "Capital allowances reduce profit for tax. This box is left blank if the result is not positive.",
    },
    {
      id: "total-profit",
      box: "31",
      label: "Total taxable profit",
      inputs: [`Box 28 ${money(b.box28 ?? 0)}`],
      formula: "Box 28 + £0 other profits − £0 losses",
      result: boxMoney(b.box31),
      destination: "SA103S box 31",
      reason:
        "The supported route has no other business profits or losses to add or subtract. A nonpositive amount is left blank.",
    },
    {
      id: "cis",
      box: "38",
      label: "CIS tax deducted",
      inputs: [
        `Your confirmed CIS deductions: ${turnover?.kind === "turnover_declared" ? fromPence(turnover.cisDeductedPence) : money(b.box38)}`,
      ],
      formula: "CIS deductions rounded up to whole pounds",
      result: money(b.box38),
      destination: "SA103S box 38",
      reason:
        "Box 38 records tax contractors have already deducted from your CIS payments.",
    },
    {
      id: "tax",
      label: "Indicative tax and Class 4 National Insurance",
      inputs: [
        `Box 31 profit ${money(taxableProfit)}`,
        `Personal allowance ${money(PERSONAL_ALLOWANCE)}`,
        `Taxable income ${money(taxableIncome)}`,
        ...taxBandInputs(
          taxableIncome,
          incomeTaxBandsFor(region),
          "Income tax band",
        ),
        ...taxBandInputs(taxableProfit, CLASS4_NIC_BANDS, "Class 4 NI band"),
      ],
      formula: `${money(incomeTax, 2)} income tax + ${money(class4, 2)} Class 4 NI = ${taxDue}`,
      result: taxDue,
      destination: "Preview PDF calculation appendix; no SA103S money box",
      reason:
        "This is an estimate from the supported 2025/26 bands. HMRC determines the final overall liability using the full return.",
    },
    {
      id: "overpayment",
      label:
        result.overpaidPence >= 0
          ? "Indicative CIS overpayment"
          : "Indicative balance due",
      inputs: [
        `Box 38 CIS deductions ${money(b.box38, 2)}`,
        `Indicative tax and NI ${taxDue}`,
      ],
      formula: `${money(b.box38, 2)} − ${taxDue} = ${overpayment}`,
      result: balanceResult,
      destination: "Preview PDF calculation appendix; no SA103S money box",
      reason:
        "CIS deducted less indicative tax and Class 4 NI gives this balance. HMRC determines the final amount from the full return.",
    },
  ];
}
