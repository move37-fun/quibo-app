import { describe, expect, it } from "vitest";
import { groupCandidates, normaliseNarrative } from "./merchant";
import type { CandidateLine } from "./types";

/** A candidate line for a test — grouping is now pure over already-normalised
 * lines, so fixtures build the lines directly rather than a statement to derive
 * them from (that derivation is candidate-lines.test.ts's job). */
function line(
  description: string,
  moneyOutPence: number,
  sourceFileIndex: number | null = null,
): CandidateLine {
  return { date: "2025-06-02", description, moneyOutPence, sourceFileIndex };
}

describe("normaliseNarrative", () => {
  it("collapses the same merchant behind different card references", () => {
    // The case that motivates grouping at all: one merchant, many references.
    expect(normaliseNarrative("SHELL 1234")).toBe(
      normaliseNarrative("SHELL 5678"),
    );
  });

  it("strips dates in the forms statements print them", () => {
    expect(normaliseNarrative("SCREWFIX ON 12/06/25")).toBe("screwfix");
    expect(normaliseNarrative("SCREWFIX 12-06-2025")).toBe("screwfix");
    expect(normaliseNarrative("SCREWFIX 12 JUN")).toBe("screwfix");
  });

  it("strips card masks and long reference numbers", () => {
    expect(normaliseNarrative("TOOLSTATION xxxx9012")).toBe("toolstation");
    expect(normaliseNarrative("TOOLSTATION REF 998877")).toBe("toolstation");
  });

  it("strips the payment-method prefixes banks prepend", () => {
    expect(normaliseNarrative("CARD PAYMENT TO WICKES")).toBe("wickes");
    expect(normaliseNarrative("DIRECT DEBIT VODAFONE")).toBe("vodafone");
  });

  it("keeps short numbers that are part of a name", () => {
    // Stripping every digit run would merge "APEX 1 LTD" with "APEX 2 LTD",
    // which are different companies. Only runs of 4+ digits are references.
    expect(normaliseNarrative("APEX 1 LTD")).not.toBe(
      normaliseNarrative("APEX 2 LTD"),
    );
  });

  it("does not merge two genuinely different merchants", () => {
    expect(normaliseNarrative("TESCO STORES")).not.toBe(
      normaliseNarrative("TESCO PETROL"),
    );
  });

  it("falls back to the trimmed original when normalisation empties the string", () => {
    // A narrative that is nothing but a reference must still group somewhere
    // rather than being silently dropped.
    expect(normaliseNarrative("99887766")).toBe("99887766");
  });
});

describe("groupCandidates", () => {
  it("groups lines by merchant and totals them exactly", () => {
    const groups = groupCandidates([
      line("SCREWFIX DIRECT 1234", 4599),
      line("SCREWFIX DIRECT 5678", 1250),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].merchantKey).toBe("screwfix direct");
    expect(groups[0].totalPence).toBe(5849);
    expect(groups[0].lines).toHaveLength(2);
  });

  it("groups the same merchant across separate lines", () => {
    const groups = groupCandidates([
      line("SHELL 1111", 6000),
      line("SHELL 2222", 4000),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].totalPence).toBe(10000);
  });

  it("carries each line's own sourceFileIndex through, unchanged", () => {
    // The case that matters: ONE merchant spanning TWO files. A group is a single
    // decision, but its lines are evidence from different documents, so the source
    // has to survive grouping on the LINE — the constructors upstream
    // (lib/expense-categorise/candidate-lines.ts) are what stamp it, not this
    // function; this function only carries it through unchanged.
    const groups = groupCandidates([
      line("SHELL 1111", 6000, 0),
      line("SHELL 2222", 4000, 1),
    ]);

    expect(groups).toHaveLength(1);
    // Index 0 asserted explicitly: it is the first file and so the commonest value,
    // and it is falsy — the one a `!index` guard anywhere downstream would drop.
    expect(groups[0].lines.map((l) => l.sourceFileIndex)).toEqual([0, 1]);
  });

  it("leaves sourceFileIndex null when a line carries none", () => {
    // Every caller but the two loaders' constructors omits it, and null must stay
    // distinguishable from index 0 — "we don't know which file" is not "the first
    // file".
    const groups = groupCandidates([line("SCREWFIX", 2100)]);
    expect(groups[0].lines[0]?.sourceFileIndex).toBeNull();
  });

  it("keeps the first raw narrative as the example", () => {
    const groups = groupCandidates([
      line("SHELL 1111", 6000),
      line("SHELL 2222", 4000),
    ]);
    expect(groups[0].exampleDescription).toBe("SHELL 1111");
  });

  it("returns an empty list for no lines", () => {
    expect(groupCandidates([])).toEqual([]);
  });

  it("orders groups by total spend, largest first", () => {
    // Largest spend is where a wrong category costs the most, so it is what a
    // reviewer should see at the top of a question list.
    const groups = groupCandidates([
      line("SMALL SHOP", 500),
      line("BIG MERCHANT", 90000),
    ]);

    expect(groups.map((g) => g.merchantKey)).toEqual([
      "big merchant",
      "small shop",
    ]);
  });
});
