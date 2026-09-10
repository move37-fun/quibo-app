import { describe, expect, it } from "vitest";
import {
  buildCardStatementPrompt,
  parseCardStatementResponse,
  reconcileCardBatch,
  reconcileCardStatement,
} from "./card-statement";
import { RECONCILIATION_LEAK_MARKERS } from "./protocol";
import type { ParsedCardStatement } from "./types";

/** A card statement that reconciles on its own identity. Hand-built: generated
 *  specimens land `unreconciled` with no visible error. */
function statement(
  over: Partial<ParsedCardStatement> = {},
): ParsedCardStatement {
  return {
    cardLabel: "Barclaycard Platinum",
    periodStart: "2026-03-06",
    periodEnd: "2026-04-05",
    previousBalancePence: 20_000,
    newBalancePence: 45_000,
    // 20000 + (30000 purchases) − (5000 payment) = 45000
    transactions: [
      {
        date: "2026-03-20",
        description: "TRAVIS PERKINS",
        purchasePence: 30_000,
        paymentOrCreditPence: null,
      },
      {
        date: "2026-03-25",
        description: "PAYMENT RECEIVED THANK YOU",
        purchasePence: null,
        paymentOrCreditPence: 5_000,
      },
    ],
    unreadable: [],
    ...over,
  };
}

describe("reconcileCardStatement", () => {
  it("reconciles a statement that closes on the card identity", () => {
    const outcome = reconcileCardStatement(statement());
    expect(outcome.status).toBe("reconciled");
  });

  // ⚠️ THE LOAD-BEARING TEST. These figures close only under the BANK identity
  // (previous + payments − purchases = new). If a refactor ever routes a card
  // statement through the bank gate, or renames these fields to the bank ones,
  // this is the test that fails instead of a customer getting a return where
  // every material purchase was counted as income.
  it("REFUSES a statement that closes only under the inverted bank identity", () => {
    const inverted = statement({
      previousBalancePence: 20_000,
      // 20000 + 5000 − 30000 = −5000 under the bank identity
      newBalancePence: -5_000,
    });

    const outcome = reconcileCardStatement(inverted);

    expect(outcome.status).toBe("unreconciled");
    if (outcome.status !== "unreconciled") return;
    expect(outcome.issues.map((i) => i.code)).toContain("balance_mismatch");
  });

  it("reports missing_balances when a balance is not printed", () => {
    const outcome = reconcileCardStatement(
      statement({ previousBalancePence: null }),
    );
    expect(outcome.status).toBe("unreconciled");
    if (outcome.status !== "unreconciled") return;
    expect(outcome.issues.map((i) => i.code)).toContain("missing_balances");
  });

  it("fails a declared unreadable note EVEN WHEN the sums close", () => {
    const outcome = reconcileCardStatement(
      statement({
        unreadable: [
          { where: "row 4, amount", reason: "digit obscured by a fold" },
        ],
      }),
    );
    expect(outcome.status).toBe("unreconciled");
    if (outcome.status !== "unreconciled") return;
    expect(outcome.issues.map((i) => i.code)).toContain("declared_unreadable");
  });

  it("carries the signed discrepancy, which is often the missing line's value", () => {
    const outcome = reconcileCardStatement(
      statement({ newBalancePence: 46_000 }),
    );
    if (outcome.status !== "unreconciled")
      throw new Error("expected a failure");
    const mismatch = outcome.issues.find((i) => i.code === "balance_mismatch");
    expect(mismatch?.discrepancyPence).toBe(1_000);
  });
});

describe("reconcileCardBatch", () => {
  /** Two consecutive months whose balances join: 20000→45000→60000. */
  function consecutive(): ParsedCardStatement[] {
    return [
      statement(),
      statement({
        periodStart: "2026-04-06",
        periodEnd: "2026-05-05",
        previousBalancePence: 45_000,
        newBalancePence: 60_000,
        transactions: [
          {
            date: "2026-04-10",
            description: "SCREWFIX",
            purchasePence: 15_000,
            paymentOrCreditPence: null,
          },
        ],
      }),
    ];
  }

  it("reconciles a consecutive, joining chain", () => {
    expect(reconcileCardBatch(consecutive()).status).toBe("reconciled");
  });

  it("fails closed on an empty chain", () => {
    const outcome = reconcileCardBatch([]);
    expect(outcome.status).toBe("unreconciled");
    if (outcome.status !== "unreconciled") return;
    expect(outcome.issues.map((i) => i.code)).toContain("empty_chain");
  });

  it("catches a broken balance join", () => {
    const [first, second] = consecutive();
    const outcome = reconcileCardBatch([
      first,
      { ...second, previousBalancePence: 44_000, newBalancePence: 59_000 },
    ]);
    expect(outcome.status).toBe("unreconciled");
    if (outcome.status !== "unreconciled") return;
    expect(outcome.issues.map((i) => i.code)).toContain("chain_break");
  });

  it("catches a missing month even when the balances happen to join", () => {
    const [first] = consecutive();
    // Skips April entirely: period starts in May, balances still line up.
    const outcome = reconcileCardBatch([
      first,
      statement({
        periodStart: "2026-05-06",
        periodEnd: "2026-06-05",
        previousBalancePence: 45_000,
        newBalancePence: 45_000,
        transactions: [],
      }),
    ]);
    expect(outcome.status).toBe("unreconciled");
    if (outcome.status !== "unreconciled") return;
    expect(outcome.issues.map((i) => i.code)).toContain("period_gap");
  });

  it("catches overlapping periods, which would double-count purchases", () => {
    const [first] = consecutive();
    const outcome = reconcileCardBatch([first, statement()]);
    expect(outcome.status).toBe("unreconciled");
    if (outcome.status !== "unreconciled") return;
    expect(outcome.issues.map((i) => i.code)).toContain("period_overlap");
  });
});

describe("parseCardStatementResponse", () => {
  it("accepts a well-formed response and keeps the printed purchase date", () => {
    const raw = JSON.stringify({
      cardLabel: "Barclaycard Platinum",
      periodStart: "2026-03-06",
      periodEnd: "2026-04-05",
      previousBalance: "200.00",
      newBalance: "450.00",
      documentKind: "credit_card_statement",
      transactions: [
        {
          date: "2026-03-20",
          description: "TRAVIS PERKINS",
          purchase: "300.00",
        },
        {
          date: "2026-03-25",
          description: "PAYMENT RECEIVED",
          paymentOrCredit: "50.00",
        },
      ],
      unreadable: [],
    });

    const result = parseCardStatementResponse(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.transactions[0]?.date).toBe("2026-03-20");
    expect(result.value.transactions[0]?.purchasePence).toBe(30_000);
    expect(result.value.transactions[1]?.paymentOrCreditPence).toBe(5_000);
  });

  it("rejects a line carrying BOTH a purchase and a payment", () => {
    const raw = JSON.stringify({
      cardLabel: null,
      periodStart: null,
      periodEnd: null,
      previousBalance: "0.00",
      newBalance: "0.00",
      documentKind: "credit_card_statement",
      transactions: [
        {
          date: "2026-03-20",
          description: "X",
          purchase: "1.00",
          paymentOrCredit: "1.00",
        },
      ],
      unreadable: [],
    });
    expect(parseCardStatementResponse(raw).ok).toBe(false);
  });

  it("rejects a line carrying NEITHER", () => {
    const raw = JSON.stringify({
      cardLabel: null,
      periodStart: null,
      periodEnd: null,
      previousBalance: "0.00",
      newBalance: "0.00",
      documentKind: "credit_card_statement",
      transactions: [{ date: "2026-03-20", description: "X" }],
      unreadable: [],
    });
    expect(parseCardStatementResponse(raw).ok).toBe(false);
  });

  // NEVER A SILENT RE-ROUTE. A bank statement parsed as a card statement is
  // exactly how the wrong identity gets applied.
  it("refuses a document the model says is not a card statement", () => {
    const raw = JSON.stringify({
      cardLabel: null,
      periodStart: null,
      periodEnd: null,
      previousBalance: "0.00",
      newBalance: "0.00",
      documentKind: "bank_statement",
      transactions: [],
      unreadable: [],
    });
    const result = parseCardStatementResponse(raw);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/source_mismatch/);
  });
});

describe("buildCardStatementPrompt", () => {
  it("asks for the purchase date and names the posting date as wrong", () => {
    const prompt = buildCardStatementPrompt();
    expect(prompt).toMatch(/purchase date/i);
    expect(prompt).toMatch(/posting date/i);
  });

  it("leaks no reconciliation hint", () => {
    const prompt = buildCardStatementPrompt().toLowerCase();
    for (const marker of RECONCILIATION_LEAK_MARKERS) {
      expect(prompt).not.toContain(marker.toLowerCase());
    }
  });
});
