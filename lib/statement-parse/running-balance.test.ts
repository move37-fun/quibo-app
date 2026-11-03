import { describe, expect, it } from "vitest";
import { reconcileBankStatement } from "./bank-statement";
import { assessRunningBalance } from "./running-balance";
import type { ParsedBankStatement } from "./types";

function statement(): ParsedBankStatement {
  return {
    accountLabel: "Synthetic current account",
    accountNumberLast4: "0001",
    periodStart: "2026-05-01",
    periodEnd: "2026-05-31",
    openingBalancePence: null,
    closingBalancePence: null,
    unreadable: [],
    transactions: [
      {
        date: "2026-05-02",
        description: "FABLE BUILD invoice",
        moneyInPence: 20000,
        moneyOutPence: null,
        runningBalancePence: 19000,
      },
      {
        date: "2026-05-03",
        description: "FABLE TOOLS",
        moneyInPence: null,
        moneyOutPence: 2500,
        runningBalancePence: 16500,
      },
      {
        date: "2026-05-04",
        description: "FABLE FAMILY",
        moneyInPence: null,
        moneyOutPence: 17000,
        runningBalancePence: -500,
      },
    ],
  };
}

describe("running-balance candidates", () => {
  it.each(["forward", "reverse"] as const)(
    "checks %s order without inventing endpoints or full reconciliation",
    (order) => {
      const input = statement();
      if (order === "reverse") input.transactions.reverse();
      const before = structuredClone(input);
      expect(assessRunningBalance(input)).toEqual({
        kind: "candidate",
        order,
        rowCount: 3,
        checkedEdges: 2,
        earliestRowIndex: order === "forward" ? 0 : 2,
      });
      expect(input).toEqual(before);
      expect(reconcileBankStatement(input).status).toBe("unreconciled");
    },
  );

  it("uses printed same-day order without permuting payments", () => {
    const input = statement();
    for (const row of input.transactions) row.date = "2026-05-02";
    expect(assessRunningBalance(input)).toMatchObject({
      kind: "candidate",
      order: "forward",
    });
    [input.transactions[1], input.transactions[2]] = [
      input.transactions[2],
      input.transactions[1],
    ];
    expect(assessRunningBalance(input)).toMatchObject({ kind: "rejected" });
  });

  it("refuses two possible chronological interpretations", () => {
    const input = statement();
    input.transactions = [
      {
        date: "2026-05-02",
        description: "FABLE A",
        moneyInPence: 100,
        moneyOutPence: null,
        runningBalancePence: 1000,
      },
      {
        date: "2026-05-02",
        description: "FABLE B",
        moneyInPence: null,
        moneyOutPence: 100,
        runningBalancePence: 900,
      },
    ];
    expect(assessRunningBalance(input)).toEqual({
      kind: "rejected",
      reason: "ambiguous_order",
    });
  });

  it.each([0, 1])(
    "refuses %i rows because there is no independent edge",
    (count) => {
      const input = statement();
      input.transactions = input.transactions.slice(0, count);
      expect(assessRunningBalance(input)).toEqual({
        kind: "rejected",
        reason: "insufficient_rows",
      });
    },
  );

  it.each([
    [
      "missing running balance",
      (s: ParsedBankStatement) => {
        s.transactions[1].runningBalancePence = null;
      },
    ],
    [
      "interior amount mismatch",
      (s: ParsedBankStatement) => {
        s.transactions[1].moneyOutPence = 2501;
      },
    ],
    [
      "unreadable row",
      (s: ParsedBankStatement) => {
        s.unreadable = [{ where: "row 1", reason: "amount obscured" }];
      },
    ],
    [
      "date out of period",
      (s: ParsedBankStatement) => {
        s.transactions[0].date = "2026-04-30";
      },
    ],
    [
      "unordered dates",
      (s: ParsedBankStatement) => {
        s.transactions[1].date = "2026-05-30";
      },
    ],
    [
      "missing period",
      (s: ParsedBankStatement) => {
        s.periodStart = null;
      },
    ],
    [
      "reversed period",
      (s: ParsedBankStatement) => {
        s.periodStart = "2026-06-01";
      },
    ],
    [
      "contradictory closing",
      (s: ParsedBankStatement) => {
        s.closingBalancePence = 500;
      },
    ],
    [
      "contradictory opening",
      (s: ParsedBankStatement) => {
        s.openingBalancePence = 0;
      },
    ],
    [
      "unsafe integer",
      (s: ParsedBankStatement) => {
        s.transactions[0].moneyInPence = Number.MAX_SAFE_INTEGER + 1;
      },
    ],
    [
      "fractional pence",
      (s: ParsedBankStatement) => {
        s.transactions[0].moneyInPence = 0.5;
      },
    ],
    [
      "both directions",
      (s: ParsedBankStatement) => {
        s.transactions[0].moneyOutPence = 1;
      },
    ],
    [
      "neither direction",
      (s: ParsedBankStatement) => {
        s.transactions[0].moneyInPence = null;
      },
    ],
  ] as const)("refuses %s", (_name, mutate) => {
    const input = statement();
    mutate(input);
    expect(assessRunningBalance(input).kind).toBe("rejected");
  });

  it("checks the one available printed endpoint", () => {
    const input = statement();
    input.openingBalancePence = -1000;
    expect(assessRunningBalance(input).kind).toBe("candidate");
    input.openingBalancePence = null;
    input.closingBalancePence = -500;
    expect(assessRunningBalance(input).kind).toBe("candidate");
  });

  it("does not rescue a failed full endpoint check", () => {
    const input = statement();
    input.openingBalancePence = 0;
    input.closingBalancePence = -500;
    expect(assessRunningBalance(input)).toEqual({
      kind: "rejected",
      reason: "full_reconciliation_required",
    });
  });

  it("rejects untrusted stored JSON and explicit foreign currency", () => {
    expect(assessRunningBalance({} as ParsedBankStatement).kind).toBe(
      "rejected",
    );
    expect(
      assessRunningBalance({
        ...statement(),
        statementCurrency: "USD",
      } as unknown as ParsedBankStatement).kind,
    ).toBe("rejected");
  });

  it("does not claim the earliest amount was independently checked", () => {
    const input = statement();
    input.transactions[0].moneyInPence = 999;
    // This must remain only a candidate: the independent source comparison is
    // what will catch the wrong earliest amount, not the internal balance edges.
    expect(assessRunningBalance(input)).toMatchObject({
      kind: "candidate",
      checkedEdges: 2,
    });
  });
});
