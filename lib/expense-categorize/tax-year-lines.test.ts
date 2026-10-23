import { describe, expect, it } from "vitest";
import { linesInTaxYear } from "./tax-year-lines";
import type { CandidateLine } from "./types";

const lines: CandidateLine[] = [
  {
    date: "2025-04-05",
    description: "Builder",
    moneyOutPence: 100,
    sourceFileIndex: 0,
  },
  {
    date: "2025-04-06",
    description: "Builder",
    moneyOutPence: 200,
    sourceFileIndex: 0,
  },
  {
    date: "2026-04-05",
    description: "Builder",
    moneyOutPence: 300,
    sourceFileIndex: 1,
  },
  {
    date: "2026-04-06",
    description: "Builder",
    moneyOutPence: 400,
    sourceFileIndex: 1,
  },
];

describe("linesInTaxYear", () => {
  it("keeps only in-year transactions from a merchant spanning two years", () => {
    expect(linesInTaxYear(lines, "2025/26")).toEqual([lines[1], lines[2]]);
  });

  it("fails closed for an unreadable transaction date or case year", () => {
    expect(
      linesInTaxYear([{ ...lines[0], date: "unknown" }], "2025/26"),
    ).toBeNull();
    expect(linesInTaxYear(lines, "unknown")).toBeNull();
  });
});
