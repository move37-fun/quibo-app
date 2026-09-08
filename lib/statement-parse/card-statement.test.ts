import { describe, expect, it } from "vitest";
import { reconcileCardStatement } from "./card-statement";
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
