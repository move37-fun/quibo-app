import { describe, expect, it } from "vitest";
import { reconcileBankStatement } from "@/lib/statement-parse/bank-statement";
import { reconcileCardStatement } from "@/lib/statement-parse/card-statement";
import type {
  ParsedBankStatement,
  ParsedCardStatement,
  Reconciled,
} from "@/lib/statement-parse/types";
import {
  candidateLinesForVerdict,
  candidateLinesFromBank,
  candidateLinesFromCard,
} from "./candidate-lines";

/**
 * Fixtures are run through the real `reconcile*` functions rather than cast, so
 * the brand is EARNED here — same discipline as lib/statement-parse's own
 * fixtures — rather than asserted with an `as unknown as Reconciled<...>`.
 */
function reconciledCard(): Reconciled<ParsedCardStatement> {
  const statement: ParsedCardStatement = {
    cardLabel: "Barclaycard Platinum",
    periodStart: "2026-03-06",
    periodEnd: "2026-04-05",
    previousBalancePence: 20_000,
    newBalancePence: 45_000,
    // 20000 + (30000 purchase) − (5000 payment) = 45000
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
  };
  const outcome = reconcileCardStatement(statement);
  if (outcome.status !== "reconciled") {
    throw new Error("fixture does not reconcile — fix the test, not the gate");
  }
  return outcome.statement;
}

function reconciledCardPaymentOnly(): Reconciled<ParsedCardStatement> {
  const statement: ParsedCardStatement = {
    cardLabel: "Barclaycard Platinum",
    periodStart: "2026-03-06",
    periodEnd: "2026-04-05",
    previousBalancePence: 20_000,
    newBalancePence: 15_000,
    // 20000 − (5000 payment) = 15000
    transactions: [
      {
        date: "2026-03-25",
        description: "PAYMENT RECEIVED THANK YOU",
        purchasePence: null,
        paymentOrCreditPence: 5_000,
      },
    ],
    unreadable: [],
  };
  const outcome = reconcileCardStatement(statement);
  if (outcome.status !== "reconciled") {
    throw new Error("fixture does not reconcile — fix the test, not the gate");
  }
  return outcome.statement;
}

function reconciledBankWithIncome(): Reconciled<ParsedBankStatement> {
  const statement: ParsedBankStatement = {
    accountLabel: "Current Account",
    accountNumberLast4: "4321",
    periodStart: "2025-06-01",
    periodEnd: "2025-06-30",
    openingBalancePence: 0,
    closingBalancePence: 245_401,
    transactions: [
      {
        date: "2025-06-03",
        description: "BUILDER LTD",
        moneyInPence: 250_000,
        moneyOutPence: null,
      },
      {
        date: "2025-06-05",
        description: "TRAVIS PERKINS",
        moneyInPence: null,
        moneyOutPence: 4_599,
      },
    ],
    unreadable: [],
  };
  const outcome = reconcileBankStatement(statement);
  if (outcome.status !== "reconciled") {
    throw new Error("fixture does not reconcile — fix the test, not the gate");
  }
  return outcome.statement;
}

describe("candidateLinesFromCard", () => {
  it("emits a line for a purchase, dated at the PURCHASE date", () => {
    // Aaron, 2026-09-04: card spend is dated at the card purchase.
    // ⚠️ Under the cash basis an expense normally falls in the year it is PAID.
    // This ruling overrides that: a purchase on 2026-03-20 settled in April 2026
    // belongs to 2025/26. Do not "correct" this to the bill-payment date — doing
    // so silently moves expenses out of the claim year and shrinks the refund.
    const lines = candidateLinesFromCard(reconciledCard());
    expect(lines).toHaveLength(1);
    expect(lines[0]?.date).toBe("2026-03-20");
    expect(lines[0]?.moneyOutPence).toBe(30_000);
  });

  it("emits NOTHING for a payment or credit", () => {
    // Aaron: "Paying a credit card off shouldn't be an allowable expense."
    // Enforced by construction: settling a card never produces a candidate line.
    const lines = candidateLinesFromCard(reconciledCardPaymentOnly());
    expect(lines).toEqual([]);
  });

  it("carries the source file index when a resolver supplies one", () => {
    expect(
      candidateLinesFromCard(reconciledCard(), 2)[0]?.sourceFileIndex,
    ).toBe(2);
  });

  it("leaves sourceFileIndex null with no resolver", () => {
    expect(
      candidateLinesFromCard(reconciledCard())[0]?.sourceFileIndex,
    ).toBeNull();
  });
});

describe("candidateLinesFromBank", () => {
  it("emits money-out lines only, skipping money in", () => {
    const lines = candidateLinesFromBank(reconciledBankWithIncome());
    expect(lines.map((l) => l.description)).toEqual(["TRAVIS PERKINS"]);
  });

  it("carries the source file index when a resolver supplies one", () => {
    expect(
      candidateLinesFromBank(reconciledBankWithIncome(), 3)[0]?.sourceFileIndex,
    ).toBe(3);
  });
});

describe("candidateLinesForVerdict", () => {
  it("dispatches each chain to its own family's constructor", () => {
    const bank = reconciledBankWithIncome();
    const card = reconciledCard();
    const lines = candidateLinesForVerdict({
      kind: "ready",
      chains: [
        { source: "bank", statements: [bank] },
        { source: "credit_card", statements: [card] },
      ],
      blocked: [],
    });

    // One money-out line from the bank statement (income skipped) plus one
    // purchase line from the card (the payment skipped) — both families'
    // exclusion rules held, and both landed in the same flat list. Both
    // fixtures happen to share a description ("TRAVIS PERKINS"), so the
    // AMOUNTS are what actually prove which constructor ran: 4_599 only comes
    // from the bank line's moneyOutPence, 30_000 only from the card's
    // purchasePence — the card's 5_000 payment must be absent from both.
    expect(lines.map((l) => l.moneyOutPence).sort((a, b) => a - b)).toEqual([
      4_599, 30_000,
    ]);
    expect(lines).toHaveLength(2);
  });

  it("threads the resolver through to whichever constructor a chain belongs to", () => {
    const bank = reconciledBankWithIncome();
    const card = reconciledCard();
    const lines = candidateLinesForVerdict(
      {
        kind: "ready",
        chains: [
          { source: "bank", statements: [bank] },
          { source: "credit_card", statements: [card] },
        ],
        blocked: [],
      },
      (statement) => (statement === bank ? 0 : 1),
    );

    // Asserted by AMOUNT, not just "every index is 0 or 1" — that weaker check
    // would pass even if dispatch mapped everything to one value, or crossed
    // the two families over. The bank line (4_599) must resolve to 0 and the
    // card line (30_000) to 1, proving the resolver reached the RIGHT
    // statement for each constructor.
    const bankLine = lines.find((l) => l.moneyOutPence === 4_599);
    const cardLine = lines.find((l) => l.moneyOutPence === 30_000);
    expect(bankLine?.sourceFileIndex).toBe(0);
    expect(cardLine?.sourceFileIndex).toBe(1);
  });

  it("contributes nothing for a family with no chain", () => {
    const bank = reconciledBankWithIncome();
    const lines = candidateLinesForVerdict({
      kind: "ready",
      chains: [{ source: "bank", statements: [bank] }],
      blocked: [],
    });
    expect(lines).toHaveLength(1);
  });

  it("carries no transaction from a family the verdict has BLOCKED (Task 2)", () => {
    // The exact partial-verdict shape `assessBatchForGrouping` now produces
    // when one family failed and the other did not: `chains` holds only the
    // bank chain, `blocked` names the card family. Nothing about the card's
    // own reconciled statement is passed to this function at all — the card
    // fixture below exists only so an implementation that started reasoning
    // from `blocked` instead of `chains` would have something to leak.
    const bank = reconciledBankWithIncome();
    const lines = candidateLinesForVerdict({
      kind: "ready",
      chains: [{ source: "bank", statements: [bank] }],
      blocked: [{ source: "credit_card", reason: "unreadable" }],
    });
    expect(lines.map((l) => l.description)).toEqual(["TRAVIS PERKINS"]);
    expect(lines.every((l) => l.moneyOutPence !== 30_000)).toBe(true);
  });
});
