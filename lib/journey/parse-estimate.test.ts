import { describe, expect, it } from "vitest";

import { PARSE_SECONDS_PER_STATEMENT } from "@/config/case-status";
import { parseTimeEstimateCopy } from "./parse-estimate";

describe("parseTimeEstimateCopy", () => {
  it("renders nothing for a batch of nothing", () => {
    expect(parseTimeEstimateCopy(0)).toBeNull();
    expect(parseTimeEstimateCopy(-3)).toBeNull();
    expect(parseTimeEstimateCopy(Number.NaN)).toBeNull();
  });

  it("says a minute in the singular, for one statement", () => {
    expect(parseTimeEstimateCopy(1)).toBe(
      "Reading 1 statement usually takes about a minute.",
    );
  });

  it("rounds up rather than down", () => {
    // 4 statements at 20s is 80 seconds: one minute and a bit, quoted as two.
    // Quoting one would be a figure the subbie watches expire.
    expect(parseTimeEstimateCopy(4)).toBe(
      "Reading 4 statements usually takes about 2 minutes.",
    );
  });

  it("scales with the batch, at the rate the constant sets", () => {
    // A year of monthly statements, the shape the median real batch had.
    expect(parseTimeEstimateCopy(12)).toBe(
      "Reading 12 statements usually takes about 4 minutes.",
    );
    // Derived rather than retyped, so a re-baselined constant moves this
    // expectation with it instead of failing the suite for being honest.
    const minutes = Math.ceil((30 * PARSE_SECONDS_PER_STATEMENT) / 60);
    expect(parseTimeEstimateCopy(30)).toBe(
      `Reading 30 statements usually takes about ${minutes} minutes.`,
    );
  });

  it("never promises, only estimates", () => {
    // The word that makes the line defensible. A rewrite to "will take" or
    // "in 4 minutes" turns a measurement into a deadline we cannot hold.
    expect(parseTimeEstimateCopy(9)).toContain("usually takes");
  });
});
