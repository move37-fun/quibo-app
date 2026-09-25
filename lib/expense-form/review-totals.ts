import type { LedgerRow } from "@/lib/dispositions/ledger";
import type { ReviewCostGroupId } from "./manual-costs";
import { reviewGroupForCard } from "./review-groups";
import { ALWAYS_OPEN_CARD_ID, type ExpenseForm } from "./types";

export type ReviewBandId = "counted" | "waiting" | "left_out";

export interface ReviewBandRow {
  groupId: ReviewCostGroupId;
  merchantId: string;
  label: string;
  pence: number;
  paymentCount?: number;
  /** The hold's possible deduction is unknown, although its found spend is known. */
  unquantified?: boolean;
}

export interface ReviewBand {
  id: ReviewBandId;
  label: string;
  pence: number;
  rows: readonly ReviewBandRow[];
}

export interface ReviewTotals {
  /** Spending considered, plus confirmed allowances and customer-added costs. */
  foundPence: number;
  countedPence: number;
  waitingPence: number;
  leftOutPence: number;
  bands: readonly ReviewBand[];
  sortedCount: number;
  totalCount: number;
  unquantifiedHoldCount: number;
}

/** A display projection. The tax figure remains `draftTotalPence`, from buildExpenseForm. */
export function reviewTotals(
  form: ExpenseForm,
  ledgerRows: readonly LedgerRow[],
  vanPurchasePence: number,
): ReviewTotals {
  const rows: Record<ReviewBandId, ReviewBandRow[]> = {
    counted: [],
    waiting: [],
    left_out: [],
  };
  let cardCountedPence = 0;
  let unquantifiedHoldCount = 0;
  for (const card of form.cards) {
    if (card.id === ALWAYS_OPEN_CARD_ID) continue;
    const groupId = reviewGroupForCard(card);
    const label = card.merchants.length === 1 ? card.merchants[0] : card.title;
    const found = card.statementTotalPence;
    const merchantKeys = new Set(card.groups.map((group) => group.merchantKey));
    const paymentCount = ledgerRows.filter((row) =>
      merchantKeys.has(row.merchantKey),
    ).length;
    const add = (id: ReviewBandId, pence: number, unquantified = false) => {
      if (pence > 0)
        rows[id].push({
          groupId,
          merchantId: card.id,
          label,
          pence,
          paymentCount,
          ...(unquantified ? { unquantified: true } : {}),
        });
    };
    if (card.status === "ready_for_draft") {
      const counted = card.claimablePence ?? 0;
      cardCountedPence += counted;
      add("counted", counted);
      add("left_out", Math.max(0, found - counted));
    } else if (card.status === "excluded") {
      add("left_out", found);
    } else {
      const unquantified = card.possiblePence === null;
      if (unquantified) unquantifiedHoldCount += 1;
      add("waiting", found, unquantified);
    }
  }

  let manualTotal = 0;
  for (const item of form.manualCosts) {
    manualTotal += item.workPence;
    rows.counted.push({
      groupId: item.group,
      merchantId: item.id,
      label: item.label,
      pence: item.workPence,
    });
  }
  if (vanPurchasePence > 0) {
    rows.counted.push({
      groupId: "van",
      merchantId: "van-purchase",
      label: "Van bought outright",
      pence: vanPurchasePence,
    });
  }

  // Mileage and home-use allowances are confirmed costs but may not be tied
  // to a statement merchant. Reconcile the bar to the same confirmed figure
  // the customer authorises, and name that remainder rather than hiding it.
  const otherAllowancesPence = Math.max(
    0,
    form.draftTotalPence - cardCountedPence - manualTotal,
  );
  if (otherAllowancesPence > 0) {
    rows.counted.push({
      groupId: "other",
      merchantId: "other-allowances",
      label: "Other confirmed work allowances",
      pence: otherAllowancesPence,
    });
  }

  const bands: readonly ReviewBand[] = (
    [
      ["counted", "Counted for work"],
      ["waiting", "Waiting on you"],
      ["left_out", "Personal or left out"],
    ] as const
  ).map(([id, label]) => ({
    id,
    label,
    rows: rows[id],
    pence: rows[id].reduce((sum, row) => sum + row.pence, 0),
  }));
  return {
    foundPence: bands.reduce((sum, band) => sum + band.pence, 0),
    countedPence: bands[0].pence,
    waitingPence: bands[1].pence,
    leftOutPence: bands[2].pence,
    bands,
    sortedCount: form.cards.filter(
      (card) =>
        card.id !== ALWAYS_OPEN_CARD_ID && card.status !== "needs_answer",
    ).length,
    totalCount: form.cards.filter((card) => card.id !== ALWAYS_OPEN_CARD_ID)
      .length,
    unquantifiedHoldCount,
  };
}
