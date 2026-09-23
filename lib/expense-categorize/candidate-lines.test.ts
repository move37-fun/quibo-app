import { describe, expect, it } from "vitest";
import {
  assessBatchForGrouping,
  type FileParseStatus,
} from "@/lib/bank-statements/parsed-status";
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

/**
 * Two card statements that EACH reconcile individually (real
 * `reconcileCardStatement` gate, not a stub), but whose CHAIN does not join:
 * April and June with May missing — the same "gap" technique the bank family
 * uses elsewhere in this codebase. Each carries its own distinctive purchase,
 * so a leak of either into `candidateLinesForVerdict`'s output is detectable
 * by description — unlike a `blocked` entry built from a bare
 * `{source, reason}` literal, which has no statement to leak in the first
 * place.
 */
function cardChainWithGap(): [
  Reconciled<ParsedCardStatement>,
  Reconciled<ParsedCardStatement>,
] {
  const april: ParsedCardStatement = {
    cardLabel: "Barclaycard Platinum",
    periodStart: "2025-04-06",
    periodEnd: "2025-05-05",
    previousBalancePence: 10_000,
    newBalancePence: 10_000,
    // 10000 + (5000 purchase) − (5000 payment) = 10000
    transactions: [
      {
        date: "2025-04-10",
        description: "APRIL CARD PURCHASE — MUST NOT LEAK",
        purchasePence: 5_000,
        paymentOrCreditPence: null,
      },
      {
        date: "2025-04-20",
        description: "PAYMENT RECEIVED THANK YOU",
        purchasePence: null,
        paymentOrCreditPence: 5_000,
      },
    ],
    unreadable: [],
  };
  const june: ParsedCardStatement = {
    cardLabel: "Barclaycard Platinum",
    periodStart: "2025-06-06",
    periodEnd: "2025-07-05",
    previousBalancePence: 10_000,
    newBalancePence: 10_000,
    // 10000 + (7000 purchase) − (7000 payment) = 10000
    transactions: [
      {
        date: "2025-06-10",
        description: "JUNE CARD PURCHASE — MUST NOT LEAK",
        purchasePence: 7_000,
        paymentOrCreditPence: null,
      },
      {
        date: "2025-06-20",
        description: "PAYMENT RECEIVED THANK YOU",
        purchasePence: null,
        paymentOrCreditPence: 7_000,
      },
    ],
    unreadable: [],
  };
  const outcomes = [april, june].map((statement) => {
    const outcome = reconcileCardStatement(statement);
    if (outcome.status !== "reconciled") {
      throw new Error(
        "fixture does not reconcile — fix the test, not the gate",
      );
    }
    return outcome.statement;
  });
  return outcomes as [
    Reconciled<ParsedCardStatement>,
    Reconciled<ParsedCardStatement>,
  ];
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

  it("carries no transaction from a family the verdict has BLOCKED (Task 2, end to end)", () => {
    // Review fix 3, 15 Sep 2026: the earlier version of this test built a
    // `blocked` entry as a bare `{source, reason}` literal with no card
    // statement behind it at all — `BlockedFamily` carries no statements, so
    // there was nothing to leak by construction and the assertion was
    // trivially true. This version goes through the REAL
    // `assessBatchForGrouping` against genuinely reconciled card statements,
    // each purchase named distinctively below.
    //
    // ⚠️ WHAT THIS ACTUALLY GUARDS, since an earlier version of this comment
    // named the wrong risk. Reading from `verdict.blocked` is NOT the leak
    // vector: `BlockedFamily` structurally carries no statements, so that
    // mistake is a compile error rather than something a test can catch.
    //
    // The real vector is one step earlier, at the CLASSIFICATION boundary. Both
    // card statements below reconcile individually and are rejected only
    // because their periods do not join (April, then June, with May missing).
    // If that chain-gap detection ever regressed and joined them, the card
    // family would arrive in `verdict.chains` as a legitimate chain and every
    // purchase on it would reach a customer's expense claim, from evidence we
    // had established was incomplete. That is what the distinctive names catch.
    const bank = reconciledBankWithIncome();
    const [aprilCard, juneCard] = cardChainWithGap();

    const statuses: FileParseStatus[] = [
      { kind: "reconciled", source: "bank", statement: bank },
      { kind: "reconciled", source: "credit_card", statement: aprilCard },
      { kind: "reconciled", source: "credit_card", statement: juneCard },
    ];
    const verdict = assessBatchForGrouping(statuses);

    // Confirm the batch shape this test relies on before asserting on it —
    // if this ever stops being `ready` with the card family `blocked`, the
    // assertions below would pass for the wrong reason (nothing at all was
    // grouped) rather than proving the leak guard.
    expect(verdict.kind).toBe("ready");
    if (verdict.kind !== "ready") return;
    expect(verdict.chains.map((c) => c.source)).toEqual(["bank"]);
    expect(verdict.blocked).toEqual([
      { source: "credit_card", reason: "broken" },
    ]);

    const lines = candidateLinesForVerdict(verdict);

    // Only the bank family's own money-out line — nothing from either real,
    // reconciled card statement the blocked family actually held.
    expect(lines.map((l) => l.description)).toEqual(["TRAVIS PERKINS"]);
    expect(lines.some((l) => l.description.includes("MUST NOT LEAK"))).toBe(
      false,
    );
  });
});
