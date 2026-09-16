import { describe, expect, it } from "vitest";
import type { CandidateLine } from "@/lib/expense-categorize/types";
import { dispositionKeys } from "@/lib/expense-form/scope";
import { buildLedger, filterLedger } from "./ledger";
import { disposition, group, proposalFor } from "./test-fixtures";

const line = (
  date: string,
  description: string,
  moneyOutPence: number,
  sourceFileIndex?: number,
) => ({ date, description, moneyOutPence, sourceFileIndex }) as CandidateLine;

const SCREWFIX = group([
  line("2025-04-12", "SCREWFIX 402", 4820, 0),
  line("2025-06-02", "SCREWFIX 402", 31000, 1),
]);
const SHELL = {
  ...group([line("2025-05-19", "SHELL FULHAM 50%", 6200)]),
  merchantKey: "shell",
};

const proposals = new Map([
  ["screwfix", proposalFor(SCREWFIX)],
  ["shell", proposalFor(SHELL)],
]);

describe("buildLedger", () => {
  it("flattens every group into one list, newest payment first", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, new Map());
    expect(rows.map((r) => r.date)).toEqual([
      "2025-06-02",
      "2025-05-19",
      "2025-04-12",
    ]);
  });

  it("carries sourceFileIndex through so a row can open its statement", () => {
    const rows = buildLedger([SCREWFIX], proposals, new Map());
    expect(rows.find((r) => r.date === "2025-04-12")?.sourceFileIndex).toBe(0);
  });

  it("gives a line with no sourceFileIndex an explicit null, never undefined", () => {
    const rows = buildLedger([SHELL], proposals, new Map());
    expect(rows[0].sourceFileIndex).toBeNull();
  });
});

describe("filterLedger", () => {
  const decided = () => {
    const keys = dispositionKeys(SCREWFIX.lines);
    return new Map([
      [keys[0], disposition({ lineKey: keys[0], category: null })],
    ]);
  };

  it("needsYou returns exactly the rows with source 'suggested'", () => {
    const rows = buildLedger([SCREWFIX], proposals, decided());
    const got = filterLedger(rows, { needsYou: true });
    expect(got).toHaveLength(1);
    expect(got[0].date).toBe("2025-06-02");
  });

  it("notClaimed returns the rows whose category is null AND decided", () => {
    const rows = buildLedger([SCREWFIX], proposals, decided());
    const got = filterLedger(rows, { notClaimed: true });
    expect(got).toHaveLength(1);
    expect(got[0].date).toBe("2025-04-12");
  });

  it("search matches the raw narrative, case-insensitively", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, new Map());
    expect(filterLedger(rows, { search: "shell" })).toHaveLength(1);
    expect(filterLedger(rows, { search: "SHELL" })).toHaveLength(1);
  });

  it("treats the search term as LITERAL text, never as a pattern", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, new Map());
    // "%" must match the literal % in "SHELL FULHAM 50%", and match nothing else.
    expect(filterLedger(rows, { search: "%" })).toHaveLength(1);
    // A wildcard must match literally too, so it finds nothing here.
    expect(filterLedger(rows, { search: "*" })).toHaveLength(0);
  });

  it("month filters on the statement date, not on when it was decided", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, decided());
    // The April row was DECIDED in September 2026 by the fixture's decidedAt.
    expect(filterLedger(rows, { month: "2025-04" })).toHaveLength(1);
    expect(filterLedger(rows, { month: "2026-09" })).toHaveLength(0);
  });

  it("combines filters as AND, so two chips narrow rather than widen", () => {
    const rows = buildLedger([SCREWFIX, SHELL], proposals, new Map());
    expect(
      filterLedger(rows, { merchantKey: "screwfix", month: "2025-06" }),
    ).toHaveLength(1);
    expect(
      filterLedger(rows, { merchantKey: "shell", month: "2025-06" }),
    ).toHaveLength(0);
  });
});
