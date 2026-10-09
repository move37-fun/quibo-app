import { beforeEach, expect, it, vi } from "vitest";
import type { ParsedStatementRecord } from "@/lib/bank-statements/parsed-store";
import { loadDocumentTransactions } from "./document-transactions-load";

const mocks = vi.hoisted(() => ({
  batch: vi.fn(),
  parsed: vi.fn(),
  proposals: vi.fn(),
}));
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({ getBatch: mocks.batch }),
}));
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  getParsedStatementsForBatch: mocks.parsed,
}));
vi.mock("@/lib/bank-statements/proposal-store", () => ({
  getProposalsForBatch: mocks.proposals,
}));

function row(
  filePath: string,
  sourceType: "bank" | "credit_card",
): ParsedStatementRecord {
  return {
    batchId: "batch",
    leadId: "lead",
    filePath,
    sourceType,
    outcome: "reconciled",
    reconCode: null,
    detail: null,
    model: "model",
    usage: null,
    parsedAt: "2026-10-01T00:00:00Z",
    parsed:
      sourceType === "bank"
        ? {
            accountLabel: "Bank",
            accountNumberLast4: null,
            periodStart: "2026-04-01",
            periodEnd: "2026-04-30",
            openingBalancePence: 10000,
            closingBalancePence: 9000,
            transactions: [
              {
                date: "2026-04-09",
                description: "BANK PURCHASE",
                moneyInPence: null,
                moneyOutPence: 1000,
              },
            ],
            unreadable: [],
          }
        : {
            cardLabel: "Card",
            periodStart: "2026-06-01",
            periodEnd: "2026-06-30",
            previousBalancePence: 0,
            newBalancePence: 2000,
            transactions: [
              {
                date: "2026-06-09",
                description: "CARD PURCHASE",
                purchasePence: 2000,
                paymentOrCreditPence: null,
              },
            ],
            unreadable: [],
          },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.batch.mockResolvedValue({
    files: [{ path: "bank.pdf" }, { path: "card.pdf" }, { path: "card2.pdf" }],
  });
  const card2 = row("card2.pdf", "credit_card");
  card2.parsed = {
    ...(card2.parsed as object),
    periodStart: "2026-08-01",
    periodEnd: "2026-08-31",
  } as ParsedStatementRecord["parsed"];
  mocks.parsed.mockResolvedValue([
    row("bank.pdf", "bank"),
    row("card.pdf", "credit_card"),
    card2,
  ]);
  mocks.proposals.mockResolvedValue([]);
});

it("includes transactions from reconciled documents even when their family has a chain gap", async () => {
  const result = await loadDocumentTransactions("batch");
  expect(result).toMatchObject({
    kind: "ready",
    rows: expect.arrayContaining([
      expect.objectContaining({ sourceFileIndex: 0, name: "BANK PURCHASE" }),
      expect.objectContaining({ sourceFileIndex: 1, name: "CARD PURCHASE" }),
      expect.objectContaining({ sourceFileIndex: 2, name: "CARD PURCHASE" }),
    ]),
  });
});

it("reports malformed stored parses as unavailable rather than throwing", async () => {
  mocks.parsed.mockResolvedValue([
    { ...row("bank.pdf", "bank"), parsed: { transactions: null } },
  ]);
  await expect(loadDocumentTransactions("batch")).resolves.toEqual({
    kind: "unavailable",
  });
});

it("distinguishes an unparsed file from a genuinely empty reconciled document", async () => {
  mocks.parsed.mockResolvedValue([row("bank.pdf", "bank")]);
  expect(await loadDocumentTransactions("batch")).toMatchObject({
    kind: "ready",
    pendingFiles: {
      1: "This document has not been parsed yet.",
      2: "This document has not been parsed yet.",
    },
  });
});
