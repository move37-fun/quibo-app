import { expect, it } from "vitest";
import {
  demoAnswers,
  demoApplied,
  demoResult,
} from "@/app/dev/return-preview/fixture";
import type { LoadedCaseFigure } from "@/lib/recompute/load-case-figure";
import { snapshotFromCaseFigure } from "./snapshot-from-case-figure";

it("preflights the category working and refund alongside the same box figures", () => {
  const load = {
    kind: "figure",
    taxYear: "2025/26",
    ledgerRows: [],
    scopedAnswers: demoAnswers,
    figure: {
      kind: "ready",
      region: "rest_of_uk",
      result: demoResult,
      applied: demoApplied,
      flags: [],
    },
  } as LoadedCaseFigure;
  const snapshot = snapshotFromCaseFigure(load);
  expect(snapshot?.box20).toBe(5000);
  expect(
    snapshot?.calculationBreakdown?.rows.find((row) => row.box === "20")
      ?.expenseTotalPence,
  ).toBe(500000);
});
