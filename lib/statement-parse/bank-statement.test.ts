import { describe, expect, it } from "vitest";
import {
  buildBankStatementPrompt,
  parseBankStatementResponse,
  reconcileBankBatch,
  reconcileBankStatement,
} from "./bank-statement";
import { RECONCILIATION_LEAK_MARKERS } from "./protocol";
import type { ParsedBankStatement } from "./types";

/* ─────────────────────────────────── helpers ─────────────────────────────────── */

/**
 * A well-formed model response. The default figures reconcile exactly:
 * £1,000.00 opening + £500.00 in − £350.00 out = £1,150.00 closing.
 */
function response(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    accountLabel: "Current Account",
    accountNumberLast4: "1234",
    statementCurrency: "GBP",
    periodStart: "2025-04-06",
    periodEnd: "2025-05-05",
    openingBalance: "1000.00",
    closingBalance: "1150.00",
    transactions: [
      {
        date: "2025-04-10",
        description: "Invoice 1041",
        moneyIn: "500.00",
        moneyOut: null,
      },
      {
        date: "2025-04-20",
        description: "Fuel",
        moneyIn: null,
        moneyOut: "350.00",
      },
    ],
    unreadable: [],
    ...over,
  });
}

/** A parsed statement that reconciles trivially (no lines, balance unchanged). */
function statement(
  over: Partial<ParsedBankStatement> = {},
): ParsedBankStatement {
  return {
    accountLabel: "Current Account",
    accountNumberLast4: "1234",
    periodStart: "2025-04-06",
    periodEnd: "2025-05-05",
    openingBalancePence: 100_000,
    closingBalancePence: 100_000,
    transactions: [],
    unreadable: [],
    ...over,
  };
}

function codes(outcome: {
  issues: readonly { code: string }[];
}): readonly string[] {
  return outcome.issues.map((issue) => issue.code);
}

function issueFor(
  outcome: {
    issues: readonly { code: string; discrepancyPence: number | null }[];
  },
  code: string,
) {
  return outcome.issues.find((issue) => issue.code === code);
}

/* ─────────────────────────────────── prompt ─────────────────────────────────── */

describe("buildBankStatementPrompt", () => {
  const prompt = buildBankStatementPrompt();

  it("forbids computing a figure and offers the unreadable escape hatch", () => {
    // Both halves are needed: the prohibition alone contradicts "be complete",
    // and completeness is what wins when a model has no legitimate alternative.
    expect(prompt).toContain("Do not calculate");
    expect(prompt).toContain("unreadable");
    expect(prompt).toContain("serious error");
  });

  it("asks for the statement's own two columns rather than a signed amount", () => {
    expect(prompt).toContain("moneyIn");
    expect(prompt).toContain("moneyOut");
    expect(prompt).toContain("Never use a minus sign");
  });

  it("preserves negative signs on overdrawn running balances", () => {
    expect(prompt).toContain(
      '"openingBalance", "closingBalance", and "runningBalance"',
    );
    expect(prompt).toContain("a trailing '-' means negative");
  });

  it("keeps separate transaction-type columns out of merchant narratives", () => {
    // The current-year First Direct PDF reconciled, but a prefixed CARD/BGC
    // type split its merchant keys from identical narratives in other layouts.
    expect(prompt).toContain("Do not prepend or append a separate Type column");
    expect(prompt).toContain("including its continuation/reference lines");
    expect(prompt).toContain(
      "Preserve those words when they are part of the narrative itself",
    );
  });

  it("uses the printed column when a payment description suggests the opposite direction", () => {
    expect(prompt).toContain(
      "A description such as 'refund' does not determine direction",
    );
    expect(prompt).toContain("running balances to resolve column alignment");
  });

  it("transcribes each printed running balance without changing the statement row order", () => {
    expect(prompt).toContain('"runningBalance": string | null');
    expect(prompt).toContain("Keep transaction rows in the order they appear");
    expect(prompt).toContain(
      "Do not calculate openingBalance or closingBalance",
    );
  });

  it("reads every statement page and limits unreadable markers to payment rows", () => {
    expect(prompt).toContain("Read every page of the statement");
    expect(prompt).toContain(
      "Do not report redacted identity or account fields as unreadable",
    );
  });

  it("does not add separate reversed or pending lists to the posted ledger", () => {
    expect(prompt).toContain(
      "Do not treat separate Reverted, pending, declined, or cancelled lists as posted account transactions",
    );
  });

  it("does not mistake an end-of-day balance on the first period date for opening balance", () => {
    expect(prompt).toContain(
      "If the first transaction is on the period start date and its printed running figure is the displayed balance for that date, set openingBalance to null",
    );
  });

  it("treats printed balance-forward rows as balance markers, not payments", () => {
    expect(prompt).toContain("BALANCE BROUGHT FORWARD");
    expect(prompt).toContain("BALANCE CARRIED FORWARD");
    expect(prompt).toContain("omit the row from transactions");
  });

  it("identifies balance-only rows by payment columns even when dated or differently named", () => {
    expect(prompt).toContain("no figure in either payment column");
    expect(prompt).toContain("even if it has a date or uses different wording");
  });

  it("NEVER states the reconciliation rule", () => {
    // The single most important assertion in this file. A model told that
    // opening + in − out must equal closing will SATISFY it — inventing the line
    // that closes the gap — and the result arrives looking like success. The gate
    // only detects invention while it stays an independent check.
    const lowered = prompt.toLowerCase();
    for (const marker of RECONCILIATION_LEAK_MARKERS) {
      expect(lowered).not.toContain(marker.toLowerCase());
    }
  });

  it("does not ask for the full account number or sort code", () => {
    expect(prompt).toContain("last four digits");
  });

  it("requires one explicit currency and refuses mixed or non-GBP amounts", () => {
    expect(prompt).toContain(
      '"statementCurrency": "GBP" | "other" | "mixed" | null',
    );
    expect(prompt).toContain("Do not transcribe non-GBP amounts as pounds");
  });
});

/* ──────────────────────────────── response parse ──────────────────────────────── */

describe("parseBankStatementResponse", () => {
  it("omits only opening and closing balance markers without payment amounts", () => {
    const transactions = JSON.parse(response()).transactions;
    const result = parseBankStatementResponse(
      response({
        transactions: [
          {
            date: "2025-04-06",
            description: "BALANCE BROUGHT FORWARD",
            moneyIn: null,
            moneyOut: null,
          },
          ...transactions,
          {
            date: "2025-05-05",
            description: "BALANCE CARRIED FORWARD",
            moneyIn: null,
            moneyOut: null,
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.transactions).toHaveLength(2);
    expect(reconcileBankStatement(result.value).status).toBe("reconciled");
  });

  it.each([
    ["Opening balance", "Closing balance"],
    ["Balance at start of period", "Balance at end of period"],
  ])("omits balance-only edge rows labelled %s and %s", (opening, closing) => {
    const transactions = JSON.parse(response()).transactions;
    const result = parseBankStatementResponse(
      response({
        transactions: [
          {
            date: "2025-04-06",
            description: opening,
            moneyIn: null,
            moneyOut: null,
          },
          ...transactions,
          {
            date: "2025-05-05",
            description: closing,
            moneyIn: null,
            moneyOut: null,
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.transactions).toHaveLength(2);
    expect(reconcileBankStatement(result.value).status).toBe("reconciled");
  });

  it("keeps a paid balance transfer as a transaction", () => {
    const paid = parseBankStatementResponse(
      response({
        transactions: [
          {
            date: "2025-04-10",
            description: "Balance transfer",
            moneyIn: null,
            moneyOut: "350.00",
          },
          {
            date: "2025-04-20",
            description: "Invoice 1041",
            moneyIn: "500.00",
            moneyOut: null,
          },
        ],
      }),
    );
    expect(paid.ok).toBe(true);
    if (paid.ok) expect(paid.value.transactions[0]?.moneyOutPence).toBe(35_000);
  });

  it("rejects an amount-free balance adjustment rather than dropping it", () => {
    const ambiguous = parseBankStatementResponse(
      response({
        transactions: [
          {
            date: "2025-04-06",
            description: "Balance adjustment",
            moneyIn: null,
            moneyOut: null,
          },
          ...JSON.parse(response()).transactions,
        ],
      }),
    );
    expect(ambiguous.ok).toBe(false);
  });

  it("rejects a dated opening balance marker after a payment", () => {
    const transactions = JSON.parse(response()).transactions;
    const result = parseBankStatementResponse(
      response({
        transactions: [
          transactions[0],
          {
            date: "2025-04-11",
            description: "Opening balance",
            moneyIn: null,
            moneyOut: null,
          },
          transactions[1],
        ],
      }),
    );
    expect(result.ok).toBe(false);
  });

  it("rejects a balance marker in the middle or with a payment amount", () => {
    const transactions = JSON.parse(response()).transactions;
    for (const marker of [
      [
        transactions[0],
        {
          date: "2025-04-11",
          description: "BALANCE BROUGHT FORWARD",
          moneyIn: null,
          moneyOut: null,
        },
        transactions[1],
      ],
      [
        {
          date: "2025-04-06",
          description: "BALANCE BROUGHT FORWARD",
          moneyIn: "1000.00",
          moneyOut: null,
        },
        ...transactions,
      ],
    ]) {
      expect(
        parseBankStatementResponse(response({ transactions: marker })).ok,
      ).toBe(false);
    }
  });
  it("parses a well-formed response into exact pence", () => {
    const result = parseBankStatementResponse(response());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.openingBalancePence).toBe(100_000);
    expect(result.value.closingBalancePence).toBe(115_000);
    expect(result.value.transactions).toHaveLength(2);
    expect(result.value.transactions[0].moneyInPence).toBe(50_000);
    expect(result.value.transactions[0].moneyOutPence).toBeNull();
    expect(result.value.transactions[1].moneyOutPence).toBe(35_000);
    expect(result.value.unreadable).toEqual([]);
  });

  it("accepts a fenced response", () => {
    const result = parseBankStatementResponse(
      `\`\`\`json\n${response()}\n\`\`\``,
    );
    expect(result.ok).toBe(true);
  });

  it("accepts an overdrawn balance in parentheses", () => {
    const result = parseBankStatementResponse(
      response({ openingBalance: "(120.45)", closingBalance: "(120.45)" }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.openingBalancePence).toBe(-12_045);
  });

  it("requires the unreadable key rather than defaulting it to empty", () => {
    // Fail closed: an absent key cannot be distinguished from a forgotten one,
    // and assuming the benign reading would retire the escape hatch entirely.
    const result = parseBankStatementResponse(
      response({ unreadable: undefined }),
    );
    expect(result.ok).toBe(false);
  });

  it("rejects a line carrying both directions or neither", () => {
    const both = parseBankStatementResponse(
      response({
        transactions: [
          {
            date: "2025-04-10",
            description: "x",
            moneyIn: "10.00",
            moneyOut: "10.00",
          },
        ],
      }),
    );
    expect(both.ok).toBe(false);
    if (!both.ok) expect(both.error).toMatch(/both/i);

    const neither = parseBankStatementResponse(
      response({
        transactions: [
          {
            date: "2025-04-10",
            description: "x",
            moneyIn: null,
            moneyOut: null,
          },
        ],
      }),
    );
    expect(neither.ok).toBe(false);
    if (!neither.ok) expect(neither.error).toMatch(/neither/i);
  });

  it("rejects a signed transaction amount", () => {
    // Direction is carried by the column. A minus here means the model fell back
    // on a sign convention, which is how "-50.00" in moneyIn becomes a credit.
    const result = parseBankStatementResponse(
      response({
        transactions: [
          {
            date: "2025-04-10",
            description: "x",
            moneyIn: "-50.00",
            moneyOut: null,
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/negative/i);
  });

  it("rejects an unparseable amount instead of silently dropping it", () => {
    // A dropped figure would quietly unbalance the statement.
    const result = parseBankStatementResponse(
      response({ closingBalance: "1150.005" }),
    );
    expect(result.ok).toBe(false);
  });

  it("rejects a non-ISO or impossible date", () => {
    expect(
      parseBankStatementResponse(response({ periodEnd: "05/05/2025" })).ok,
    ).toBe(false);
    expect(
      parseBankStatementResponse(
        response({
          transactions: [
            {
              date: "2025-02-30",
              description: "x",
              moneyIn: "1.00",
              moneyOut: null,
            },
          ],
        }),
      ).ok,
    ).toBe(false);
  });

  it("rejects a JSON number where a string was required", () => {
    const result = parseBankStatementResponse(
      response({ openingBalance: 1000.0 }),
    );
    expect(result.ok).toBe(false);
  });

  it("names only the field in an error, never the figure", () => {
    // Error text can reach a log or an operator surface; the value is
    // transcribed financial data.
    const result = parseBankStatementResponse(
      response({ closingBalance: "1150.005" }),
    );
    if (result.ok) throw new Error("expected a failure");
    expect(result.error).toContain("closingBalance");
    expect(result.error).not.toContain("1150.005");
  });

  /**
   * documentKind is OPTIONAL on this side (unlike the card family's required
   * field) — the live bank path must behave byte-identically when the model says
   * nothing on the question. These three states are the whole contract: absent
   * parses exactly as before this field existed, present-and-correct still
   * parses, and present-and-wrong refuses as source_mismatch — the other half of
   * the mis-file check the card side already has.
   */
  describe("documentKind (asymmetric-tolerance mis-file check)", () => {
    it("parses a response that OMITS documentKind exactly as before this field existed", () => {
      const result = parseBankStatementResponse(response());
      expect(result.ok).toBe(true);
    });

    it("parses a response that explicitly confirms documentKind: bank_statement", () => {
      const result = parseBankStatementResponse(
        response({ documentKind: "bank_statement" }),
      );
      expect(result.ok).toBe(true);
    });

    it("REFUSES a response that reports documentKind: credit_card_statement, as source_mismatch", () => {
      // This is the mis-file this check exists to catch: a credit-card statement
      // dropped in the BANK zone. Before this check there was no refusal
      // available at all — purchases mapped to moneyIn and the card payment
      // mapped to moneyOut satisfy the SAME arithmetic shape as the bank
      // identity and would reconcile to the penny.
      const result = parseBankStatementResponse(
        response({ documentKind: "credit_card_statement" }),
      );
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain("source_mismatch");
      expect(result.error).toContain("credit_card_statement");
    });

    it("REFUSES documentKind: other too, not only the credit-card value", () => {
      const result = parseBankStatementResponse(
        response({ documentKind: "other" }),
      );
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain("source_mismatch");
    });

    it("reports a wrong document before the currency is unknown", () => {
      const result = parseBankStatementResponse(
        response({ documentKind: "other", statementCurrency: null }),
      );
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain("source_mismatch");
    });

    it("REFUSES a non-GBP statement before its reconciled numbers can be treated as pounds", () => {
      const result = parseBankStatementResponse(
        response({ statementCurrency: "other" }),
      );
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain("unsupported_currency");
    });

    it("REFUSES a multi-currency statement instead of combining unlike balances", () => {
      const result = parseBankStatementResponse(
        response({ statementCurrency: "mixed" }),
      );
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain("unsupported_currency");
    });

    it("REFUSES a response that omits its currency classification", () => {
      const { statementCurrency: _currency, ...legacy } = JSON.parse(
        response(),
      ) as Record<string, unknown>;
      const result = parseBankStatementResponse(JSON.stringify(legacy));
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toContain("statementCurrency");
    });
  });
});

/* ───────────────────────────── the single-statement gate ───────────────────────────── */

describe("reconcileBankStatement", () => {
  it("never changes a printed opening to conceal an omitted first-day debit", () => {
    const value = statement({
      periodStart: "2026-05-01",
      periodEnd: "2026-05-31",
      openingBalancePence: 10_000,
      closingBalancePence: 10_000,
      transactions: [
        {
          date: "2026-05-01",
          description: "Retained credit",
          moneyInPence: 2_000,
          moneyOutPence: null,
          runningBalancePence: 10_000,
        },
      ],
    });
    const result = reconcileBankStatement(value);
    expect(result.status).toBe("unreconciled");
    expect(codes(result)).toContain("balance_mismatch");
    expect(result.statement.openingBalancePence).toBe(10_000);
  });

  it.each([null, 10_000])(
    "refuses a truncated prefix with no opening and closing %s",
    (closing) => {
      const result = reconcileBankStatement(
        statement({
          periodStart: "2026-05-01",
          periodEnd: "2026-05-31",
          openingBalancePence: null,
          closingBalancePence: closing,
          transactions: [
            {
              date: "2026-05-31",
              description: "Retained credit",
              moneyInPence: 2_000,
              moneyOutPence: null,
              runningBalancePence: 10_000,
            },
          ],
        }),
      );
      expect(result.status).toBe("unreconciled");
      expect(codes(result)).toContain("missing_balances");
      expect(result.statement.openingBalancePence).toBeNull();
    },
  );

  it("checks both printed orientations for a wholly same-date ledger", () => {
    const value = statement({
      openingBalancePence: 10_000,
      closingBalancePence: 8_500,
      transactions: [
        {
          date: "2026-05-01",
          description: "Credit",
          moneyInPence: 1_000,
          moneyOutPence: null,
          runningBalancePence: 8_500,
        },
        {
          date: "2026-05-01",
          description: "Debit",
          moneyInPence: null,
          moneyOutPence: 2_500,
          runningBalancePence: 7_500,
        },
      ],
    });
    expect(reconcileBankStatement(value).status).toBe("reconciled");
    expect(
      reconcileBankStatement({
        ...value,
        transactions: value.transactions.map((row) => ({
          ...row,
          runningBalancePence: (row.runningBalancePence ?? 0) + 1,
        })),
      }).status,
    ).toBe("unreconciled");
  });

  it("checks descending running-balance rows against independent printed endpoints", () => {
    const parsed = parseBankStatementResponse(
      response({
        periodStart: "2025-02-01",
        periodEnd: "2025-04-30",
        openingBalance: "100.00",
        closingBalance: "85.00",
        transactions: [
          {
            date: "2025-04-30",
            description: "Credit",
            moneyIn: "10.00",
            moneyOut: null,
            runningBalance: "85.00",
          },
          {
            date: "2025-02-11",
            description: "Payment",
            moneyIn: null,
            moneyOut: "25.00",
            runningBalance: "75.00",
          },
        ],
      }),
    );
    if (!parsed.ok) throw new Error("fixture should parse");

    const outcome = reconcileBankStatement(parsed.value);

    expect(outcome.status).toBe("reconciled");
    expect(parsed.value.transactions[0]?.runningBalancePence).toBe(8_500);
    expect(parsed.value.transactions[1]?.runningBalancePence).toBe(7_500);
    if (outcome.status !== "reconciled") return;
    expect(outcome.statement.openingBalancePence).toBe(10_000);
    expect(outcome.statement.closingBalancePence).toBe(8_500);
  });

  it("refuses a running-balance row that does not match the printed closing balance", () => {
    const parsed = parseBankStatementResponse(
      response({
        openingBalance: "100.00",
        closingBalance: "86.00",
        transactions: [
          {
            date: "2025-04-30",
            description: "Credit",
            moneyIn: "10.00",
            moneyOut: null,
            runningBalance: "85.00",
          },
          {
            date: "2025-02-11",
            description: "Payment",
            moneyIn: null,
            moneyOut: "25.00",
            runningBalance: "75.00",
          },
        ],
      }),
    );
    if (!parsed.ok) throw new Error("fixture should parse");

    const outcome = reconcileBankStatement(parsed.value);

    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toContain("balance_mismatch");
  });

  it("accepts omitted row balances when the printed balance anchors still reconcile", () => {
    const parsed = parseBankStatementResponse(
      response({
        openingBalance: "100.00",
        closingBalance: "85.00",
        transactions: [
          {
            date: "2025-04-30",
            description: "Credit",
            moneyIn: "10.00",
            moneyOut: null,
            runningBalance: "85.00",
          },
          {
            date: "2025-02-11",
            description: "Payment",
            moneyIn: null,
            moneyOut: "25.00",
            runningBalance: null,
          },
        ],
      }),
    );
    if (!parsed.ok) throw new Error("fixture should parse");

    expect(parsed.value.transactions[1]?.runningBalancePence).toBeNull();
    const outcome = reconcileBankStatement(parsed.value);
    expect(outcome.status).toBe("reconciled");
    if (outcome.status !== "reconciled") return;
    expect(outcome.statement.openingBalancePence).toBe(10_000);
    expect(outcome.statement.closingBalancePence).toBe(8_500);
  });

  it("refuses a missing closing endpoint even when a final row falls on period end", () => {
    const parsed = parseBankStatementResponse(
      response({
        periodStart: "2025-04-06",
        periodEnd: "2025-04-20",
        openingBalance: "100.00",
        closingBalance: null,
        transactions: [
          {
            date: "2025-04-10",
            description: "Credit",
            moneyIn: "10.00",
            moneyOut: null,
            runningBalance: "110.00",
          },
          {
            date: "2025-04-20",
            description: "Payment",
            moneyIn: null,
            moneyOut: "5.00",
            runningBalance: "105.00",
          },
        ],
      }),
    );
    if (!parsed.ok) throw new Error("fixture should parse");

    const outcome = reconcileBankStatement(parsed.value);

    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toContain("missing_balances");
  });

  it("still requires a printed closing balance when the final transaction predates period end", () => {
    const parsed = parseBankStatementResponse(
      response({
        closingBalance: null,
        transactions: [
          {
            date: "2025-04-20",
            description: "Payment",
            moneyIn: null,
            moneyOut: "5.00",
            runningBalance: "995.00",
          },
        ],
      }),
    );
    if (!parsed.ok) throw new Error("fixture should parse");

    expect(reconcileBankStatement(parsed.value).status).toBe("unreconciled");
  });

  it("rejects a conflicting printed balance even when another row balance is omitted", () => {
    const parsed = parseBankStatementResponse(
      response({
        openingBalance: "100.00",
        closingBalance: "80.00",
        transactions: [
          {
            date: "2025-02-11",
            description: "Payment",
            moneyIn: null,
            moneyOut: "25.00",
            runningBalance: "75.00",
          },
          {
            date: "2025-02-12",
            description: "Credit",
            moneyIn: "10.00",
            moneyOut: null,
            runningBalance: null,
          },
          {
            date: "2025-02-13",
            description: "Payment",
            moneyIn: null,
            moneyOut: "5.00",
            runningBalance: "81.00",
          },
        ],
      }),
    );
    if (!parsed.ok) throw new Error("fixture should parse");

    const outcome = reconcileBankStatement(parsed.value);

    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toContain("balance_mismatch");
  });

  it("refuses conflicting opening evidence instead of reinterpreting a same-day row", () => {
    const parsed = parseBankStatementResponse(
      response({
        periodStart: "2023-12-01",
        periodEnd: "2023-12-25",
        openingBalance: "542.40",
        closingBalance: "148.69",
        transactions: [
          {
            date: "2023-12-01",
            description: "Incoming payment",
            moneyIn: "520.87",
            moneyOut: null,
            runningBalance: "542.40",
          },
          {
            date: "2023-12-02",
            description: "Payment",
            moneyIn: null,
            moneyOut: "393.71",
            runningBalance: "148.69",
          },
        ],
      }),
    );
    if (!parsed.ok) throw new Error("fixture should parse");

    const outcome = reconcileBankStatement(parsed.value);

    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toContain("balance_mismatch");
    expect(outcome.statement.openingBalancePence).toBe(54_240);
  });

  it("uses printed endpoints to catch an omitted first or last transaction row", () => {
    const missingFirst = parseBankStatementResponse(
      response({
        openingBalance: "100.00",
        closingBalance: "85.00",
        transactions: [
          {
            date: "2025-04-30",
            description: "Credit",
            moneyIn: "10.00",
            moneyOut: null,
            runningBalance: "85.00",
          },
        ],
      }),
    );
    const missingLast = parseBankStatementResponse(
      response({
        openingBalance: "100.00",
        closingBalance: "85.00",
        transactions: [
          {
            date: "2025-02-11",
            description: "Payment",
            moneyIn: null,
            moneyOut: "25.00",
            runningBalance: "75.00",
          },
        ],
      }),
    );
    if (!missingFirst.ok || !missingLast.ok)
      throw new Error("fixtures should parse");

    expect(reconcileBankStatement(missingFirst.value).status).toBe(
      "unreconciled",
    );
    expect(reconcileBankStatement(missingLast.value).status).toBe(
      "unreconciled",
    );
  });

  it("refuses a duplicate payment row that breaks the running-balance sequence", () => {
    const parsed = parseBankStatementResponse(
      response({
        openingBalance: null,
        closingBalance: "85.00",
        transactions: [
          {
            date: "2025-04-30",
            description: "Credit",
            moneyIn: "10.00",
            moneyOut: null,
            runningBalance: "85.00",
          },
          {
            date: "2025-04-30",
            description: "Credit",
            moneyIn: "10.00",
            moneyOut: null,
            runningBalance: "85.00",
          },
          {
            date: "2025-02-11",
            description: "Payment",
            moneyIn: null,
            moneyOut: "25.00",
            runningBalance: "75.00",
          },
        ],
      }),
    );
    if (!parsed.ok) throw new Error("fixture should parse");

    expect(reconcileBankStatement(parsed.value).status).toBe("unreconciled");
  });

  it("does not derive an opening balance for a statement with no transaction rows", () => {
    const parsed = parseBankStatementResponse(
      response({
        openingBalance: null,
        closingBalance: "100.00",
        transactions: [],
      }),
    );
    if (!parsed.ok) throw new Error("fixture should parse");

    expect(codes(reconcileBankStatement(parsed.value))).toContain(
      "missing_balances",
    );
  });

  it("passes when the lines account for the whole balance movement", () => {
    const parsed = parseBankStatementResponse(response());
    if (!parsed.ok) throw new Error("fixture should parse");

    const outcome = reconcileBankStatement(parsed.value);
    expect(outcome.status).toBe("reconciled");
    expect(outcome.issues).toEqual([]);
  });

  it("fails on a ONE PENNY discrepancy, and reports its exact value", () => {
    // Tolerance is zero. Working in pence is what makes that affordable: any
    // epsilon here would exist only to swallow a small real discrepancy, and a
    // small real discrepancy is a small missing transaction.
    const parsed = parseBankStatementResponse(
      response({ closingBalance: "1150.01" }),
    );
    if (!parsed.ok) throw new Error("fixture should parse");

    const outcome = reconcileBankStatement(parsed.value);
    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toEqual(["balance_mismatch"]);
    expect(issueFor(outcome, "balance_mismatch")?.discrepancyPence).toBe(1);
  });

  it("signs the discrepancy so it points at what is missing", () => {
    // Closing lower than the lines produce => negative. The figure is usually the
    // missing line's exact value, which is the argument for keeping a failed
    // parse rather than discarding it.
    const outcome = reconcileBankStatement(
      statement({
        openingBalancePence: 100_000,
        closingBalancePence: 95_000,
        transactions: [
          {
            date: "2025-04-10",
            description: "x",
            moneyInPence: null,
            moneyOutPence: 2_000,
          },
        ],
      }),
    );
    expect(outcome.status).toBe("unreconciled");
    expect(issueFor(outcome, "balance_mismatch")?.discrepancyPence).toBe(
      -3_000,
    );
  });

  it("separates 'cannot reconcile' from 'reconciliation failed'", () => {
    // A photo of a middle page is a user-side problem with a different remedy
    // (ask for the whole page), not a sign the model got anything wrong, so it
    // must not share a code with a genuine mismatch.
    const outcome = reconcileBankStatement(
      statement({ openingBalancePence: null }),
    );
    expect(codes(outcome)).toEqual(["missing_balances"]);
    expect(codes(outcome)).not.toContain("balance_mismatch");

    expect(
      codes(reconcileBankStatement(statement({ closingBalancePence: null }))),
    ).toEqual(["missing_balances"]);
  });

  it("fails a declared gap EVEN WHEN the arithmetic balances", () => {
    // The subtle case. If the model said it could not read a line and the sums
    // still close, it absorbed that line somewhere — a silent, self-consistent
    // error, which is worse than an open mismatch.
    const outcome = reconcileBankStatement(
      statement({
        unreadable: [
          { where: "row 14, money out", reason: "obscured by a fold" },
        ],
      }),
    );
    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toEqual(["declared_unreadable"]);
  });

  it("reports every reason at once", () => {
    const outcome = reconcileBankStatement(
      statement({
        closingBalancePence: null,
        unreadable: [{ where: "row 2", reason: "torn" }],
      }),
    );
    expect(codes(outcome)).toEqual(["declared_unreadable", "missing_balances"]);
  });

  it("reconciles an overdrawn account, where balances are negative", () => {
    const outcome = reconcileBankStatement(
      statement({
        openingBalancePence: -20_000,
        closingBalancePence: -5_000,
        transactions: [
          {
            date: "2025-04-10",
            description: "x",
            moneyInPence: 15_000,
            moneyOutPence: null,
          },
        ],
      }),
    );
    expect(outcome.status).toBe("reconciled");
  });
});

/* ──────────────────────────────── the batch chain ──────────────────────────────── */

describe("reconcileBankBatch", () => {
  /** Three contiguous months whose balances join up: 1000 → 1100 → 1050 → 1050. */
  const april = statement({
    periodStart: "2025-04-06",
    periodEnd: "2025-05-05",
    openingBalancePence: 100_000,
    closingBalancePence: 110_000,
    transactions: [
      {
        date: "2025-04-10",
        description: "Invoice",
        moneyInPence: 10_000,
        moneyOutPence: null,
      },
    ],
  });
  const may = statement({
    periodStart: "2025-05-06",
    periodEnd: "2025-06-05",
    openingBalancePence: 110_000,
    closingBalancePence: 105_000,
    transactions: [
      {
        date: "2025-05-11",
        description: "Tools",
        moneyInPence: null,
        moneyOutPence: 5_000,
      },
    ],
  });
  const june = statement({
    periodStart: "2025-06-06",
    periodEnd: "2025-07-05",
    openingBalancePence: 105_000,
    closingBalancePence: 105_000,
  });

  it("fails closed on an empty batch", () => {
    const outcome = reconcileBankBatch([]);
    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toEqual(["empty_batch"]);
  });

  it("refuses a batch member missing an independent closing endpoint", () => {
    const parsed = parseBankStatementResponse(
      response({
        periodStart: "2025-04-06",
        periodEnd: "2025-04-20",
        openingBalance: "100.00",
        closingBalance: null,
        transactions: [
          {
            date: "2025-04-10",
            description: "Credit",
            moneyIn: "10.00",
            moneyOut: null,
            runningBalance: "110.00",
          },
          {
            date: "2025-04-20",
            description: "Payment",
            moneyIn: null,
            moneyOut: "5.00",
            runningBalance: "105.00",
          },
        ],
      }),
    );
    if (!parsed.ok) throw new Error("fixture should parse");

    const outcome = reconcileBankBatch([parsed.value]);

    expect(outcome.status).toBe("unreconciled");
    expect(outcome.issues.map((issue) => issue.code)).toContain(
      "statement_unreconciled",
    );
  });

  it("does not require a balance join across a genuine date gap", () => {
    const first = parseBankStatementResponse(
      response({
        periodStart: "2025-05-06",
        periodEnd: "2025-06-05",
        openingBalance: "100.00",
        closingBalance: "105.00",
        transactions: [
          {
            date: "2025-06-05",
            description: "Payment",
            moneyIn: "5.00",
            moneyOut: null,
            runningBalance: "105.00",
          },
        ],
      }),
    );
    if (!first.ok) throw new Error("first statement should parse");

    const outcome = reconcileBankBatch([
      first.value,
      statement({
        periodStart: "2025-07-10",
        periodEnd: "2025-08-09",
      }),
    ]);

    expect(outcome.status).toBe("reconciled");
    expect(outcome.issues).toEqual([]);
  });

  it("still requires printed balances to link adjacent statement periods", () => {
    const first = parseBankStatementResponse(
      response({
        periodStart: "2025-05-06",
        periodEnd: "2025-06-05",
        openingBalance: "100.00",
        closingBalance: null,
        transactions: [
          {
            date: "2025-06-05",
            description: "Payment",
            moneyIn: "5.00",
            moneyOut: null,
            runningBalance: "105.00",
          },
        ],
      }),
    );
    if (!first.ok) throw new Error("first statement should parse");

    const outcome = reconcileBankBatch([
      first.value,
      statement({
        periodStart: "2025-06-06",
        periodEnd: "2025-07-05",
        openingBalancePence: 10_500,
        closingBalancePence: 10_500,
      }),
    ]);

    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toContain("statement_unreconciled");
  });

  it("passes a continuous run and returns it in period order", () => {
    // Deliberately supplied out of order — ordering is the gate's job.
    const outcome = reconcileBankBatch([june, april, may]);
    expect(outcome.status).toBe("reconciled");
    expect(outcome.statements.map((s) => s.periodStart)).toEqual([
      "2025-04-06",
      "2025-05-06",
      "2025-06-06",
    ]);
  });

  it("allows a date gap even when the balances differ across the unseen period", () => {
    const outcome = reconcileBankBatch([april, june]);
    expect(outcome.status).toBe("reconciled");
    expect(outcome.issues).toEqual([]);
  });

  it("allows a date gap when balances happen to join across the unseen period", () => {
    const netZeroGap = statement({
      periodStart: "2025-06-06",
      periodEnd: "2025-07-05",
      openingBalancePence: 110_000,
      closingBalancePence: 110_000,
    });

    const outcome = reconcileBankBatch([april, netZeroGap]);
    expect(outcome.status).toBe("reconciled");
    expect(outcome.issues).toEqual([]);
  });

  it("still checks balance joins for adjacent periods", () => {
    const adjacentButBroken = statement({
      periodStart: "2025-05-06",
      periodEnd: "2025-06-05",
      openingBalancePence: 100_000,
      closingBalancePence: 100_000,
    });

    const outcome = reconcileBankBatch([april, adjacentButBroken]);
    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toContain("chain_break");
  });

  it("catches overlapping periods, which would double-count lines", () => {
    const overlapping = statement({
      periodStart: "2025-05-01",
      periodEnd: "2025-06-05",
      openingBalancePence: 110_000,
      closingBalancePence: 110_000,
    });

    const outcome = reconcileBankBatch([april, overlapping]);
    expect(codes(outcome)).toEqual(["period_overlap"]);
  });

  it("tolerates a same-day join, which some banks print", () => {
    // Period ends the 5th and the next is printed as starting the 5th. A
    // zero-day delta is a formatting convention, not a gap.
    const sameDay = statement({
      periodStart: "2025-05-05",
      periodEnd: "2025-06-05",
      openingBalancePence: 110_000,
      closingBalancePence: 110_000,
    });

    const outcome = reconcileBankBatch([april, sameDay]);
    expect(outcome.status).toBe("reconciled");
  });

  it("will not let a batch be more trustworthy than its members", () => {
    const broken = statement({
      periodStart: "2025-05-06",
      periodEnd: "2025-06-05",
      openingBalancePence: 110_000,
      closingBalancePence: 999_999,
    });

    const outcome = reconcileBankBatch([april, broken]);
    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toEqual(["statement_unreconciled"]);
  });

  it("cannot chain statements that lack period dates", () => {
    const undated = statement({
      periodStart: null,
      periodEnd: null,
      openingBalancePence: 110_000,
      closingBalancePence: 110_000,
    });

    const outcome = reconcileBankBatch([april, undated]);
    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toEqual(["missing_period"]);
  });

  it("accepts a single statement that stands on its own", () => {
    const outcome = reconcileBankBatch([april]);
    expect(outcome.status).toBe("reconciled");
    expect(outcome.statements).toHaveLength(1);
  });
});

it("retains validated currency on normalised bank evidence", () => {
  const parsed = parseBankStatementResponse(response());
  expect(parsed).toMatchObject({
    ok: true,
    value: { statementCurrency: "GBP" },
  });
});
