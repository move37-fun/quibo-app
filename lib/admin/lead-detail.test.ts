import { afterEach, describe, expect, it, vi } from "vitest";

// Mock the collaborators `summariseBatchParse` calls, rather than the whole
// aggregator's Supabase reads (fetchById/fetchWhere/listProfiles/...): this keeps the
// test scoped to the guards under review — degrading a throw/read-failure to a safe
// shape — without standing up the entire lead-detail read path.
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  getParsedStatementsForBatch: vi.fn(),
}));
vi.mock("@/lib/bank-statements/parsed-status", () => ({
  summariseParsedFiles: vi.fn(),
}));
// getProposalsForBatch feeds alreadyCategorised. Mocked (not left to hit the real
// Supabase client) so its default null-vs-[] behaviour is under this test's control,
// same as the parse-side collaborators above.
vi.mock("@/lib/bank-statements/proposal-store", () => ({
  getProposalsForBatch: vi.fn(),
}));

import { summariseBatchParse } from "@/lib/admin/lead-detail";
import { summariseParsedFiles } from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { getProposalsForBatch } from "@/lib/bank-statements/proposal-store";

const mockGetRows = vi.mocked(getParsedStatementsForBatch);
const mockSummarise = vi.mocked(summariseParsedFiles);
const mockGetProposals = vi.mocked(getProposalsForBatch);

describe("summariseBatchParse", () => {
  afterEach(() => {
    mockGetRows.mockReset();
    mockSummarise.mockReset();
    mockGetProposals.mockReset();
  });

  it("degrades to a read-failure shape when summariseParsedFiles throws on a malformed stored row", async () => {
    // Simulates a legacy/malformed `parsed_statements.parsed` jsonb value that doesn't
    // match ParsedBankStatement — summariseParsedFiles (via reconcileBankStatement)
    // does unguarded property access on it and throws.
    mockGetRows.mockResolvedValue([]);
    mockGetProposals.mockResolvedValue([]);
    mockSummarise.mockImplementation(() => {
      throw new TypeError(
        "Cannot read properties of undefined (reading 'length')",
      );
    });

    const result = await summariseBatchParse("batch-1", [
      { path: "lead-1/batch-1/statement.pdf", name: "statement.pdf" },
    ]);

    // Mirrors the `rows === null` read-failure branch: withholds files and flags
    // readFailed so the UI shows "Couldn't load parse state" and hides the Parse
    // button, instead of throwing and taking the whole admin lead page down.
    expect(result).toEqual({
      batchId: "batch-1",
      files: [],
      readFailed: true,
      alreadyCategorised: false,
    });
  });

  it("returns the summarised files when nothing throws", async () => {
    mockGetRows.mockResolvedValue([]);
    mockGetProposals.mockResolvedValue([]);
    mockSummarise.mockReturnValue([{ kind: "unparsed" }]);

    const result = await summariseBatchParse("batch-2", [
      { path: "lead-1/batch-2/statement.pdf", name: "statement.pdf" },
    ]);

    expect(result.batchId).toBe("batch-2");
    expect(result.readFailed).toBe(false);
    expect(result.files).toHaveLength(1);
    expect(result.alreadyCategorised).toBe(false);
  });

  it("returns the read-failure shape when the store read itself fails, without calling summariseParsedFiles", async () => {
    mockGetRows.mockResolvedValue(null);
    mockGetProposals.mockResolvedValue([]);

    const result = await summariseBatchParse("batch-3", [
      { path: "lead-1/batch-3/statement.pdf" },
    ]);

    expect(result).toEqual({
      batchId: "batch-3",
      files: [],
      readFailed: true,
      alreadyCategorised: false,
    });
    expect(mockSummarise).not.toHaveBeenCalled();
  });

  it("reports alreadyCategorised when any categorise_proposals row exists for the batch", async () => {
    mockGetRows.mockResolvedValue([]);
    mockSummarise.mockReturnValue([{ kind: "unparsed" }]);
    mockGetProposals.mockResolvedValue([
      {
        batchId: "batch-4",
        leadId: "lead-1",
        taxYear: "2025/26",
        merchantKey: "sentinel-merchant",
        outcome: "proposed",
        category: "tools_and_equipment",
        confidence: "high",
        reason: "sentinel reason",
        matched: null,
        model: "sentinel-model",
        usage: null,
        proposedAt: "2026-08-11T00:00:00.000Z",
      },
    ]);

    const result = await summariseBatchParse("batch-4", [
      { path: "lead-1/batch-4/statement.pdf", name: "statement.pdf" },
    ]);

    expect(result.alreadyCategorised).toBe(true);
  });

  it("treats a categorise_proposals read failure as NOT categorised, never crashing", async () => {
    // getProposalsForBatch returns null on a genuine read failure (never []). The
    // button is one caller among several, so this degrades to a false negative
    // (skip the confirm) rather than blocking on an unknown state — the route's own
    // 409 already_categorised guard still fires if the batch really was attempted.
    mockGetRows.mockResolvedValue([]);
    mockSummarise.mockReturnValue([{ kind: "unparsed" }]);
    mockGetProposals.mockResolvedValue(null);

    const result = await summariseBatchParse("batch-5", [
      { path: "lead-1/batch-5/statement.pdf", name: "statement.pdf" },
    ]);

    expect(result.alreadyCategorised).toBe(false);
    expect(result.readFailed).toBe(false);
  });
});
