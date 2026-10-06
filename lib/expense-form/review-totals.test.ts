import { describe, expect, it } from "vitest";
import { reviewTotals } from "./review-totals";
import type { ExpenseCard, ExpenseForm } from "./types";

function card(
  id: string,
  status: ExpenseCard["status"],
  found: number,
  counted: number | null,
  possible: number | null = null,
): ExpenseCard {
  return {
    id,
    title: id,
    merchants: [id],
    claimCategory: "materials",
    presentationCategory: "tools_materials",
    groups: [{ merchantKey: id }],
    statementTotalPence: found,
    status,
    claimablePence: counted,
    possiblePence: possible,
  } as unknown as ExpenseCard;
}

describe("reviewTotals", () => {
  it("counts distinct merchants in aggregated cards, excluding optional and vehicle-only questions", () => {
    const van = card("van", "needs_answer", 3000, null);
    van.groups = [
      {
        merchantKey: "fuel",
        exampleDescription: "Fuel",
        lines: [],
        totalPence: 1000,
      },
      {
        merchantKey: "garage",
        exampleDescription: "Garage",
        lines: [],
        totalPence: 2000,
      },
    ] as ExpenseCard["groups"];
    const vehicleOnly = card("empty-vehicle", "needs_answer", 0, null);
    vehicleOnly.groups = [];
    const optional = card("additional_expenses", "needs_answer", 0, null);
    optional.groups = [];
    const personal = card("personal", "excluded", 1000, null);
    const form = {
      cards: [van, personal, personal, vehicleOnly, optional],
      manualCosts: [],
      draftTotalPence: 0,
    } as unknown as ExpenseForm;
    const totals = reviewTotals(form, [], 0);
    expect(totals.totalCount).toBe(3);
    expect(totals.sortedCount).toBe(1);
    van.status = "excluded";
    expect(reviewTotals(form, [], 0).sortedCount).toBe(3);
  });

  it("partitions found spending and accounts for added costs once", () => {
    const form = {
      cards: [
        card("counted", "ready_for_draft", 10_000, 10_000),
        card("partly-counted", "ready_for_draft", 20_000, 8_000),
        card("waiting", "needs_answer", 5_000, null, 2_000),
        card("excluded", "excluded", 3_000, null),
      ],
      manualCosts: [
        {
          id: "item",
          label: "Insurance",
          group: "professional_fees",
          category: "professional_fees",
          month: "2025-09",
          workPence: 12_000,
        },
      ],
      draftTotalPence: 30_000,
    } as unknown as ExpenseForm;
    const totals = reviewTotals(form, [], 4_000);
    expect(totals.foundPence).toBe(54_000);
    expect(totals.countedPence).toBe(34_000);
    expect(totals.waitingPence).toBe(5_000);
    expect(totals.leftOutPence).toBe(15_000);
    expect(totals.bands.reduce((sum, band) => sum + band.pence, 0)).toBe(
      totals.foundPence,
    );
    for (const band of totals.bands) {
      expect(band.rows.reduce((sum, row) => sum + row.pence, 0)).toBe(
        band.pence,
      );
    }
    expect(
      totals.bands[0].rows.filter((row) => row.merchantId === "item"),
    ).toHaveLength(1);
    expect(totals.bands[1].rows.some((row) => row.merchantId === "item")).toBe(
      false,
    );
    expect(totals.bands[2].rows.some((row) => row.merchantId === "item")).toBe(
      false,
    );
    expect(totals.sortedCount).toBe(3);
    expect(totals.totalCount).toBe(4);
  });

  it("marks unquantified holds without displaying a made-up zero", () => {
    const form = {
      cards: [card("unknown", "needs_answer", 7_000, null)],
      manualCosts: [],
      draftTotalPence: 0,
    } as unknown as ExpenseForm;
    const totals = reviewTotals(form, [], 0);
    expect(totals.waitingPence).toBe(7_000);
    expect(totals.unquantifiedHoldCount).toBe(1);
    expect(totals.bands[1].rows[0].unquantified).toBe(true);
  });
});
