import { describe, expect, it } from "vitest";
import {
  customerCisFailureReason,
  selectFirstOutstandingCisFile,
  summarizeCisFiles,
} from "./pipeline-status";

const parsed = (filePath: string, outcome: "reconciled" | "failed") => ({
  filePath,
  outcome,
  reconCode: outcome === "failed" ? "missing_figures" : null,
  parsed:
    outcome === "reconciled"
      ? {
          contractorName: "Builder",
          employerRef: null,
          periodEnd: "2026-04-05",
          grossPence: 10000,
          materialsPence: 1000,
          liablePence: 9000,
          deductedPence: 1800,
          deductionRateBasisPoints: 2000,
          unreadable: [],
        }
      : null,
  parsedAt: "2026-09-18T00:00:00.000Z",
});

describe("CIS pipeline status", () => {
  it("shows a durable hold before a live claim", () => {
    const result = summarizeCisFiles(
      [{ name: "cis.pdf", path: "private" }],
      [],
      {
        fileIndex: 0,
        filePath: "private",
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      },
      new Set([0]),
    );
    expect(result[0].state).toBe("needs_review");
    expect(selectFirstOutstandingCisFile(result, new Set())).toBeNull();
  });
  it("keeps file order, marks a live claim as reading, and skips reconciled files", () => {
    const files = [
      { name: "one.pdf", path: "one.pdf" },
      { name: "two.pdf", path: "two.pdf" },
      { name: "three.pdf", path: "three.pdf" },
    ];
    const statuses = summarizeCisFiles(
      files,
      [parsed("one.pdf", "reconciled")],
      {
        filePath: "two.pdf",
        fileIndex: 1,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    );

    expect(statuses.map((status) => status.state)).toEqual([
      "reconciled",
      "reading",
      "waiting",
    ]);
    expect(selectFirstOutstandingCisFile(statuses, new Set())).toEqual(2);
  });

  it("treats failed and held files as terminal and never selects them", () => {
    const files = [
      { name: "bad.pdf", path: "bad.pdf" },
      { name: "held.pdf", path: "held.pdf" },
      { name: "next.pdf", path: "next.pdf" },
    ];
    const statuses = summarizeCisFiles(
      files,
      [parsed("bad.pdf", "failed")],
      null,
    );
    expect(statuses[0]?.state).toBe("failed");
    expect(statuses[1]?.state).toBe("waiting");
    expect(selectFirstOutstandingCisFile(statuses, new Set(["held.pdf"]))).toBe(
      2,
    );
  });

  it("does not expose internal CIS failure vocabulary", () => {
    expect(customerCisFailureReason("declared_unreadable")).toBe("unreadable");
    expect(customerCisFailureReason("missing_figures")).toBe("could_not_check");
    expect(customerCisFailureReason("row_total_mismatch")).toBe(
      "could_not_check",
    );
    expect(customerCisFailureReason("period_mismatch")).toBe("could_not_check");
    expect(customerCisFailureReason("unexpected_internal_code")).toBe(
      "generic",
    );
  });
});
