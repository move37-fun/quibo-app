import { describe, expect, it } from "vitest";
import { buildParsedStatementInsert } from "@/lib/bank-statements/parsed-store";
import type { ParsedBankStatement } from "@/lib/statement-parse/types";

// A minimal but fully-typed ParsedBankStatement fixture — `parsed` is typed
// ParsedBankStatement | null (not unknown), so a raw/partial object no longer
// type-checks here; this is what the tightened type is for.
const emptyParsedStatement: ParsedBankStatement = {
  accountLabel: null,
  accountNumberLast4: null,
  periodStart: null,
  periodEnd: null,
  openingBalancePence: null,
  closingBalancePence: null,
  transactions: [],
  unreadable: [],
};

describe("buildParsedStatementInsert", () => {
  it("maps a reconciled outcome with no code", () => {
    const row = buildParsedStatementInsert({
      batchId: "b1",
      leadId: "l1",
      filePath: "l1/b1/jan.pdf",
      outcome: "reconciled",
      reconCode: null,
      detail: null,
      parsed: emptyParsedStatement,
      model: "claude-opus-5",
      usage: { inputTokens: 10, outputTokens: 2 },
    });
    expect(row.batch_id).toBe("b1");
    expect(row.outcome).toBe("reconciled");
    expect(row.recon_code).toBeNull();
    expect(row.model).toBe("claude-opus-5");
    expect(row.usage).toEqual({ inputTokens: 10, outputTokens: 2 });
  });

  it("carries the recon code and detail on a failure", () => {
    const row = buildParsedStatementInsert({
      batchId: "b1",
      leadId: null,
      filePath: "l1/b1/mar.pdf",
      outcome: "failed",
      reconCode: "balance_mismatch",
      detail: "Discrepancy of 4250 pence",
      parsed: null,
      model: "claude-opus-5",
      usage: null,
    });
    expect(row.outcome).toBe("failed");
    expect(row.recon_code).toBe("balance_mismatch");
    expect(row.detail).toBe("Discrepancy of 4250 pence");
    expect(row.lead_id).toBeNull();
  });

  it("never carries a raw model response field", () => {
    // Storing the raw text would be the same financial data in a second shape.
    const row = buildParsedStatementInsert({
      batchId: "b1",
      leadId: "l1",
      filePath: "p",
      outcome: "reconciled",
      reconCode: null,
      detail: null,
      parsed: emptyParsedStatement,
      model: "claude-opus-5",
      usage: null,
    });
    expect(Object.keys(row)).not.toContain("raw");
    expect(Object.keys(row)).not.toContain("response");
    expect(Object.keys(row)).not.toContain("text");
  });
});
