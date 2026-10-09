import { expect, it } from "vitest";
import { demoSnapshot } from "@/app/dev/return-preview/fixture";
import {
  AMENDMENT_GUIDANCE,
  REVISED_BEFORE_FILING_GUIDANCE,
} from "@/lib/return-revisions/filing-guidance";
import { preparePaidReturn } from "./paid-return";
import { buildPrintModel } from "./print-model";
import { HANDWRITTEN_POST_CHECKLIST } from "./sa103s-return";

it("keeps_every_saved_result_and_reason", () => {
  const model = buildPrintModel(preparePaidReturn(demoSnapshot), demoSnapshot);
  expect(model.rows).toEqual(demoSnapshot.calculationBreakdown?.rows);
  expect(model.answers).toEqual(demoSnapshot.answerSummary ?? []);
  expect(model.checklist).toEqual(HANDWRITTEN_POST_CHECKLIST);
});
it("groups_sources_without_double_counting", () => {
  const model = buildPrintModel(preparePaidReturn(demoSnapshot), demoSnapshot);
  const row = model.rows.find((row) => row.box === "20");
  const groups =
    model.groups.find((group) => group.rowId === row?.id)?.categories ?? [];
  expect(groups.flatMap((group) => group.items)).toHaveLength(
    row?.expenseDetails?.length ?? 0,
  );
  for (const group of groups)
    expect(group.subtotal).toBe(
      group.items.reduce((sum, detail) => sum + detail.claimedPence, 0),
    );
});
it("legacy_snapshot_has_saved_evidence_notice", () => {
  const snapshot = { ...demoSnapshot, calculationBreakdown: undefined };
  expect(
    buildPrintModel(preparePaidReturn(snapshot), snapshot)
      .blocks.map((block) => block.text)
      .join(" "),
  ).toContain("An item-level breakdown was not saved for this purchase.");
});
it("malformed_saved_detail_refuses", () => {
  const snapshot = {
    ...demoSnapshot,
    calculationBreakdown: { version: 1 as const, rows: [] },
  };
  expect(() => buildPrintModel(preparePaidReturn(snapshot), snapshot)).toThrow(
    "invalid_calculation_breakdown",
  );
});
it.each(["filed", "not_filed"] as const)(
  "revision_guidance_comes_from_existing_helpers: %s",
  (filingStatus) => {
    const model = buildPrintModel(
      preparePaidReturn(demoSnapshot),
      demoSnapshot,
      { version: 2, filingStatus },
    );
    expect(model.guidance).toBe(
      filingStatus === "filed"
        ? AMENDMENT_GUIDANCE
        : REVISED_BEFORE_FILING_GUIDANCE,
    );
  },
);
