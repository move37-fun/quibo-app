import { describe, expect, it } from "vitest";
import type {
  ParsedBankStatement,
  Reconciled,
} from "@/lib/statement-parse/types";
import { groupMoneyOut, normaliseNarrative } from "./merchant";

/**
 * Build a reconciled statement for a test. The cast stands in for the gate:
 * these tests are about grouping, and reaching the real `reconcileBankStatement`
 * would mean hand-balancing a statement for every fixture.
 */
function reconciled(
  transactions: ParsedBankStatement["transactions"],
): Reconciled<ParsedBankStatement> {
  return {
    accountLabel: "Current Account",
    accountNumberLast4: "4321",
    periodStart: "2025-06-01",
    periodEnd: "2025-06-30",
    openingBalancePence: 0,
    closingBalancePence: 0,
    transactions,
    unreadable: [],
    // `reconciledBrand` is a private unique symbol with no exported constructor
    // outside lib/statement-parse's own `reconcile*` functions, so a plain
    // object literal can't satisfy it directly — route through `unknown`,
    // same stand-in-for-the-gate cast the file-level comment above describes.
  } as unknown as Reconciled<ParsedBankStatement>;
}

function out(description: string, moneyOutPence: number) {
  return { date: "2025-06-02", description, moneyInPence: null, moneyOutPence };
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

describe("groupMoneyOut", () => {
  it("groups money-out lines by merchant and totals them exactly", () => {
    const groups = groupMoneyOut([
      reconciled([
        out("SCREWFIX DIRECT 1234", 4599),
        out("SCREWFIX DIRECT 5678", 1250),
      ]),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].merchantKey).toBe("screwfix direct");
    expect(groups[0].totalPence).toBe(5849);
    expect(groups[0].lines).toHaveLength(2);
  });

  it("ignores money in — that is income, not an expense candidate", () => {
    const groups = groupMoneyOut([
      reconciled([
        {
          date: "2025-06-03",
          description: "BUILDER LTD",
          moneyInPence: 250000,
          moneyOutPence: null,
        },
        out("SCREWFIX", 4599),
      ]),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].merchantKey).toBe("screwfix");
  });

  it("groups the same merchant across separate statements", () => {
    const groups = groupMoneyOut([
      reconciled([out("SHELL 1111", 6000)]),
      reconciled([out("SHELL 2222", 4000)]),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].totalPence).toBe(10000);
  });

  it("stamps each line with the statement it came from, per statement not per group", () => {
    // The case that matters: ONE merchant spanning TWO files. A group is a single
    // decision, but its lines are evidence from different documents, so the source
    // belongs on the LINE. Hanging it off the group would make one of these two links
    // open the wrong statement — and it would look right, because both are Shell.
    const first = reconciled([out("SHELL 1111", 6000)]);
    const second = reconciled([out("SHELL 2222", 4000)]);
    const indexes = new Map([
      [first, 0],
      [second, 1],
    ]);

    const groups = groupMoneyOut(
      [first, second],
      (statement) => indexes.get(statement) ?? null,
    );

    expect(groups).toHaveLength(1);
    // Index 0 asserted explicitly: it is the first file and so the commonest value,
    // and it is falsy — the one a `!index` guard anywhere downstream would drop.
    expect(groups[0].lines.map((line) => line.sourceFileIndex)).toEqual([0, 1]);
  });

  it("leaves sourceFileIndex null when no resolver is passed", () => {
    // Every caller but the two loaders omits it, and null must stay distinguishable
    // from index 0 — "we don't know which file" is not "the first file".
    const groups = groupMoneyOut([reconciled([out("SCREWFIX", 2100)])]);
    expect(groups[0].lines[0]?.sourceFileIndex).toBeNull();
  });

  it("keeps the first raw narrative as the example", () => {
    const groups = groupMoneyOut([
      reconciled([out("SHELL 1111", 6000), out("SHELL 2222", 4000)]),
    ]);
    expect(groups[0].exampleDescription).toBe("SHELL 1111");
  });

  it("returns an empty list for a statement with no money out", () => {
    expect(groupMoneyOut([reconciled([])])).toEqual([]);
  });

  it("orders groups by total spend, largest first", () => {
    // Largest spend is where a wrong category costs the most, so it is what a
    // reviewer should see at the top of a question list.
    const groups = groupMoneyOut([
      reconciled([out("SMALL SHOP", 500), out("BIG MERCHANT", 90000)]),
    ]);

    expect(groups.map((g) => g.merchantKey)).toEqual([
      "big merchant",
      "small shop",
    ]);
  });
});
