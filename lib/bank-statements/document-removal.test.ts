import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  getBatch: vi.fn(),
  getReadings: vi.fn(),
  getProposals: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("./store", () => ({
  getBankStatementStore: () => ({ getBatch: h.getBatch }),
}));
vi.mock("./parsed-store", () => ({
  getParsedStatementsForBatch: h.getReadings,
}));
vi.mock("./proposal-store", () => ({ getProposalsForBatch: h.getProposals }));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({ rpc: h.rpc }),
}));

import { parseBankStatementResponse } from "@/lib/statement-parse/bank-statement";
import { reuseDocumentProposals } from "./document-removal";
import { summarizeParsedFiles } from "./parsed-status";
import type { ParsedStatementRecord } from "./parsed-store";
import { nextStep } from "./pipeline-steps";
import { batchCategorizationAttempted } from "./proposal-status";
import type { BatchRow } from "./store";

const file = (path: string) => ({
  name: path,
  path,
  type: "application/pdf",
  size: 100,
});
const previous: BatchRow = {
  id: "before",
  leadId: "lead",
  uploadedAt: "2026-10-01",
  files: [file("april"), file("may")],
};
function reading(
  path: string,
  month: string,
  opening: string,
  closing: string,
  merchant: string,
): ParsedStatementRecord {
  const parsed = parseBankStatementResponse(
    JSON.stringify({
      statementCurrency: "GBP",
      accountLabel: "Bank",
      accountNumberLast4: "1234",
      periodStart: `2025-${month}-01`,
      periodEnd: `2025-${month}-${month === "04" ? "30" : "31"}`,
      openingBalance: opening,
      closingBalance: closing,
      transactions: [
        {
          date: `2025-${month}-10`,
          description: merchant,
          moneyIn: null,
          moneyOut: "10.00",
        },
      ],
      unreadable: [],
    }),
  );
  if (!parsed.ok) throw new Error("Bad fixture");
  return {
    batchId: "before",
    leadId: "lead",
    filePath: path,
    sourceType: "bank",
    parsed: parsed.value,
    outcome: "reconciled",
    reconCode: null,
    detail: null,
    model: "original",
    usage: null,
    parsedAt: "2026-10-01",
  };
}
const april = reading("april", "04", "100.00", "90.00", "Screwfix");
const may = reading("may", "05", "90.00", "80.00", "Shell");
const proposal = {
  id: "shell-proposal",
  batchId: "before",
  leadId: "lead",
  taxYear: "2025/26",
  merchantKey: "shell",
  outcome: "proposed",
  category: "motor_and_fuel",
  confidence: "high",
  reason: "Fuel.",
  matched: null,
  model: "original",
  usage: null,
  proposedAt: "2026-10-01",
  proposedBy: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  h.getBatch.mockResolvedValue({
    ...previous,
    id: "after",
    files: [file("may")],
  });
  h.getReadings.mockImplementation(async (id) =>
    id === "before" ? [april, may] : [{ ...may, batchId: "after" }],
  );
  h.getProposals.mockResolvedValue([proposal]);
  h.rpc.mockResolvedValue({ data: true, error: null });
});

describe("removal category reuse", () => {
  it("reuses unchanged categories after dropping removed payments and recalculating groups", async () => {
    expect(await reuseDocumentProposals(previous, "after")).toBe(true);
    expect(h.rpc).toHaveBeenCalledWith("reuse_canonical_document_proposals", {
      p_replacement_batch_id: "after",
      p_proposal_ids: ["shell-proposal"],
    });
    const statuses = summarizeParsedFiles(
      ["may"],
      [{ ...may, batchId: "after" }],
    );
    const cached = [
      {
        ...proposal,
        outcome: "proposed" as const,
        category: "motor_and_fuel" as const,
        confidence: "high" as const,
        reusedFromProposalId: "shell-proposal",
      },
    ];
    expect(
      nextStep(statuses, {
        attempted: batchCategorizationAttempted(statuses, cached),
      }),
    ).toEqual({ kind: "done" });
    expect(
      nextStep(statuses, {
        attempted: batchCategorizationAttempted(statuses, []),
      }),
    ).toEqual({ kind: "run", step: { kind: "categorise" } });
  });

  it("allows proposal reuse across a date gap when every file has a saved reading", async () => {
    const july = reading("july", "07", "70.00", "60.00", "Shell");
    const original = {
      ...previous,
      files: [file("april"), file("may"), file("july")],
    };
    h.getBatch.mockResolvedValue({
      ...original,
      id: "after",
      files: [file("april"), file("july")],
    });
    h.getReadings.mockImplementation(async (id) =>
      id === "before" ? [april, may, july] : [april, july],
    );
    expect(await reuseDocumentProposals(original, "after")).toBe(true);
    expect(h.rpc).not.toHaveBeenCalled();
    const statuses = summarizeParsedFiles(["april", "july"], [april, july]);
    expect(nextStep(statuses, { attempted: false })).toEqual({
      kind: "run",
      step: { kind: "categorise" },
    });
  });

  it("does not treat a read failure as permission to copy categories", async () => {
    h.getReadings.mockResolvedValue(null);
    expect(await reuseDocumentProposals(previous, "after")).toBe(false);
    expect(h.rpc).not.toHaveBeenCalled();
  });
});

it("does not copy source-bound proposals into a different manifest", async () => {
  h.getProposals.mockResolvedValue([
    { ...proposal, bankSourceValidationIds: ["source-validation"] },
  ]);
  expect(await reuseDocumentProposals(previous, "after")).toBe(true);
  expect(h.rpc).not.toHaveBeenCalled();
});
