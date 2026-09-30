import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { Vehicle, VehicleMethod } from "@/lib/live-questions/method-lock";
import type { Answer } from "@/lib/live-questions/types";
import type { Pence } from "@/lib/statement-parse/money";

export const REVIEW_COST_GROUPS = [
  {
    id: "tools_and_equipment",
    label: "Tools & equipment",
    category: "tools_and_equipment",
  },
  { id: "materials", label: "Materials", category: "materials" },
  { id: "van", label: "Van costs", category: "motor_and_fuel" },
  {
    id: "protective_clothing",
    label: "Workwear & boots",
    category: "protective_clothing",
  },
  {
    id: "phone_and_internet",
    label: "Phone & internet",
    category: "phone_and_internet",
  },
  {
    id: "travel_and_accommodation",
    label: "Travel & accommodation",
    category: "travel_and_subsistence",
  },
  { id: "food", label: "Food", category: "travel_and_subsistence" },
  {
    id: "professional_fees",
    label: "Professional fees",
    category: "professional_fees",
  },
  { id: "other", label: "Other work costs", category: "other" },
] as const satisfies readonly {
  id: string;
  label: string;
  category: ExpenseCategoryId;
}[];

export type ReviewCostGroupId = (typeof REVIEW_COST_GROUPS)[number]["id"];

export interface ManualCostItem {
  id: string;
  label: string;
  group: ReviewCostGroupId;
  category: ExpenseCategoryId;
  month: string;
  workPence: Pence;
}

export const MAX_MANUAL_ITEMS = 50;
export const MAX_MANUAL_ITEM_PENCE = 100_000_000;
export const MAX_MANUAL_TOTAL_PENCE = 100_000_000;
export const MAX_MANUAL_LABEL_LENGTH = 120;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export function manualCostMonthLabel(month: string): string {
  const [year, number] = month.split("-");
  return `${MONTH_NAMES[Number(number) - 1] ?? month} ${year}`;
}

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function categoryForReviewGroup(
  group: ReviewCostGroupId,
): ExpenseCategoryId {
  return (
    REVIEW_COST_GROUPS.find((entry) => entry.id === group)?.category ?? "other"
  );
}

export function manualVanEligible(
  vehicles: readonly Vehicle[],
  currentYearMethods: readonly VehicleMethod[],
): boolean {
  return (
    vehicles.length === 1 &&
    vehicles[0].kind === "van" &&
    currentYearMethods.some(
      (entry) =>
        entry.vehicleId === vehicles[0].id && entry.method === "actuals",
    )
  );
}

export function manualCostsFromAnswers(
  answers: readonly Answer[],
): readonly ManualCostItem[] {
  const latest = [...answers]
    .reverse()
    .find((answer) => answer.kind === "additional_expenses");
  return latest?.kind === "additional_expenses" ? latest.items : [];
}

export function manualCostTotal(items: readonly ManualCostItem[]): Pence {
  return items.reduce((total, item) => total + item.workPence, 0);
}

function isGroup(value: unknown): value is ReviewCostGroupId {
  return REVIEW_COST_GROUPS.some((entry) => entry.id === value);
}

function monthInTaxYear(month: string, taxYear: string): boolean {
  const match = /^(\d{4})\/(\d{2})$/.exec(taxYear);
  const paid = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match || !paid) return false;
  const start = Number(match[1]);
  if (Number(match[2]) !== (start + 1) % 100) return false;
  const year = Number(paid[1]);
  const monthNumber = Number(paid[2]);
  return (
    (year === start && monthNumber >= 4) ||
    (year === start + 1 && monthNumber <= 3)
  );
}

export function validateManualCostAnswer(
  answer: unknown,
  taxYear: string,
  vehicles: readonly Vehicle[],
  currentYearMethods: readonly VehicleMethod[],
): answer is Extract<Answer, { kind: "additional_expenses" }> {
  if (typeof answer !== "object" || answer === null) return false;
  const candidate = answer as Record<string, unknown>;
  if (
    candidate.kind !== "additional_expenses" ||
    candidate.questionId !== "additional_expenses" ||
    !Array.isArray(candidate.items) ||
    candidate.items.length > MAX_MANUAL_ITEMS
  )
    return false;

  const ids = new Set<string>();
  let total = 0;
  for (const value of candidate.items) {
    if (typeof value !== "object" || value === null) return false;
    const item = value as Record<string, unknown>;
    if (
      typeof item.id !== "string" ||
      !UUID.test(item.id) ||
      ids.has(item.id) ||
      typeof item.label !== "string" ||
      item.label.length === 0 ||
      item.label.trim() !== item.label ||
      item.label.length > MAX_MANUAL_LABEL_LENGTH ||
      !isGroup(item.group) ||
      item.category !== categoryForReviewGroup(item.group) ||
      typeof item.month !== "string" ||
      !monthInTaxYear(item.month, taxYear) ||
      typeof item.workPence !== "number" ||
      !Number.isInteger(item.workPence) ||
      item.workPence <= 0 ||
      item.workPence > MAX_MANUAL_ITEM_PENCE ||
      (item.group === "van" && !manualVanEligible(vehicles, currentYearMethods))
    )
      return false;
    ids.add(item.id);
    total += item.workPence;
    if (total > MAX_MANUAL_TOTAL_PENCE) return false;
  }
  return true;
}
