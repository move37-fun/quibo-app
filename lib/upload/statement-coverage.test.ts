import { describe, expect, it } from "vitest";
import type { CustomerFileView } from "./parse-progress";
import { statementCoverage } from "./statement-coverage";

function read(periodStart: string, periodEnd: string): CustomerFileView {
  return {
    name: `${periodStart}.pdf`,
    state: "read",
    reason: null,
    family: "bank",
    periodStart,
    periodEnd,
  };
}

describe("statementCoverage", () => {
  it("fills fiscal months only when parsed ranges cover them completely", () => {
    const coverage = statementCoverage(
      [read("2025-04-06", "2025-07-05")],
      "2025/26",
    );

    expect(coverage?.months.map((month) => month.covered)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(coverage?.coveredCopy).toBe("April to June covered.");
    expect(coverage?.missingCopy).toBe("July to March missing.");
  });

  it("merges adjacent and overlapping statement ranges", () => {
    const coverage = statementCoverage(
      [read("2025-04-06", "2025-05-20"), read("2025-05-15", "2025-06-05")],
      "2025/26",
    );

    expect(coverage?.months[0]?.covered).toBe(true);
    expect(coverage?.months[1]?.covered).toBe(true);
  });

  it("does not hide a gap behind two partial ranges", () => {
    const coverage = statementCoverage(
      [read("2025-04-06", "2025-04-20"), read("2025-04-22", "2025-05-05")],
      "2025/26",
    );

    expect(coverage?.months[0]?.covered).toBe(false);
  });

  it("returns no bar for failed, undated or invalid-year evidence", () => {
    expect(
      statementCoverage(
        [
          {
            name: "bad.pdf",
            state: "unreadable",
            reason: "generic",
            family: "bank",
            periodStart: null,
          },
        ],
        "2025/26",
      ),
    ).toBeNull();
    expect(
      statementCoverage([read("2025-04-06", "2025-05-05")], "bad"),
    ).toBeNull();
  });
});
